import { Array as EffectArray, DateTime, Effect, Option as EffectOption } from "effect";

import type { UserId } from "#contexts/auth/User.ts";
import { TeamId } from "#contexts/connections/FantasyTeam.ts";
import { rosterRuleOf } from "#contexts/connections/RosterSlots.ts";
import { isOpenMove } from "#contexts/connections/TransactionPlans.ts";
import type {
  StoredMoveClaim,
  StoredMoveAttempt,
  StoredMovePlacement,
  StoredMovePlayer,
  TransactionDecisionActor,
  TransactionMoveId,
  TransactionMovePhase,
  TransactionMoveResult,
  TransactionPlanRefusal,
  TransactionPlanRunCounts,
  TransactionPlanRunRefusal,
  TransactionRunId,
} from "#contexts/connections/TransactionPlans.ts";

import {
  claimTransactionPlanMoves,
  describeTransactionPlanMove,
  effectiveDateOfMove,
  evaluateTransactionPlan,
  projectedLegs,
} from "./TransactionPlanEvaluation.ts";
import type {
  TransactionPlanClaimRefusal,
  TransactionPlanEvaluation,
  TransactionPlanMove,
  TransactionPlanMoveEvaluation,
  TransactionPlanRosterPlayer,
  TransactionPlanTeamFacts,
} from "./TransactionPlanEvaluation.ts";
import { StoredMoveDate } from "./TransactionPlanRecord.ts";
import type {
  StoredMoveStep,
  TransactionMoveRecord,
  TransactionMoveRowRecord,
} from "./TransactionPlanRecord.ts";
import type { TransactionMoveSettlement, TransactionPlanRef } from "./TransactionPlanRepository.ts";
import type {
  TransactionPlanAction,
  TransactionPlanWriteRequest,
  TransactionPlanWriteResult,
  TransactionPlanWritesShape,
} from "./TransactionPlanWrites.ts";

function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

const transactionPlanRunStaleMillis = 10 * 60 * 1000;

export type ProposedEntry = {
  readonly candidate: CandidateMove;
  readonly index: number;
  readonly label: string | undefined;
  readonly settleKey: string;
  readonly funded: TransactionMoveId | undefined;
};

export type RunState = {
  readonly members: ReadonlyArray<TransactionMoveRowRecord>;
  readonly index: number;
  readonly facts: TransactionPlanTeamFacts;
  readonly entries: ReadonlyMap<TransactionMoveId, TransactionPlanMoveEvaluation>;
};

export type RunStop = "settled" | "retry";

export type RunMode = "submit" | "due" | "retry";

export type CandidateMove = TransactionPlanMove & {
  readonly reason: string;
  readonly counterpartyKey: string | undefined;
};

export type DraftGroup = {
  readonly label: string | undefined;
  readonly indexes: Array<number>;
  readonly moves: Array<TransactionPlanMove>;
};

export type DueClaim = {
  readonly plan: TransactionPlanRef;
  readonly facts: TransactionPlanTeamFacts;
  readonly runClaim: string;
};

type RunGroup = {
  readonly key: string;
  readonly moves: ReadonlyArray<TransactionMoveRowRecord>;
};

type RunSelection = {
  readonly selected: ReadonlyArray<TransactionMoveRowRecord>;
  readonly groups: ReadonlyArray<RunGroup>;
  readonly refused: ReadonlyArray<TransactionPlanRunRefusal>;
};

type RunBlockage =
  | { readonly kind: "hard"; readonly detail: string }
  | { readonly kind: "deferred" };

type DecidedWrite =
  | {
      readonly status: "settled";
      readonly result: TransactionMoveResult;
      readonly detail: string | undefined;
      readonly actions: ReadonlyArray<TransactionPlanAction>;
    }
  | { readonly status: "retry" };

type MutableRunCounts = {
  -readonly [Key in keyof TransactionPlanRunCounts]: TransactionPlanRunCounts[Key];
};

function claimCollision(input: {
  readonly team: TeamId;
  readonly moves: ReadonlyArray<TransactionPlanMove>;
  readonly after: TransactionPlanEvaluation;
  readonly roster: ReadonlyMap<string, TransactionPlanRosterPlayer>;
  readonly placeClaims: (place: string) => boolean;
  readonly indexes: ReadonlyArray<number>;
}): TransactionPlanRefusal | undefined {
  const refused = claimPlan(input).refused[0];
  return refused === undefined ? undefined : claimRefusalOf(input.team, refused, input.indexes);
}

function claimPlan(input: {
  readonly moves: ReadonlyArray<TransactionPlanMove>;
  readonly after: TransactionPlanEvaluation;
  readonly roster: ReadonlyMap<string, TransactionPlanRosterPlayer>;
  readonly placeClaims: (place: string) => boolean;
}): {
  readonly claims: ReadonlyMap<TransactionMoveId, ReadonlyArray<StoredMoveClaim>>;
  readonly refused: ReadonlyArray<TransactionPlanClaimRefusal>;
} {
  const claims = claimTransactionPlanMoves({
    moves: input.moves,
    placements: placementsOf(input.after),
    roster: input.roster,
    placeClaims: input.placeClaims,
  });
  return {
    claims: new Map(EffectArray.map(claims.moves, (entry) => [entry.move, entry.claims] as const)),
    refused: claims.refused,
  };
}

function claimRefusalOf(
  team: TeamId,
  refusal: TransactionPlanClaimRefusal,
  indexes: ReadonlyArray<number>,
): TransactionPlanRefusal {
  return {
    code: refusal.code,
    team,
    detail: refusal.detail,
    moves: indexes,
  };
}

function placementsOf(
  evaluation: TransactionPlanEvaluation,
): ReadonlyMap<TransactionMoveId, StoredMovePlacement> {
  return new Map(
    EffectArray.flatMap(evaluation.moves, (entry) => {
      const flatMapped15 =
        entry.placement === undefined ? [] : [[entry.move, entry.placement] as const];
      return arrayValueIsArray(flatMapped15) ? flatMapped15 : [flatMapped15];
    }),
  );
}

function moveChangeRefusal(input: {
  readonly team: TeamId;
  readonly move: TransactionMoveRecord;
}): TransactionPlanRefusal | undefined {
  if (input.move.result === "pending") {
    return {
      code: "move_pending",
      team: input.team,
      detail: `${describeTransactionPlanMove(input.move)} waits on the league's answer, so the plan does not change it.`,
      moves: [0],
    };
  }
  if (isOpenMove(input.move)) {
    return undefined;
  }
  return {
    code: "move_not_open",
    team: input.team,
    detail: `${describeTransactionPlanMove(input.move)} has ended, so the plan no longer changes it.`,
    moves: [0],
  };
}

function selectRunGroups(input: {
  readonly team: TeamId;
  readonly mode: RunMode;
  readonly facts: TransactionPlanTeamFacts;
  readonly open: ReadonlyArray<TransactionMoveRowRecord>;
  readonly entries: ReadonlyMap<TransactionMoveId, TransactionPlanMoveEvaluation>;
  readonly only?: ReadonlySet<TransactionMoveId>;
}): RunSelection {
  const considered =
    input.only === undefined
      ? input.open
      : EffectArray.filter(input.open, (move) => input.only?.has(move.id) === true);
  const due = EffectArray.filter(considered, (move) =>
    runCandidate({
      move,
      entry: entryOf(input.entries, move.id),
      mode: input.mode,
    }),
  );
  const dueIds = new Set(EffectArray.map(due, (move) => move.id));
  const peers = new Map<string, Array<TransactionMoveRowRecord>>();
  for (const move of due) {
    const key = move.group ?? move.id;
    if (peers.has(key)) {
      continue;
    }
    peers.set(
      key,
      EffectArray.filter(considered, (open) => (open.group ?? open.id) === key),
    );
  }
  const groups: Array<RunGroup> = [];
  const refused: Array<TransactionPlanRunRefusal> = [];
  for (const [key, members] of peers) {
    const missing = EffectArray.filter(members, (move) => !dueIds.has(move.id));
    if (missing.length > 0) {
      refused.push({
        code: "group_not_selected",
        team: input.team,
        detail:
          input.mode === "submit"
            ? "A group runs whole, so every move in it must be confirmed for today."
            : input.mode === "retry"
              ? "A group runs whole, so every move in it must be retried together."
              : "A group runs whole, so every move in it must be confirmed and due on the same league day.",
        moves: EffectArray.map(members, (move) => move.id),
      });
      continue;
    }
    groups.push({
      key,
      moves: [...members].sort(
        (left, right) =>
          runPositionOf(entryOf(input.entries, left.id), left) -
            runPositionOf(entryOf(input.entries, right.id), right) ||
          left.id.localeCompare(right.id),
      ),
    });
  }
  groups.sort(
    (left, right) =>
      groupPosition(left, input.entries) - groupPosition(right, input.entries) ||
      left.key.localeCompare(right.key),
  );
  return {
    selected: EffectArray.flatMap(groups, (group) => {
      const flatMapped16 = group.moves;
      return arrayValueIsArray(flatMapped16) ? flatMapped16 : [flatMapped16];
    }),
    groups,
    refused,
  };
}

function runCandidate(input: {
  readonly move: TransactionMoveRowRecord;
  readonly entry: TransactionPlanMoveEvaluation;
  readonly mode: RunMode;
}): boolean {
  if (!isOpenMove(input.move)) {
    return false;
  }
  if (input.mode === "retry") {
    return input.move.result === "failed" || input.move.result === "skipped";
  }
  if (input.move.result !== undefined) {
    return false;
  }
  if (input.mode === "submit") {
    return input.entry.dueToday;
  }
  return input.entry.dueToday && input.move.kind !== "trade";
}

function blockingRunDependency(input: {
  readonly group: RunGroup;
  readonly entries: ReadonlyMap<TransactionMoveId, TransactionPlanMoveEvaluation>;
  readonly openById: ReadonlyMap<TransactionMoveId, TransactionMoveRowRecord>;
  readonly outcomes: ReadonlyMap<TransactionMoveId, TransactionMoveResult>;
  readonly selected: ReadonlySet<TransactionMoveId>;
  readonly deferred: ReadonlySet<TransactionMoveId>;
}): RunBlockage | undefined {
  for (const move of input.group.moves) {
    const entry = entryOf(input.entries, move.id);
    for (const dependency of entry.dependsOn) {
      if (EffectArray.some(input.group.moves, (member) => member.id === dependency)) {
        continue;
      }
      if (input.deferred.has(dependency)) {
        return { kind: "deferred" };
      }
      const dependencyMove = input.openById.get(dependency);
      const outcome = input.outcomes.get(dependency);
      if (outcome !== undefined) {
        if (outcome === "executed" || (outcome === "pending" && dependencyMove?.kind !== "trade")) {
          continue;
        }
        return {
          kind: "hard",
          detail: `${describeTransactionPlanMove(move)} did not run because ${describeDependency(dependencyMove, dependency, outcome)}.`,
        };
      }
      if (input.selected.has(dependency)) {
        continue;
      }
      const stored = dependencyMove?.result;
      if (stored === "executed" || (stored === "pending" && dependencyMove?.kind !== "trade")) {
        continue;
      }
      return {
        kind: "hard",
        detail: `${describeTransactionPlanMove(move)} did not run because ${describeDependency(dependencyMove, dependency, stored)}.`,
      };
    }
  }
  return undefined;
}

function describeDependency(
  move: TransactionMoveRowRecord | undefined,
  dependency: TransactionMoveId,
  result: TransactionMoveResult | undefined,
): string {
  const label = move === undefined ? dependency : describeTransactionPlanMove(move);
  switch (result) {
    case "pending":
      return `${label} waits on the league's answer`;
    case "unknown":
      return `${label} has an unknown outcome`;
    case "failed":
    case "skipped":
      return `${label} did not pass its check`;
    case "executed":
      return `${label} has ended`;
    case undefined:
      return `${label} is not part of this run`;
  }
}

function writeRequestOf(input: {
  readonly userId: UserId;
  readonly team: TeamId;
  readonly move: TransactionMoveRowRecord;
  readonly entry: TransactionPlanMoveEvaluation;
}): TransactionPlanWriteRequest {
  return {
    userId: input.userId,
    team: input.team,
    move: input.move.id,
    kind: input.move.kind,
    adds: EffectArray.map(input.move.adds, (add) => add.key),
    drops: EffectArray.map(input.move.drops, (drop) => drop.key),
    picks: input.move.picks,
    slotMove: input.move.slotMove,
    intent: input.move.intent,
    placement: input.entry.placement ?? input.move.placement,
    bid: input.move.bid,
    counterpartyKey: input.move.counterpartyKey,
  };
}

function writeResultOf(write: TransactionPlanWriteResult): DecidedWrite {
  switch (write.status) {
    case "executed":
      return { status: "settled", result: "executed", detail: undefined, actions: write.actions };
    case "pending":
      return { status: "settled", result: "pending", detail: write.detail, actions: write.actions };
    case "failed":
      return { status: "settled", result: "failed", detail: write.detail, actions: write.actions };
    case "unknown":
      return { status: "settled", result: "unknown", detail: write.detail, actions: write.actions };
    case "retry":
      return { status: "retry" };
  }
}

function settlementOf(input: {
  readonly move: TransactionMoveRowRecord;
  readonly entry: TransactionPlanMoveEvaluation;
  readonly result: TransactionMoveResult;
  readonly detail: string | undefined;
  readonly facts: TransactionPlanTeamFacts;
  readonly at: DateTime.Utc;
  readonly attempted: boolean;
  readonly actions: ReadonlyArray<TransactionPlanAction>;
  readonly phase?: TransactionMovePhase | undefined;
  readonly attempts?: ReadonlyArray<StoredMoveAttempt>;
  readonly content?: TransactionMoveSettlement["content"];
  readonly run:
    | {
        readonly id: TransactionRunId;
        readonly at: DateTime.Utc;
        readonly decidedBy: TransactionDecisionActor | undefined;
        readonly surface: string | undefined;
      }
    | undefined;
}): TransactionMoveSettlement {
  return {
    move: input.move.id,
    result: input.result,
    detail: input.detail,
    validation: input.entry.validation,
    runDay: input.entry.runDay,
    effectiveDate: input.entry.effectiveDate,
    runPosition: input.entry.runPosition,
    phase: input.phase ?? input.move.phase,
    attempts: input.attempts ?? input.move.attempts,
    content: input.content,
    run: input.run,
    steps: input.attempted
      ? EffectArray.map(input.actions, (action) => ({ ...action, decidedAt: input.at }))
      : [],
  };
}

function reconcileClaim(input: {
  readonly move: TransactionMoveRowRecord;
  readonly facts: TransactionPlanTeamFacts;
  readonly open: ReadonlyArray<TransactionMoveRowRecord>;
  readonly userId: UserId;
  readonly team: TeamId;
  readonly at: DateTime.Utc;
  readonly runId: TransactionRunId;
  readonly writes: TransactionPlanWritesShape;
}): Effect.Effect<
  | { readonly result: TransactionMoveResult; readonly settlement: TransactionMoveSettlement }
  | undefined
> {
  const outcome = claimOutcomeOf(input.move, input.facts);
  if (outcome.status === "with_league") {
    return Effect.undefined;
  }
  const base = claimAttemptsOf(input.move, input.at);
  const claim = input.move.adds[0];
  if (claim === undefined) {
    return Effect.die(new Error("A submitted claim named no player"));
  }
  if (outcome.status === "won") {
    const attempts = withAttempt(base, {
      kind: "claim",
      player: claim,
      outcome: "won",
      reason: outcome.reason,
      at: input.at,
    });
    return Effect.succeed({
      result: "executed",
      settlement: claimSettlement({
        move: input.move,
        facts: input.facts,
        at: input.at,
        runId: input.runId,
        result: "executed",
        detail: outcome.reason,
        phase: "won",
        attempts,
        runDay: input.facts.today,
        effectiveDate: input.facts.today,
        content: undefined,
        steps: [
          {
            kind: "add",
            playerKey: claim.key,
            outcome: "executed",
            detail: outcome.reason,
            decidedAt: input.at,
          },
        ],
      }),
    });
  }
  return Effect.gen(function* () {
    let attempts = withAttempt(base, {
      kind: "claim",
      player: claim,
      outcome: "lost",
      reason: outcome.reason,
      at: input.at,
    });
    const fallbacks = fallbacksToTry(input.move);
    for (const fallback of fallbacks) {
      const candidate = fallbackClaimMove(input.move, fallback, input.facts.today);
      const evaluation = evaluateTransactionPlan({
        facts: input.facts,
        moves: [...EffectArray.filter(input.open, (move) => move.id !== input.move.id), candidate],
        checkedAt: input.at,
      });
      const entry = EffectOption.getOrUndefined(
        EffectArray.findFirst(evaluation.moves, (held) => held.move === input.move.id),
      );
      if (entry === undefined || entry.validation.status !== "current") {
        attempts = withAttempt(attempts, {
          kind: "fallback",
          player: fallback,
          outcome: "unavailable",
          reason:
            entry?.validation.reasons[0]?.detail ??
            "This fallback is no longer available in your league.",
          at: input.at,
        });
        continue;
      }
      const write = yield* input.writes.apply(
        writeRequestOf({
          userId: input.userId,
          team: input.team,
          move: candidate,
          entry,
        }),
      );
      const decided = writeResultOf(write);
      if (decided.status === "retry") {
        attempts = withAttempt(attempts, {
          kind: "fallback",
          player: fallback,
          outcome: "retry",
          reason: write.status === "retry" ? write.detail : "The league could not be read.",
          at: input.at,
        });
        return {
          result: "pending",
          settlement: claimSettlement({
            move: input.move,
            facts: input.facts,
            at: input.at,
            runId: input.runId,
            result: "pending",
            detail: `The claim was lost. ${fallbackLabel(fallback)} could not be sent; the next check tries it again.`,
            phase: "lost",
            attempts,
            runDay: input.move.runDay ?? input.facts.today,
            effectiveDate: undefined,
            content: undefined,
            steps: [],
          }),
        };
      }
      if (decided.result === "failed") {
        attempts = withAttempt(attempts, {
          kind: "fallback",
          player: fallback,
          outcome: "failed",
          reason: decided.detail ?? "Your league refused this fallback.",
          at: input.at,
        });
        continue;
      }
      if (decided.result === "unknown") {
        attempts = withAttempt(attempts, {
          kind: "fallback",
          player: fallback,
          outcome: "unknown",
          reason: decided.detail ?? "Your league did not confirm this fallback.",
          at: input.at,
        });
        return {
          result: "unknown",
          settlement: claimSettlement({
            move: input.move,
            facts: input.facts,
            at: input.at,
            runId: input.runId,
            result: "unknown",
            detail: decided.detail ?? "Your league did not confirm this fallback.",
            phase: "lost",
            attempts,
            runDay: entry.runDay,
            effectiveDate: entry.effectiveDate,
            content: fallbackContent(fallback),
            steps: EffectArray.map(decided.actions, (action) => ({
              ...action,
              decidedAt: input.at,
            })),
          }),
        };
      }
      attempts = withAttempt(attempts, {
        kind: "fallback",
        player: fallback,
        outcome: "executed",
        reason: "Added after the league did not award the claim.",
        at: input.at,
        ...(entry.effectiveDate === undefined ? {} : { effectiveDate: entry.effectiveDate }),
      });
      return {
        result: "executed",
        settlement: claimSettlement({
          move: input.move,
          facts: input.facts,
          at: input.at,
          runId: input.runId,
          result: "executed",
          detail: `The claim was lost. ${fallbackLabel(fallback)} was added instead.`,
          phase: "lost",
          attempts,
          runDay: entry.runDay,
          effectiveDate: entry.effectiveDate,
          content: fallbackContent(fallback),
          steps: EffectArray.map(decided.actions, (action) => ({ ...action, decidedAt: input.at })),
        }),
      };
    }
    return {
      result: "failed",
      settlement: claimSettlement({
        move: input.move,
        facts: input.facts,
        at: input.at,
        runId: input.runId,
        result: "failed",
        detail: allChoicesFailed(attempts),
        phase: "lost",
        attempts,
        runDay: input.move.runDay ?? input.facts.today,
        effectiveDate: undefined,
        content: undefined,
        steps: [],
      }),
    };
  });
}

function claimOutcomeOf(
  move: TransactionMoveRowRecord,
  facts: TransactionPlanTeamFacts,
):
  | { readonly status: "with_league"; readonly reason: string }
  | { readonly status: "won"; readonly reason: string }
  | { readonly status: "lost"; readonly reason: string } {
  const claim = move.adds[0];
  if (claim === undefined) {
    return { status: "lost", reason: "The claim named no player, so there was nothing to award." };
  }
  const name = claim.name ?? claim.key;
  if (EffectArray.some(facts.roster, (player) => player.key === claim.key)) {
    return { status: "won", reason: `The league added ${name} to your roster.` };
  }
  switch (facts.poolStatus.get(claim.key)) {
    case "waiver":
      return { status: "with_league", reason: `Your league has not processed ${name} yet.` };
    case "free_agent":
      return {
        status: "lost",
        reason: `The league did not award ${name}; they are a free agent.`,
      };
    case "rostered":
      return {
        status: "lost",
        reason: `The league awarded ${name} to another team.`,
      };
    case "unknown":
    case undefined:
      return {
        status: "with_league",
        reason: `Your league has not published ${name}'s outcome yet.`,
      };
  }
}

function claimSettlement(input: {
  readonly move: TransactionMoveRowRecord;
  readonly facts: TransactionPlanTeamFacts;
  readonly at: DateTime.Utc;
  readonly runId: TransactionRunId;
  readonly result: TransactionMoveResult;
  readonly detail: string;
  readonly phase: TransactionMovePhase;
  readonly attempts: ReadonlyArray<StoredMoveAttempt>;
  readonly runDay: StoredMoveDate;
  readonly effectiveDate: StoredMoveDate | undefined;
  readonly content: TransactionMoveSettlement["content"];
  readonly steps: ReadonlyArray<StoredMoveStep>;
}): TransactionMoveSettlement {
  return {
    move: input.move.id,
    result: input.result,
    detail: input.detail,
    validation: { status: "current", checkedAt: input.at, reasons: [] },
    runDay: input.runDay,
    effectiveDate: input.effectiveDate,
    runPosition: input.move.runPosition,
    phase: input.phase,
    attempts: input.attempts,
    content: input.content,
    run: {
      id: input.runId,
      at: input.at,
      decidedBy: "system",
      surface: "automation.run",
    },
    steps: input.steps,
  };
}

function claimAttemptsOf(
  move: TransactionMoveRowRecord,
  at: DateTime.Utc,
): ReadonlyArray<StoredMoveAttempt> {
  if (move.attempts.length > 0) {
    return move.attempts;
  }
  const claim = move.adds[0];
  if (claim === undefined) {
    return [];
  }
  return [
    {
      kind: "claim",
      player: claim,
      outcome: "pending",
      reason: "Submitted to the league.",
      at: move.resultAt ?? at,
    },
  ];
}

function claimSubmittedAttempts(
  move: TransactionMoveRowRecord,
  detail: string,
  at: DateTime.Utc,
): ReadonlyArray<StoredMoveAttempt> {
  const claim = move.adds[0];
  if (claim === undefined) {
    return move.attempts;
  }
  return withAttempt(claimAttemptsOf(move, at), {
    kind: "claim",
    player: claim,
    outcome: "pending",
    reason: detail,
    at,
  });
}

function withAttempt(
  attempts: ReadonlyArray<StoredMoveAttempt>,
  attempt: StoredMoveAttempt,
): ReadonlyArray<StoredMoveAttempt> {
  const index = EffectOption.getOrElse(
    EffectArray.findFirstIndex(
      attempts,
      (held) => held.kind === attempt.kind && held.player.key === attempt.player.key,
    ),
    () => -1,
  );
  if (index === -1) {
    return [...attempts, attempt];
  }
  return EffectArray.map(attempts, (held, position) => (position === index ? attempt : held));
}

function fallbacksToTry(move: TransactionMoveRowRecord): ReadonlyArray<StoredMovePlayer> {
  const tried = new Map(
    EffectArray.map(
      EffectArray.filter(move.attempts, (attempt) => attempt.kind === "fallback"),
      (attempt) => [attempt.player.key, attempt.outcome] as const,
    ),
  );
  return EffectArray.filter(move.fallbacks, (fallback) => {
    const outcome = tried.get(fallback.key);
    return outcome === undefined || outcome === "retry";
  });
}

function fallbackClaimMove(
  move: TransactionMoveRowRecord,
  fallback: StoredMovePlayer,
  today: StoredMoveDate,
): TransactionMoveRowRecord {
  return {
    ...move,
    kind: "free_agent_add",
    adds: [fallback],
    picks: [],
    slotMove: undefined,
    intent: { kind: "add", to: move.intent?.to ?? "active" },
    placement: undefined,
    bid: undefined,
    runDay: today,
    effectiveDate: undefined,
    decision: "now",
    result: undefined,
    phase: "lost",
  };
}

function fallbackContent(fallback: StoredMovePlayer): TransactionMoveSettlement["content"] {
  return { kind: "free_agent_add", adds: [fallback], fallbacks: [], bid: undefined };
}

function fallbackLabel(fallback: StoredMovePlayer): string {
  return `Your fallback ${fallback.name ?? fallback.key}`;
}

function allChoicesFailed(attempts: ReadonlyArray<StoredMoveAttempt>): string {
  const tried = EffectArray.map(
    attempts,
    (attempt) =>
      `${attempt.kind === "claim" ? "Claim" : "Fallback"} ${attempt.player.name ?? attempt.player.key}: ${attempt.reason}`,
  );
  return EffectArray.join([...tried, "All choices failed. Nothing is waiting."], " ");
}

function emptyRunCounts(): MutableRunCounts {
  return {
    plans: 0,
    claimed: 0,
    busy: 0,
    recovered: 0,
    unavailable: 0,
    moves: 0,
    executed: 0,
    pending: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
    retry: 0,
  };
}

function countRunResult(counts: MutableRunCounts, result: TransactionMoveResult): void {
  switch (result) {
    case "executed":
      counts.executed += 1;
      return;
    case "pending":
      counts.pending += 1;
      return;
    case "failed":
      counts.failed += 1;
      return;
    case "skipped":
      counts.skipped += 1;
      return;
    case "unknown":
      counts.unknown += 1;
      return;
  }
}

function planProjection(input: {
  readonly facts: TransactionPlanTeamFacts;
  readonly open: ReadonlyArray<TransactionPlanMove>;
  readonly stored: ReadonlyArray<TransactionPlanMove>;
}): ReadonlyArray<TransactionPlanMove> {
  return [
    ...input.open,
    ...projectionLegs({
      facts: input.facts,
      submitted: EffectArray.filter(input.stored, (move) => move.result === "executed"),
      dates: effectiveDatesOf(input.open, input.facts),
    }),
  ];
}

function effectiveDatesOf(
  moves: ReadonlyArray<Pick<TransactionPlanMove, "kind" | "runDay" | "effectiveDate">>,
  facts?: Pick<TransactionPlanTeamFacts, "today" | "timing">,
): ReadonlyArray<StoredMoveDate> {
  return [
    ...new Set(
      EffectArray.flatMap(moves, (move) => {
        const effective =
          move.effectiveDate ??
          (facts === undefined
            ? undefined
            : effectiveDateOfMove({
                move,
                runDay: move.runDay ?? facts.today,
                timing: facts.timing,
              }));
        const flatMapped17 = effective === undefined ? [] : [effective];
        return arrayValueIsArray(flatMapped17) ? flatMapped17 : [flatMapped17];
      }),
    ),
  ];
}

function projectionLegs(input: {
  readonly facts: TransactionPlanTeamFacts;
  readonly submitted: ReadonlyArray<TransactionPlanMove>;
  readonly dates: ReadonlyArray<StoredMoveDate>;
}): ReadonlyArray<TransactionPlanMove> {
  return projectedLegs({
    rule: rosterRuleOf(input.facts.constraints, input.facts.slots),
    roster: input.facts.roster,
    submitted: input.submitted,
    dates: input.dates,
    today: input.facts.today,
  });
}

function runPositionOf(
  entry: TransactionPlanMoveEvaluation,
  move: TransactionMoveRowRecord,
): number {
  return entry.runPosition ?? move.position;
}

function groupPosition(
  group: RunGroup,
  entries: ReadonlyMap<TransactionMoveId, TransactionPlanMoveEvaluation>,
): number {
  return EffectArray.reduce(group.moves, Number.MAX_SAFE_INTEGER, (position, move) =>
    Math.min(position, runPositionOf(entryOf(entries, move.id), move)),
  );
}

function staleClaimBefore(at: DateTime.Utc): DateTime.Utc {
  return DateTime.subtractDuration(at, transactionPlanRunStaleMillis);
}

function planKey(plan: TransactionPlanRef): string {
  return `${plan.userId}:${plan.team}`;
}

function entryOf(
  evaluated: ReadonlyMap<TransactionMoveId, TransactionPlanMoveEvaluation>,
  move: TransactionMoveId,
): TransactionPlanMoveEvaluation {
  const entry = evaluated.get(move);
  if (entry === undefined) {
    throw new Error("A plan move was not evaluated");
  }
  return entry;
}

export const transactionPlanSettlement = {
  claimCollision,
  claimPlan,
  claimRefusalOf,
  moveChangeRefusal,
  selectRunGroups,
  blockingRunDependency,
  writeRequestOf,
  writeResultOf,
  settlementOf,
  reconcileClaim,
  claimSubmittedAttempts,
  emptyRunCounts,
  countRunResult,
  planProjection,
  effectiveDatesOf,
  projectionLegs,
  staleClaimBefore,
  planKey,
  entryOf,
};
