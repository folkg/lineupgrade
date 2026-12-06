import { Array as EffectArray, DateTime, Option as EffectOption } from "effect";

import { TeamId } from "#contexts/connections/FantasyTeam.ts";
import { rosterOccupancy } from "#contexts/connections/RosterSlots.ts";
import type { RosterRule } from "#contexts/connections/RosterSlots.ts";
import { isOpenMove } from "#contexts/connections/TransactionPlans.ts";
import type {
  StoredMoveClaim,
  StoredMoveIntent,
  StoredMovePick,
  StoredMovePlayer,
  StoredMoveSlot,
  TransactionDecision,
  TransactionMoveId,
  TransactionMoveKind,
  TransactionMoveProvenance,
  TransactionPlanMoveDraft,
  TransactionPlanMoveView,
  TransactionPlanRefusal,
  TransactionPlanRunRefusal,
  TransactionPlanSnapshot,
  TransactionPlanView,
} from "#contexts/connections/TransactionPlans.ts";

import {
  describeTransactionPlanMove,
  evaluateTransactionPlan,
} from "./TransactionPlanEvaluation.ts";
import type {
  TransactionPlanEvaluation,
  TransactionPlanMove,
  TransactionPlanMoveEvaluation,
  TransactionPlanRosterPlayer,
  TransactionPlanTeamFacts,
} from "./TransactionPlanEvaluation.ts";
import { rosterFixGroupOf } from "./TransactionPlanFixes.ts";
import type { RosterFixDraft } from "./TransactionPlanFixes.ts";
import type { TransactionPlanGroupMember } from "./TransactionPlanGroups.ts";
import type { TransactionTeamCheck } from "./TransactionPlanRead.ts";
import { StoredMoveDate } from "./TransactionPlanRecord.ts";
import type { TransactionMoveRecord } from "./TransactionPlanRecord.ts";
import type { TransactionMoveAppend, TransactionMoveContent } from "./TransactionPlanRepository.ts";

function optionalValue<A>(): A | undefined {
  return undefined;
}

function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

import { transactionPlanSettlement } from "./TransactionPlanSettlement.ts";
import type { CandidateMove, DraftGroup, ProposedEntry } from "./TransactionPlanSettlement.ts";

const { claimCollision, entryOf, planProjection } = transactionPlanSettlement;

function rosterCurePair(input: {
  readonly facts: TransactionPlanTeamFacts;
  readonly rule: RosterRule;
  readonly open: ReadonlyArray<TransactionPlanMove>;
  readonly entries: ReadonlyArray<ProposedEntry>;
  readonly at: DateTime.Utc;
}): readonly [number, number] | undefined {
  const occupancy = rosterOccupancy({ rule: input.rule, players: input.facts.roster });
  if (occupancy.illegal.length === 0) {
    return undefined;
  }
  const group = "lineupkeep-roster-cure";
  for (const curing of input.entries) {
    if (curing.candidate.kind !== "activate" || curing.candidate.group !== undefined) {
      continue;
    }
    if (
      entryOf(
        evaluatedMoves(
          evaluateTransactionPlan({
            facts: input.facts,
            moves: [...input.open, curing.candidate],
            checkedAt: input.at,
          }),
        ),
        curing.candidate.id,
      ).validation.status === "current"
    ) {
      continue;
    }
    for (const funding of input.entries) {
      if (funding === curing || funding.candidate.group !== undefined) {
        continue;
      }
      if (funding.candidate.kind !== "drop" && funding.candidate.kind !== "stash") {
        continue;
      }
      const pair = EffectArray.map([funding.candidate, curing.candidate], (candidate) => ({
        ...candidate,
        group,
      }));
      const evaluation = evaluateTransactionPlan({
        facts: input.facts,
        moves: [...input.open, ...pair],
        checkedAt: input.at,
      });
      const evaluated = evaluatedMoves(evaluation);
      if (
        EffectArray.some(
          pair,
          (entry) => entryOf(evaluated, entry.id).validation.status !== "current",
        )
      ) {
        continue;
      }
      const initial = optionalValue<TransactionPlanMoveEvaluation>();
      const last = EffectArray.reduce(evaluation.moves, initial, (found, entry) =>
        EffectArray.some(pair, (move) => move.id === entry.move) &&
        (found === undefined || (entry.runPosition ?? -1) > (found.runPosition ?? -1))
          ? entry
          : found,
      );
      if (
        last === undefined ||
        rosterOccupancy({ rule: input.rule, players: last.projectedRoster }).illegal.length > 0
      ) {
        continue;
      }
      return [funding.index, curing.index];
    }
  }
  return undefined;
}

function settleProposals(input: {
  readonly team: TeamId;
  readonly projection: ReadonlyArray<TransactionPlanMove>;
  readonly accepted: ReadonlyArray<TransactionPlanMove>;
  readonly proposals: ReadonlyArray<DraftGroup>;
  readonly facts: TransactionPlanTeamFacts;
  readonly roster: ReadonlyMap<string, TransactionPlanRosterPlayer>;
  readonly placeClaims: (place: string) => boolean;
  readonly cures: ReadonlyMap<TransactionMoveId, string>;
  readonly checkedAt: DateTime.Utc;
}): {
  readonly accepted: ReadonlyArray<TransactionPlanMove>;
  readonly refused: ReadonlyArray<TransactionPlanRefusal>;
} {
  let accepted = input.accepted;
  let remaining = [...input.proposals];
  const refused: Array<TransactionPlanRefusal> = [];
  while (remaining.length > 0) {
    const baseline = evaluateTransactionPlan({
      facts: input.facts,
      moves: input.projection,
      checkedAt: input.checkedAt,
    });
    const full = evaluateTransactionPlan({
      facts: input.facts,
      moves: [
        ...input.projection,
        ...EffectArray.flatMap(remaining, (proposal) => {
          const flatMapped12 = proposal.moves;
          return arrayValueIsArray(flatMapped12) ? flatMapped12 : [flatMapped12];
        }),
      ],
      checkedAt: input.checkedAt,
    });
    const broken = brokenExistingMove(baseline, full, accepted);
    if (broken !== undefined) {
      const culprit = EffectOption.getOrUndefined(
        EffectArray.findFirst(remaining, (proposal) =>
          removingGroupKeepsPlan({
            team: input.team,
            projection: input.projection,
            accepted,
            baseline,
            remaining,
            proposal,
            facts: input.facts,
            checkedAt: input.checkedAt,
          }),
        ),
      );
      if (culprit === undefined) {
        for (const proposal of remaining) {
          refused.push(brokenRefusal({ team: input.team, proposal, broken, full }));
        }
        break;
      }
      refused.push(
        brokenRefusal({
          team: input.team,
          proposal: culprit,
          broken,
          full,
        }),
      );
      remaining = EffectArray.filter(remaining, (proposal) => proposal !== culprit);
      continue;
    }

    const refusals = EffectArray.flatMap(remaining, (proposal) => {
      const refusal = groupRefusal({
        team: input.team,
        proposal,
        accepted,
        remaining,
        facts: input.facts,
        full,
        roster: input.roster,
        placeClaims: input.placeClaims,
        cures: input.cures,
      });
      return refusal === undefined ? [] : [{ proposal, refusal }];
    });
    if (refusals.length === 0) {
      accepted = [
        ...accepted,
        ...EffectArray.flatMap(remaining, (proposal) => {
          const flatMapped13 = proposal.moves;
          return arrayValueIsArray(flatMapped13) ? flatMapped13 : [flatMapped13];
        }),
      ];
      break;
    }
    const refusedGroups = new Set(EffectArray.map(refusals, (entry) => entry.proposal));
    for (const entry of refusals) {
      refused.push(entry.refusal);
    }
    remaining = EffectArray.filter(remaining, (proposal) => !refusedGroups.has(proposal));
  }
  return { accepted, refused };
}

function brokenExistingMove(
  baseline: TransactionPlanEvaluation,
  full: TransactionPlanEvaluation,
  accepted: ReadonlyArray<TransactionPlanMove>,
): TransactionPlanMove | undefined {
  const before = evaluatedMoves(baseline);
  const after = evaluatedMoves(full);
  return EffectOption.getOrUndefined(
    EffectArray.findFirst(
      accepted,
      (move) =>
        entryOf(before, move.id).validation.status === "current" &&
        entryOf(after, move.id).validation.status !== "current",
    ),
  );
}

function removingGroupKeepsPlan(input: {
  readonly team: TeamId;
  readonly projection: ReadonlyArray<TransactionPlanMove>;
  readonly accepted: ReadonlyArray<TransactionPlanMove>;
  readonly baseline: TransactionPlanEvaluation;
  readonly remaining: ReadonlyArray<DraftGroup>;
  readonly proposal: DraftGroup;
  readonly facts: TransactionPlanTeamFacts;
  readonly checkedAt: DateTime.Utc;
}): boolean {
  const others = EffectArray.flatMap(
    EffectArray.filter<DraftGroup>(input.remaining, (proposal) => proposal !== input.proposal),
    (proposal) => proposal.moves,
  );
  const after = evaluateTransactionPlan({
    facts: input.facts,
    moves: [...input.projection, ...others],
    checkedAt: input.checkedAt,
  });
  const before = evaluatedMoves(input.baseline);
  const entries = evaluatedMoves(after);
  return EffectArray.every(
    input.accepted,
    (move) =>
      entryOf(before, move.id).validation.status !== "current" ||
      entryOf(entries, move.id).validation.status === "current",
  );
}

function brokenRefusal(input: {
  readonly team: TeamId;
  readonly proposal: DraftGroup;
  readonly broken: TransactionPlanMove;
  readonly full: TransactionPlanEvaluation;
}): TransactionPlanRefusal {
  const reason = entryOf(evaluatedMoves(input.full), input.broken.id).validation.reasons[0];
  return {
    code: reason?.code ?? "invalid_move",
    team: input.team,
    detail: `Changing this plan would make ${describeTransactionPlanMove(input.broken)} impossible: ${reason?.detail ?? "its check no longer passes."}`,
    ...(input.proposal.label === undefined ? {} : { group: input.proposal.label }),
    moves: input.proposal.indexes,
  };
}

function groupRefusal(input: {
  readonly team: TeamId;
  readonly proposal: DraftGroup;
  readonly accepted: ReadonlyArray<TransactionPlanMove>;
  readonly remaining: ReadonlyArray<DraftGroup>;
  readonly facts: TransactionPlanTeamFacts;
  readonly full: TransactionPlanEvaluation;
  readonly roster: ReadonlyMap<string, TransactionPlanRosterPlayer>;
  readonly placeClaims: (place: string) => boolean;
  readonly cures: ReadonlyMap<TransactionMoveId, string>;
}): TransactionPlanRefusal | undefined {
  const fullMoves = evaluatedMoves(input.full);
  const invalid = EffectOption.getOrUndefined(
    EffectArray.findFirst(
      input.proposal.moves,
      (move) => entryOf(fullMoves, move.id).validation.status !== "current",
    ),
  );
  if (invalid !== undefined) {
    const reason = entryOf(fullMoves, invalid.id).validation.reasons[0];
    return {
      code: reason?.code ?? "invalid_move",
      team: input.team,
      detail: cured(
        reason?.detail ?? `${describeTransactionPlanMove(invalid)} cannot run against this plan.`,
        input.cures.get(invalid.id),
      ),
      ...(input.proposal.label === undefined ? {} : { group: input.proposal.label }),
      moves: input.proposal.indexes,
    };
  }

  const days = new Set(
    EffectArray.map(input.proposal.moves, (move) => entryOf(fullMoves, move.id).runDay),
  );
  if (days.size > 1) {
    return {
      code: "group_day_conflict",
      team: input.team,
      detail: `A group runs on one day, and these moves run on ${EffectArray.join([...days], ", ")}.`,
      ...(input.proposal.label === undefined ? {} : { group: input.proposal.label }),
      moves: input.proposal.indexes,
    };
  }

  const collision = claimCollision({
    team: input.team,
    moves: [...input.accepted, ...input.proposal.moves],
    after: input.full,
    roster: input.roster,
    placeClaims: input.placeClaims,
    indexes: input.proposal.indexes,
  });
  if (collision !== undefined) {
    return collision;
  }

  const ungroupedFunding = ungroupedFundedMoveRefusal({
    team: input.team,
    proposal: input.proposal,
    accepted: input.accepted,
    remaining: input.remaining,
    full: input.full,
  });
  if (ungroupedFunding !== undefined) {
    return ungroupedFunding;
  }

  return standaloneStashRefusal({
    team: input.team,
    proposal: input.proposal,
    accepted: input.accepted,
    remaining: input.remaining,
    facts: input.facts,
    fullMoves,
  });
}

function ungroupedFundedMoveRefusal(input: {
  readonly team: TeamId;
  readonly proposal: DraftGroup;
  readonly accepted: ReadonlyArray<TransactionPlanMove>;
  readonly remaining: ReadonlyArray<DraftGroup>;
  readonly full: TransactionPlanEvaluation;
}): TransactionPlanRefusal | undefined {
  const allOpen = new Map<TransactionMoveId, TransactionPlanMove>(
    EffectArray.map(
      [...input.accepted, ...EffectArray.flatMap(input.remaining, (group) => group.moves)],
      (move) => [move.id, move] as const,
    ),
  );
  const stepsByMove = new Map(
    EffectArray.map(input.full.order.steps, (step) => [step.move, step] as const),
  );
  for (const move of input.proposal.moves) {
    const fundedBy = stepsByMove.get(move.id)?.fundedBy;
    if (fundedBy === undefined) {
      continue;
    }
    const funder = allOpen.get(fundedBy);
    if (funder === undefined) {
      continue;
    }
    if (move.group !== undefined && funder.group === move.group) {
      continue;
    }
    if (funder.group !== undefined && funder.group === `roster-fixes:${move.id}`) {
      continue;
    }
    return {
      code: "roster_full",
      team: input.team,
      detail: `${describeTransactionPlanMove(move)} needs a roster place freed by ${describeTransactionPlanMove(funder)}, but they are not linked. Attach the drop to this move (\`drops\`), or put both moves in the same \`group\`.`,
      ...(input.proposal.label === undefined ? {} : { group: input.proposal.label }),
      moves: input.proposal.indexes,
    };
  }
  return undefined;
}

function standaloneStashRefusal(input: {
  readonly team: TeamId;
  readonly proposal: DraftGroup;
  readonly accepted: ReadonlyArray<TransactionPlanMove>;
  readonly remaining: ReadonlyArray<DraftGroup>;
  readonly facts: TransactionPlanTeamFacts;
  readonly fullMoves: ReadonlyMap<TransactionMoveId, TransactionPlanMoveEvaluation>;
}): TransactionPlanRefusal | undefined {
  const stashMove = EffectOption.getOrUndefined(
    EffectArray.findFirst(
      input.proposal.moves,
      (move) =>
        move.kind === "stash" &&
        (move.group === undefined || !move.group.startsWith("roster-fixes:")),
    ),
  );
  if (stashMove === undefined) {
    return undefined;
  }
  const reserveSlots = new Set(
    EffectArray.filter(input.facts.slots, (slot) => slot.kind === "reserve").map(
      (slot) => slot.position,
    ),
  );
  const activeCount = EffectArray.filter(
    input.facts.roster,
    (player) => player.slot === undefined || !reserveSlots.has(player.slot),
  ).length;
  if (activeCount > input.facts.constraints.rosterMaximum) {
    return undefined;
  }
  const runDay = entryOf(input.fullMoves, stashMove.id).runDay;
  const allOpen: ReadonlyArray<TransactionPlanMove> = [
    ...input.accepted,
    ...EffectArray.flatMap(input.remaining, (group) => group.moves),
  ];
  const hasPairedConsumer = EffectArray.some(allOpen, (move) => {
    if (move.id === stashMove.id) {
      return false;
    }
    const evaluated = input.fullMoves.get(move.id);
    if (evaluated === undefined || evaluated.runDay !== runDay) {
      return false;
    }
    if (move.kind === "activate") {
      return true;
    }
    if (move.kind === "free_agent_add" || move.kind === "waiver_claim") {
      return (move.intent?.to ?? "active") === "active";
    }
    return false;
  });
  if (hasPairedConsumer) {
    return undefined;
  }
  return {
    code: "stash_without_paired_add",
    team: input.team,
    detail: `${describeTransactionPlanMove(stashMove)} frees an active roster spot with no paired add or activation on ${runDay}. Propose the stash together with the add or activate it enables (sharing a group label).`,
    ...(input.proposal.label === undefined ? {} : { group: input.proposal.label }),
    moves: input.proposal.indexes,
  };
}

function revalidationRefusal(input: {
  readonly team: TeamId;
  readonly target: TransactionPlanMove;
  readonly moves: ReadonlyArray<TransactionPlanMove>;
  readonly before: TransactionPlanEvaluation;
  readonly after: TransactionPlanEvaluation;
  readonly requireTarget: boolean;
  readonly indexes: ReadonlyArray<number>;
}): TransactionPlanRefusal | undefined {
  const beforeMoves = evaluatedMoves(input.before);
  const afterMoves = evaluatedMoves(input.after);
  if (input.requireTarget) {
    const entry = entryOf(afterMoves, input.target.id);
    if (entry.validation.status !== "current") {
      const reason = entry.validation.reasons[0];
      return {
        code: reason?.code ?? "invalid_move",
        team: input.team,
        detail: reason?.detail ?? `${describeTransactionPlanMove(input.target)} cannot run.`,
        moves: input.indexes,
      };
    }
  }
  for (const move of input.moves) {
    const beforeEntry = entryOf(beforeMoves, move.id);
    const afterEntry = entryOf(afterMoves, move.id);
    if (beforeEntry.validation.status !== "current" || afterEntry.validation.status === "current") {
      continue;
    }
    const reason = afterEntry.validation.reasons[0];
    return {
      code: reason?.code ?? "invalid_move",
      team: input.team,
      detail: `Changing this plan would make ${describeTransactionPlanMove(move)} impossible: ${reason?.detail ?? "its check no longer passes."}`,
      moves: input.indexes,
    };
  }
  return undefined;
}

function planViewOf(input: {
  readonly stored: ReadonlyArray<TransactionMoveRecord>;
  readonly facts: TransactionPlanTeamFacts;
  readonly checkedAt: DateTime.Utc;
  readonly team: TeamId;
}): TransactionPlanView {
  const open = EffectArray.filter(input.stored, isOpenMove);
  const openIds = new Set(EffectArray.map(open, (move) => move.id));
  const evaluation = evaluateTransactionPlan({
    facts: input.facts,
    moves: planProjection({ facts: input.facts, open, stored: input.stored }),
    checkedAt: input.checkedAt,
  });
  const evaluated = evaluatedMoves(evaluation);
  const blockages = new Map(
    EffectArray.map(evaluation.order.blocked, (entry) => [entry.move, entry.detail] as const),
  );
  const openById = new Map(EffectArray.map(open, (move) => [move.id, move] as const));
  const runOrder = EffectArray.flatMap(evaluation.order.steps, (step) => {
    const flatMapped18 = openIds.has(step.move) ? [step.move] : [];
    return arrayValueIsArray(flatMapped18) ? flatMapped18 : [flatMapped18];
  });
  const runOrderIds = new Set(runOrder);
  const ordered = [
    ...EffectArray.map(runOrder, (id) => requireMove(openById, id)),
    ...EffectArray.filter(open, (move) => !runOrderIds.has(move.id)),
    ...EffectArray.filter(input.stored, (move) => !openIds.has(move.id)),
  ];
  return {
    team: input.team,
    today: input.facts.today,
    moves: EffectArray.map(ordered, (move) =>
      moveView(move, evaluated.get(move.id), blockages.get(move.id), input.facts.today),
    ),
    groups: evaluation.groups,
  };
}

function moveView(
  move: TransactionMoveRecord,
  entry: TransactionPlanMoveEvaluation | undefined,
  blockage: string | undefined,
  today: StoredMoveDate,
): TransactionPlanMoveView {
  return {
    move: move.id,
    group: move.group,
    kind: move.kind,
    adds: move.adds,
    fallbacks: move.fallbacks,
    drops: move.drops,
    picks: move.picks,
    slotMove: move.slotMove,
    intent: move.intent,
    counterpartyKey: move.counterpartyKey,
    bid: move.bid,
    reason: move.reason,
    decision: planDecision(move, today),
    runDay: entry?.runDay ?? move.runDay,
    effectiveDate: entry?.effectiveDate ?? move.effectiveDate,
    sendsAt: entry?.sendsAt,
    dueToday: entry?.dueToday ?? false,
    phase: move.phase,
    attempts: move.attempts,
    validation: entry?.validation ?? move.validation,
    placement: entry?.placement ?? move.placement,
    claims: entry?.claims ?? move.claims,
    runPosition: entry?.runPosition,
    dependsOn: entry?.dependsOn ?? [],
    blockage,
    projection: entry?.projectedRoster ?? [],
    ...(move.decidedAt === undefined ? {} : { decidedAt: move.decidedAt }),
    ...(move.confirmedAt === undefined || move.confirmedBy === undefined
      ? {}
      : { confirmation: { by: move.confirmedBy, at: move.confirmedAt } }),
    ...(move.runAt === undefined ? {} : { runAt: move.runAt }),
  };
}

function draftCandidate(input: {
  readonly draft: TransactionPlanMoveDraft;
  readonly id: TransactionMoveId;
  readonly position: number;
  readonly group: string | undefined;
  readonly effectiveDate: StoredMoveDate | undefined;
  readonly roster: ReadonlyMap<string, TransactionPlanRosterPlayer>;
  readonly facts: TransactionPlanTeamFacts;
}): CandidateMove {
  const draft = input.draft;
  return {
    id: input.id,
    group: input.group,
    position: input.position,
    kind: draft.kind,
    adds: EffectArray.map(draft.adds ?? [], (key) => poolPlayer(key, input.facts)),
    fallbacks: EffectArray.map(draft.fallbacks ?? [], (key) => poolPlayer(key, input.facts)),
    drops: EffectArray.map(draft.drops ?? [], (key) => rosterPlayer(key, input.roster)),
    picks: draft.picks ?? [],
    slotMove:
      draft.slotMove === undefined
        ? undefined
        : storedSlot(input.roster, draft.slotMove.player, draft.slotMove.toSlot),
    intent: draftIntent(draft, input.roster),
    counterpartyKey: draft.counterparty,
    bid: draft.bid,
    reason: draft.reason,
    runDay: draft.runDay,
    effectiveDate: input.effectiveDate,
    decision: decisionFor(draft.runDay, input.facts.today),
    result: undefined,
  };
}

function draftIntent(
  draft: TransactionPlanMoveDraft,
  roster: ReadonlyMap<string, TransactionPlanRosterPlayer>,
): StoredMoveIntent | undefined {
  if (draft.kind === "activate" || draft.kind === "stash") {
    return {
      kind: draft.kind,
      ...(draft.player === undefined ? {} : { player: rosterPlayer(draft.player, roster) }),
    };
  }
  if (draft.kind === "free_agent_add" || draft.kind === "waiver_claim") {
    return { kind: "add", to: draft.to ?? "active" };
  }
  return undefined;
}

function proposedGroups(entries: ReadonlyArray<ProposedEntry>): ReadonlyArray<DraftGroup> {
  const groups = new Map<string, DraftGroup>();
  for (const entry of entries) {
    const held = groups.get(entry.settleKey);
    if (held === undefined) {
      groups.set(entry.settleKey, {
        label: entry.label,
        indexes: [entry.index],
        moves: [entry.candidate],
      });
      continue;
    }
    if (!held.indexes.includes(entry.index)) {
      held.indexes.push(entry.index);
    }
    held.moves.push(entry.candidate);
  }
  return [...groups.values()];
}

function fixCandidateOf(input: {
  readonly fix: RosterFixDraft;
  readonly id: TransactionMoveId;
  readonly group: string;
  readonly funded: TransactionPlanMove;
}): CandidateMove {
  const fix = input.fix;
  return {
    id: input.id,
    group: input.group,
    position: input.funded.position,
    kind: fix.kind,
    adds: [],
    fallbacks: [],
    drops: [],
    picks: [],
    slotMove:
      fix.kind === "slot_move" && fix.toSlot !== undefined
        ? { playerKey: fix.playerKey, playerName: fix.playerName, toSlot: fix.toSlot }
        : undefined,
    intent:
      fix.kind === "slot_move"
        ? undefined
        : { kind: fix.kind, player: { key: fix.playerKey, name: fix.playerName } },
    counterpartyKey: undefined,
    bid: undefined,
    reason: fix.detail,
    runDay: input.funded.runDay,
    effectiveDate: input.funded.effectiveDate,
    decision: input.funded.decision,
    result: undefined,
  };
}

function ownerDecision(surface: string): TransactionDecision {
  return { decidedBy: "owner", surface };
}

function storedSnapshot(moves: ReadonlyArray<TransactionMoveRecord>): TransactionPlanSnapshot {
  const initial = optionalValue<DateTime.Utc>();
  const latest = EffectArray.reduce(moves, initial, (found, move) =>
    move.validation.checkedAt !== undefined &&
    (found === undefined || move.validation.checkedAt > found)
      ? move.validation.checkedAt
      : found,
  );
  return latest === undefined
    ? {
        status: "unavailable",
        note: "The league and roster could not be read live, and no move carries a recorded check.",
      }
    : {
        status: "stored",
        checkedAt: latest,
        note: "The league and roster could not be read live, so this is the most recent recorded check.",
      };
}

function appendOf(
  candidate: CandidateMove,
  entry: TransactionPlanMoveEvaluation,
  claims: ReadonlyArray<StoredMoveClaim>,
  proposedBy: TransactionMoveProvenance,
  decision: TransactionDecision,
  at: DateTime.Utc,
): TransactionMoveAppend {
  return {
    id: candidate.id,
    proposedBy,
    content: {
      group: candidate.group,
      kind: candidate.kind,
      adds: candidate.adds,
      fallbacks: candidate.fallbacks,
      drops: candidate.drops,
      picks: candidate.picks,
      slotMove: candidate.slotMove,
      intent: candidate.intent,
      placement: entry.placement,
      counterpartyKey: candidate.counterpartyKey,
      bid: candidate.bid,
      reason: candidate.reason,
      runDay: candidate.runDay,
      effectiveDate: entry.effectiveDate,
      phase: undefined,
      attempts: [],
      decision: candidate.decision,
      decidedAt: candidate.decision === "saved" ? at : undefined,
      decidedBy: decision.decidedBy,
      surface: decision.surface,
      confirmedAt: undefined,
      confirmedBy: undefined,
      validation: entry.validation,
    },
    claims,
  };
}

function contentOfMove(
  move: TransactionMoveRecord,
  entry: TransactionPlanMoveEvaluation,
  runDay: StoredMoveDate | undefined,
  today: StoredMoveDate,
  decision: TransactionDecision,
  at: DateTime.Utc,
): TransactionMoveContent {
  return {
    group: move.group,
    kind: move.kind,
    adds: move.adds,
    fallbacks: move.fallbacks,
    drops: move.drops,
    picks: move.picks,
    slotMove: move.slotMove,
    intent: move.intent,
    placement: entry.placement,
    counterpartyKey: move.counterpartyKey,
    bid: move.bid,
    reason: move.reason,
    runDay,
    effectiveDate: entry.effectiveDate,
    phase: move.phase,
    attempts: move.attempts,
    decision: decisionFor(runDay, today),
    decidedAt: decisionFor(runDay, today) === "saved" ? at : undefined,
    decidedBy: decision.decidedBy,
    surface: decision.surface,
    confirmedAt: undefined,
    confirmedBy: undefined,
    validation: entry.validation,
  };
}

function contentOfCandidate(
  candidate: CandidateMove,
  entry: TransactionPlanMoveEvaluation,
  today: StoredMoveDate,
  decision: TransactionDecision,
  at: DateTime.Utc,
): TransactionMoveContent {
  return {
    group: candidate.group,
    kind: candidate.kind,
    adds: candidate.adds,
    fallbacks: candidate.fallbacks,
    drops: candidate.drops,
    picks: candidate.picks,
    slotMove: candidate.slotMove,
    intent: candidate.intent,
    placement: entry.placement,
    counterpartyKey: candidate.counterpartyKey,
    bid: candidate.bid,
    reason: candidate.reason,
    runDay: candidate.runDay,
    effectiveDate: entry.effectiveDate,
    phase: undefined,
    attempts: [],
    decision: decisionFor(candidate.runDay, today),
    decidedAt: decisionFor(candidate.runDay, today) === "saved" ? at : undefined,
    decidedBy: decision.decidedBy,
    surface: decision.surface,
    confirmedAt: undefined,
    confirmedBy: undefined,
    validation: entry.validation,
  };
}

function preservedDecisionOf(
  move: TransactionMoveRecord,
): Pick<
  TransactionMoveContent,
  "decision" | "decidedAt" | "decidedBy" | "surface" | "confirmedAt" | "confirmedBy"
> {
  return {
    decision: move.decision,
    decidedAt: move.decidedAt,
    decidedBy: move.decidedBy,
    surface: move.surface,
    confirmedAt: move.confirmedAt,
    confirmedBy: move.confirmedBy,
  };
}

function sameMoveShape(move: TransactionMoveRecord, candidate: CandidateMove): boolean {
  return (
    move.kind === candidate.kind &&
    samePlayerKeys(move.adds, candidate.adds) &&
    samePlayerKeys(move.fallbacks, candidate.fallbacks) &&
    samePlayerKeys(move.drops, candidate.drops) &&
    samePicks(move.picks, candidate.picks) &&
    sameSlot(move.slotMove, candidate.slotMove) &&
    sameIntent(move.intent, candidate.intent) &&
    move.counterpartyKey === candidate.counterpartyKey &&
    move.bid === candidate.bid &&
    move.reason === candidate.reason &&
    move.runDay === candidate.runDay
  );
}

function samePlayerKeys(
  left: ReadonlyArray<StoredMovePlayer>,
  right: ReadonlyArray<StoredMovePlayer>,
): boolean {
  return (
    left.length === right.length &&
    EffectArray.every(left, (player, index) => player.key === right[index]?.key)
  );
}

function samePicks(
  left: ReadonlyArray<StoredMovePick>,
  right: ReadonlyArray<StoredMovePick>,
): boolean {
  return (
    left.length === right.length &&
    EffectArray.every(left, (pick, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        pick.round === other.round &&
        pick.sourceTeamKey === other.sourceTeamKey &&
        pick.destinationTeamKey === other.destinationTeamKey
      );
    })
  );
}

function sameSlot(left: StoredMoveSlot | undefined, right: StoredMoveSlot | undefined): boolean {
  return left === undefined || right === undefined
    ? left === right
    : left.playerKey === right.playerKey && left.toSlot === right.toSlot;
}

function sameIntent(
  left: StoredMoveIntent | undefined,
  right: StoredMoveIntent | undefined,
): boolean {
  return left === undefined || right === undefined
    ? left === right
    : left.kind === right.kind && left.to === right.to && left.player?.key === right.player?.key;
}

function movedToDay(
  move: TransactionPlanMove,
  runDay: StoredMoveDate | undefined,
  today: StoredMoveDate,
): TransactionPlanMove {
  return { ...move, runDay, effectiveDate: undefined, decision: decisionFor(runDay, today) };
}

function groupMemberOf(
  move: TransactionMoveRecord,
  check: TransactionTeamCheck | undefined,
): TransactionPlanGroupMember {
  const evaluated = check?.status === "checked" ? check.moves.get(move.id) : undefined;
  if (check?.status !== "checked" || evaluated === undefined) {
    return {
      move,
      validation: move.validation,
      blockedBy: undefined,
      runPosition: move.runPosition,
    };
  }
  return {
    move,
    validation: evaluated.validation,
    blockedBy: check.blocked.get(move.id),
    runPosition: evaluated.runPosition ?? move.runPosition,
  };
}

function withCure(
  refusal: TransactionPlanRefusal,
  cure: string | undefined,
): TransactionPlanRefusal {
  return { ...refusal, detail: cured(refusal.detail, cure) };
}

function cured(detail: string, cure: string | undefined): string {
  return cure === undefined || detail.endsWith(cure) ? detail : `${detail} ${cure}`;
}

function fixPeers(
  open: ReadonlyArray<TransactionMoveRecord>,
  move: TransactionMoveRecord,
): ReadonlyArray<TransactionMoveRecord> {
  const group = rosterFixGroupOf(move.id);
  return EffectArray.filter(open, (entry) => entry.group === group);
}

function nonEmpty<A>(values: ReadonlyArray<A>, detail: string): readonly [A, ...Array<A>] {
  const [first, ...rest] = values;
  if (first === undefined) {
    throw new Error(detail);
  }
  return [first, ...rest];
}

function cardMoves(
  stored: ReadonlyArray<TransactionMoveRecord>,
  move: TransactionMoveRecord,
): ReadonlyArray<TransactionMoveRecord> {
  const selected = new Set<TransactionMoveId>();
  const include = (held: TransactionMoveRecord): void => {
    selected.add(held.id);
    for (const peer of stored) {
      if (peer.group !== undefined && peer.group === held.group) {
        selected.add(peer.id);
      }
    }
    for (const fix of fixPeers(stored, held)) {
      selected.add(fix.id);
    }
  };
  include(move);
  const funded = EffectOption.getOrUndefined(
    EffectArray.findFirst(stored, (entry) => rosterFixGroupOf(entry.id) === move.group),
  );
  if (funded !== undefined) {
    include(funded);
  }
  return EffectArray.filter(stored, (entry) => selected.has(entry.id));
}

function retryRefusal(input: {
  readonly team: TeamId;
  readonly members: ReadonlyArray<TransactionMoveRecord>;
}): TransactionPlanRunRefusal | undefined {
  const refusal = (code: string, detail: string): TransactionPlanRunRefusal => ({
    code,
    team: input.team,
    detail,
    moves: EffectArray.map(input.members, (member) => member.id),
  });
  const executed = EffectOption.getOrUndefined(
    EffectArray.findFirst(input.members, (member) => member.result === "executed"),
  );
  if (executed !== undefined) {
    return refusal(
      "group_ran_in_part",
      `${describeTransactionPlanMove(executed)} already reached your league, so this group cannot be retried whole. Discard what is left instead.`,
    );
  }
  const discarded = EffectOption.getOrUndefined(
    EffectArray.findFirst(input.members, (member) => member.decision === "discarded"),
  );
  if (discarded !== undefined) {
    return refusal(
      "group_not_whole",
      `Part of this group was discarded, so the rest cannot be retried. Discard what is left, or form the move again.`,
    );
  }
  const claimed = EffectOption.getOrUndefined(
    EffectArray.findFirst(input.members, (member) => member.phase !== undefined),
  );
  if (claimed !== undefined) {
    return refusal(
      "move_already_claimed",
      `${describeTransactionPlanMove(claimed)} already went to your league as a claim, so it cannot be retried. Discard what is left.`,
    );
  }
  const waiting = EffectOption.getOrUndefined(
    EffectArray.findFirst(input.members, (member) => member.result === "pending"),
  );
  if (waiting !== undefined) {
    return refusal(
      "move_waiting",
      `${describeTransactionPlanMove(waiting)} waits on the league's answer, so it cannot be retried.`,
    );
  }
  const unknown = EffectOption.getOrUndefined(
    EffectArray.findFirst(input.members, (member) => member.result === "unknown"),
  );
  if (unknown !== undefined) {
    return refusal(
      "move_unknown",
      `${describeTransactionPlanMove(unknown)} has an unknown outcome. Check your league, then discard it or form the move again.`,
    );
  }
  const notFailed = EffectOption.getOrUndefined(
    EffectArray.findFirst(
      input.members,
      (member) => member.result !== "failed" && member.result !== "skipped",
    ),
  );
  if (notFailed !== undefined) {
    return refusal(
      "move_not_failed",
      `Nothing in this group failed, so there is nothing to retry.`,
    );
  }
  const invalid = EffectOption.getOrUndefined(
    EffectArray.findFirst(input.members, (member) => member.validation.status !== "current"),
  );
  if (invalid !== undefined) {
    return refusal(
      "move_check_stale",
      invalid.validation.reasons[0]?.detail ??
        `${describeTransactionPlanMove(invalid)} did not pass its latest check, so it cannot be retried.`,
    );
  }
  return undefined;
}

function confirmationTargets(
  open: ReadonlyArray<TransactionMoveRecord>,
  requested: ReadonlyArray<TransactionMoveRecord>,
): ReadonlyArray<TransactionMoveRecord> {
  const selected = new Set<TransactionMoveId>();
  for (const move of requested) {
    selected.add(move.id);
    for (const peer of groupPeers(open, move)) {
      selected.add(peer.id);
    }
    for (const fix of fixPeers(open, move)) {
      selected.add(fix.id);
    }
    const funded = EffectOption.getOrUndefined(
      EffectArray.findFirst(open, (entry) => rosterFixGroupOf(entry.id) === move.group),
    );
    if (funded === undefined) {
      continue;
    }
    selected.add(funded.id);
    for (const fix of fixPeers(open, funded)) {
      selected.add(fix.id);
    }
  }
  return EffectArray.filter(open, (move) => selected.has(move.id));
}

function isDueMove(move: TransactionMoveRecord, today: StoredMoveDate): boolean {
  return move.runDay === undefined || move.runDay <= today;
}

function groupPeers(
  open: ReadonlyArray<TransactionMoveRecord>,
  move: TransactionMoveRecord,
): ReadonlyArray<TransactionMoveRecord> {
  if (move.group === undefined) {
    return [];
  }
  return EffectArray.filter(open, (entry) => entry.id !== move.id && entry.group === move.group);
}

function poolPlayer(key: string, facts: TransactionPlanTeamFacts): StoredMovePlayer {
  const pooled = facts.pool.get(key);
  if (pooled === undefined) {
    return { key };
  }
  return {
    key,
    name: pooled.name,
    ...(pooled.positions[0] === undefined ? {} : { position: pooled.positions[0] }),
    availability: pooled.availability,
  };
}

function rosterPlayer(
  key: string,
  roster: ReadonlyMap<string, TransactionPlanRosterPlayer>,
): StoredMovePlayer {
  const player = roster.get(key);
  if (player === undefined) {
    return { key };
  }
  return {
    key,
    name: player.name,
    ...(player.positions[0] === undefined ? {} : { position: player.positions[0] }),
  };
}

function storedSlot(
  roster: ReadonlyMap<string, TransactionPlanRosterPlayer>,
  playerKey: string,
  toSlot: string,
): StoredMoveSlot {
  const player = roster.get(playerKey);
  return {
    playerKey,
    ...(player === undefined ? {} : { playerName: player.name }),
    toSlot,
  };
}

function evaluatedMoves(
  evaluation: TransactionPlanEvaluation,
): ReadonlyMap<TransactionMoveId, TransactionPlanMoveEvaluation> {
  return new Map(EffectArray.map(evaluation.moves, (entry) => [entry.move, entry] as const));
}

function requireMove(
  open: ReadonlyMap<TransactionMoveId, TransactionMoveRecord>,
  move: TransactionMoveId,
): TransactionMoveRecord {
  const entry = open.get(move);
  if (entry === undefined) {
    throw new Error("An ordered move was not in the plan");
  }
  return entry;
}

function planDecision(move: TransactionMoveRecord, today: StoredMoveDate): TransactionPlanDecision {
  if (move.decision === "discarded") {
    return "discarded";
  }
  if (move.decision === "saved" && (move.runDay === undefined || move.runDay <= today)) {
    return "undecided";
  }
  return move.decision;
}

function decisionFor(
  runDay: StoredMoveDate | undefined,
  today: StoredMoveDate,
): TransactionPlanDecision {
  return runDay === undefined || runDay <= today ? "undecided" : "saved";
}

type TransactionPlanDecision = "undecided" | "saved" | "now" | "confirmed" | "discarded";

function namedPlayers(
  moves: ReadonlyArray<{
    readonly adds: ReadonlyArray<StoredMovePlayer>;
    readonly fallbacks: ReadonlyArray<StoredMovePlayer>;
  }>,
): ReadonlyArray<string> {
  return [
    ...new Set(
      EffectArray.flatMap(moves, (move) =>
        EffectArray.map([...move.adds, ...move.fallbacks], (add) => add.key),
      ),
    ),
  ];
}

function draftPlayers(drafts: ReadonlyArray<TransactionPlanMoveDraft>): ReadonlyArray<string> {
  return [
    ...new Set(
      EffectArray.flatMap(drafts, (draft) => [...(draft.adds ?? []), ...(draft.fallbacks ?? [])]),
    ),
  ];
}

function needsBudget(
  moves: ReadonlyArray<{ readonly kind?: TransactionMoveKind; readonly bid?: number }>,
): boolean {
  return EffectArray.some(moves, (move) => move.kind === "waiver_claim" || move.bid !== undefined);
}

function requireId(ids: ReadonlyArray<TransactionMoveId>, index: number): TransactionMoveId {
  const id = ids[index];
  if (id === undefined) {
    throw new Error("A drafted move was not assigned an identifier");
  }
  return id;
}

export const transactionPlanViews = {
  nonEmpty,
  rosterCurePair,
  settleProposals,
  revalidationRefusal,
  planViewOf,
  draftCandidate,
  proposedGroups,
  fixCandidateOf,
  ownerDecision,
  storedSnapshot,
  appendOf,
  contentOfMove,
  contentOfCandidate,
  preservedDecisionOf,
  sameMoveShape,
  movedToDay,
  groupMemberOf,
  withCure,
  fixPeers,
  cardMoves,
  retryRefusal,
  confirmationTargets,
  isDueMove,
  groupPeers,
  evaluatedMoves,
  decisionFor,
  namedPlayers,
  draftPlayers,
  needsBudget,
  requireId,
};
