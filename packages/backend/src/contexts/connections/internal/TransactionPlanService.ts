import {
  Array as EffectArray,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Schema,
  Option as EffectOption,
} from "effect";
import { SecureRandom } from "effect/crypto";

import type { UserId } from "#contexts/auth/User.ts";
import { TeamId } from "#contexts/connections/FantasyTeam.ts";
import { PlayerRef } from "#contexts/connections/QueryValues.ts";
import {
  exclusivePlace,
  rosterOccupancy,
  rosterRuleOf,
} from "#contexts/connections/RosterSlots.ts";
import type { RosterRule } from "#contexts/connections/RosterSlots.ts";
import {
  TransactionPlanFactsUnavailable,
  TransactionPlanMoveNotFound,
  TransactionPlanPersistenceFailed,
  TransactionPlanRunInProgress,
  TransactionPlanService,
  TransactionPlanTeamNotFound,
  TransactionRunId as TransactionRunIdSchema,
  TransactionScheduleDispatcher,
  isOpenMove,
} from "#contexts/connections/TransactionPlans.ts";
import type { TransactionTimingPreference } from "#contexts/connections/TransactionPlans.ts";
import type {
  TransactionDecision,
  TransactionMoveCursor,
  TransactionMoveId,
  TransactionMoveList,
  TransactionMoveListInput,
  TransactionMovePageLimit,
  TransactionMoveReadState,
  TransactionMoveResult,
  TransactionPlanConfirmation,
  TransactionPlanConfirmInput,
  TransactionPlanCountsInput,
  TransactionPlanDiscardGroupInput,
  TransactionPlanDiscardInput,
  TransactionPlanEditInput,
  TransactionPlanEvaluatedMove,
  TransactionPlanEvaluateRefsInput,
  TransactionPlanEvaluateResult,
  TransactionPlanFixInput,
  TransactionPlanMoveDraft,
  TransactionPlanProposeInput,
  TransactionPlanRead,
  TransactionPlanReadInput,
  TransactionPlanRefMoveDraft,
  TransactionPlanResult,
  TransactionPlanRefProposeInput,
  TransactionPlanRefusal,
  TransactionPlanRetry,
  TransactionPlanRetryInput,
  TransactionPlanSaveInput,
  TransactionPlanServiceError,
  TransactionPlanSubmission,
  TransactionPlanSubmitInput,
  TransactionPlanView,
  TransactionRunId,
  TransactionRunRecord,
  TransactionTimelineInput,
} from "#contexts/connections/TransactionPlans.ts";

import { nextCheckAt } from "./CheckSchedule.ts";
import { planReserveMoves } from "./LineupPlanning.ts";
import { QueryTokens } from "./QueryTokens.ts";
import { verifySettlement } from "./TransactionMoveWorkflow.ts";
import {
  describeTransactionPlanMove,
  evaluateTransactionPlan,
} from "./TransactionPlanEvaluation.ts";
import type {
  TransactionPlanMove,
  TransactionPlanMoveEvaluation,
  TransactionPlanTeamFacts,
} from "./TransactionPlanEvaluation.ts";
import { rosterFixGroupOf, searchRosterFixes } from "./TransactionPlanFixes.ts";
import type { RosterFixDraft } from "./TransactionPlanFixes.ts";
import { planGroupReads } from "./TransactionPlanGroups.ts";
import {
  countTotals,
  moveCursor,
  moveDays,
  moveReadView,
  moveReadViews,
  planDays,
} from "./TransactionPlanRead.ts";
import type { TransactionTeamCheck } from "./TransactionPlanRead.ts";
import {
  StoredMoveDate,
  TransactionMoveId as TransactionMoveIdSchema,
} from "./TransactionPlanRecord.ts";
import type {
  TransactionMoveRecord,
  TransactionMoveRowRecord,
  TransactionPlanRecord,
} from "./TransactionPlanRecord.ts";
import type { TransactionMoveSettlement, TransactionPlanRef } from "./TransactionPlanRepository.ts";
import { TransactionPlanRepository } from "./TransactionPlanRepository.ts";
import { TransactionPlanWrites } from "./TransactionPlanWrites.ts";
import { computeScheduledAt } from "./TransactionTiming.ts";

function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(value: A, f: (value: A) => B): B;
function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(
  value: A | null | undefined,
  f: (value: A) => B,
): B | undefined;
function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(
  value: A | null | undefined,
  f: (value: A) => B,
): B | undefined {
  return value === undefined || value === null ? undefined : f(value);
}

function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

export {
  TransactionPlanFactsUnavailable,
  TransactionPlanPersistenceFailed,
  TransactionPlanService,
} from "#contexts/connections/TransactionPlans.ts";

import { transactionPlanSettlement } from "./TransactionPlanSettlement.ts";
import type {
  DueClaim,
  ProposedEntry,
  RunMode,
  RunState,
  RunStop,
} from "./TransactionPlanSettlement.ts";
import { transactionPlanViews } from "./TransactionPlanViews.ts";

const {
  blockingRunDependency,
  claimPlan,
  claimRefusalOf,
  claimSubmittedAttempts,
  countRunResult,
  effectiveDatesOf,
  emptyRunCounts,
  entryOf,
  moveChangeRefusal,
  planKey,
  planProjection,
  projectionLegs,
  reconcileClaim,
  selectRunGroups,
  settlementOf,
  staleClaimBefore,
  writeRequestOf,
  writeResultOf,
} = transactionPlanSettlement;

const {
  appendOf,
  cardMoves,
  confirmationTargets,
  contentOfCandidate,
  contentOfMove,
  decisionFor,
  draftCandidate,
  draftPlayers,
  evaluatedMoves,
  fixCandidateOf,
  fixPeers,
  groupMemberOf,
  groupPeers,
  isDueMove,
  movedToDay,
  namedPlayers,
  needsBudget,
  nonEmpty,
  ownerDecision,
  planViewOf,
  preservedDecisionOf,
  proposedGroups,
  requireId,
  retryRefusal,
  revalidationRefusal,
  rosterCurePair,
  sameMoveShape,
  settleProposals,
  storedSnapshot,
  withCure,
} = transactionPlanViews;

const transactionPlanTickDecision: TransactionDecision = {
  decidedBy: "system",
  surface: "automation.run",
};
const transactionRunWaitAttempts = 120;
const transactionRunPollMillis = 250;

export type TransactionPlanFactsShape = {
  readonly read: (input: {
    readonly userId: UserId;
    readonly team: TeamId;
    readonly at: DateTime.Utc;
    readonly players: ReadonlyArray<string>;
    readonly needsBudget: boolean;
  }) => Effect.Effect<TransactionPlanTeamFacts, TransactionPlanFactsUnavailable>;
  readonly today: (input: {
    readonly userId: UserId;
    readonly team: TeamId;
    readonly at: DateTime.Utc;
  }) => Effect.Effect<StoredMoveDate, TransactionPlanFactsUnavailable>;
};

export class TransactionPlanFacts extends Context.Service<
  TransactionPlanFacts,
  TransactionPlanFactsShape
>()(
  "@lineupgrade/backend/contexts/connections/internal/TransactionPlanService/TransactionPlanFacts",
) {}

export const TransactionPlanServiceLive = Layer.effect(
  TransactionPlanService,
  Effect.gen(function* () {
    const repository = yield* TransactionPlanRepository;
    const factsPort = yield* TransactionPlanFacts;
    const tokens = yield* QueryTokens;
    const maybeDispatcher = yield* Effect.serviceOption(TransactionScheduleDispatcher);
    const scheduleDispatcher = Option.getOrElse(maybeDispatcher, () => ({
      scheduleTeamRun: () => Effect.void,
    }));

    const lookaheadWindowMinutes = 65;

    const dispatchIfSoon = (input: {
      readonly team: TeamId;
      readonly runDay: StoredMoveDate;
      readonly scheduledAt: DateTime.Utc | undefined;
      readonly at: DateTime.Utc;
    }): Effect.Effect<void> => {
      if (input.scheduledAt === undefined) {
        return Effect.void;
      }
      const scheduledMs = DateTime.toEpochMillis(input.scheduledAt);
      const nowMs = DateTime.toEpochMillis(input.at);
      const horizonMs = DateTime.toEpochMillis(
        DateTime.add(input.at, { minutes: lookaheadWindowMinutes }),
      );
      if (scheduledMs <= nowMs || scheduledMs > horizonMs) {
        return Effect.void;
      }
      const minuteBucket = Math.floor(scheduledMs / 60_000);
      return scheduleDispatcher.scheduleTeamRun({
        team: input.team,
        runAt: input.scheduledAt,
        dedupeKey: `${input.runDay}-${String(minuteBucket)}`,
      });
    };

    const resolveScheduledAtForDay = (input: {
      readonly userId: UserId;
      readonly runDay: StoredMoveDate;
      readonly preference: TransactionTimingPreference;
      readonly providerTimeZone: string | undefined;
    }): Effect.Effect<DateTime.Utc | undefined, TransactionPlanPersistenceFailed> =>
      Effect.gen(function* () {
        if (!input.preference.enabled) {
          return undefined;
        }
        const existing = yield* repository.readScheduledAtForOwnerDay({
          userId: input.userId,
          runDay: input.runDay,
        });
        if (Option.isSome(existing)) {
          return existing.value;
        }
        return computeScheduledAt({
          runDay: input.runDay,
          preference: input.preference,
          providerTimeZone: input.providerTimeZone,
        });
      });
    const writes = yield* TransactionPlanWrites;
    const random = yield* SecureRandom.SecureRandom;
    const newId = random.ulid;
    const newClaim = random.ulid;
    const newRunId = random.ulid.pipe(
      Effect.flatMap((id) => Schema.decodeEffect(TransactionRunIdSchema)(id).pipe(Effect.orDie)),
    );

    const finishedRun = (
      recorded: TransactionRunRecord,
      attempt: number,
    ): Effect.Effect<TransactionRunRecord, TransactionPlanServiceError> =>
      Effect.gen(function* () {
        if (recorded.finishedAt !== undefined) {
          return recorded;
        }
        if (attempt >= transactionRunWaitAttempts) {
          return yield* TransactionPlanRunInProgress.make({
            team: recorded.team,
            detail: "Another run holds this team's plan, so the repeated submit is still waiting.",
          });
        }
        yield* Effect.sleep(Duration.millis(transactionRunPollMillis));
        const refreshed = yield* repository.readRun({
          userId: recorded.userId,
          team: recorded.team,
          run: recorded.run,
        });
        if (Option.isNone(refreshed)) {
          return yield* Effect.die(new Error("A recorded run was not found while waiting"));
        }
        return yield* finishedRun(refreshed.value, attempt + 1);
      });

    const readView = Effect.fn("TransactionPlanService.readView")(function* (input: {
      readonly userId: UserId;
      readonly team: TeamId;
      readonly facts: TransactionPlanTeamFacts;
      readonly at: DateTime.Utc;
    }) {
      const stored = yield* repository.readPlanMoves({
        userId: input.userId,
        team: input.team,
      });
      return planViewOf({ stored, facts: input.facts, checkedAt: input.at, team: input.team });
    });

    const storedRead = Effect.fn("TransactionPlanService.storedRead")(function* (input: {
      readonly userId: UserId;
      readonly team: TeamId;
      readonly at: DateTime.Utc;
      readonly today?: StoredMoveDate;
    }) {
      const stored = yield* repository.readPlanMoves({
        userId: input.userId,
        team: input.team,
      });
      const team = yield* teamSummary(input.userId, input.team);
      const moves = EffectArray.map(stored, (move) =>
        moveReadView({ move, team, check: { status: "unavailable" } }),
      );
      return {
        team,
        ...(input.today === undefined ? {} : { today: input.today }),
        nextCheckAt: nextCheckAt(input.at),
        snapshot: storedSnapshot(stored),
        moves,
        days: planDays({ moves, today: input.today }),
        groups: yield* groupReadsFor({ moves: stored, check: undefined }),
      } satisfies TransactionPlanRead;
    });

    const rosterFixedEntries = Effect.fn("TransactionPlanService.rosterFixedEntries")(
      function* (input: {
        readonly facts: TransactionPlanTeamFacts;
        readonly rule: RosterRule;
        readonly open: ReadonlyArray<TransactionPlanMove>;
        readonly entries: ReadonlyArray<ProposedEntry>;
        readonly at: DateTime.Utc;
      }) {
        const baseline = evaluateTransactionPlan({
          facts: input.facts,
          moves: [...input.open, ...EffectArray.map(input.entries, (entry) => entry.candidate)],
          checkedAt: input.at,
        });
        const evaluated = evaluatedMoves(baseline);
        const plans: Array<{
          readonly funded: ProposedEntry;
          readonly fixes: ReadonlyArray<RosterFixDraft>;
        }> = [];
        const cures = new Map<TransactionMoveId, string>();
        for (const entry of input.entries) {
          const evaluation = evaluated.get(entry.candidate.id);
          if (evaluation === undefined || evaluation.validation.status === "current") {
            continue;
          }
          const search = searchRosterFixes({
            facts: input.facts,
            rule: input.rule,
            funded: entry.candidate,
            reasons: evaluation.validation.reasons,
          });
          if (search.detail !== undefined) {
            cures.set(entry.candidate.id, search.detail);
          }
          if (search.fixes.length === 0) {
            continue;
          }
          plans.push({ funded: entry, fixes: search.fixes });
        }
        if (plans.length === 0) {
          return { entries: input.entries, cures };
        }
        const ids = yield* Effect.forEach(
          EffectArray.flatMap(plans, (plan) => {
            const flatMapped1 = plan.fixes;
            return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
          }),
          () =>
            newId.pipe(
              Effect.flatMap((id) =>
                Schema.decodeEffect(TransactionMoveIdSchema)(id).pipe(Effect.orDie),
              ),
            ),
          { concurrency: 1 },
        );
        let cursor = 0;
        const generated = EffectArray.map(plans, (plan) => ({
          funded: plan.funded,
          entries: EffectArray.map(plan.fixes, (fix): ProposedEntry => {
            const id = requireId(ids, cursor);
            cursor += 1;
            return {
              candidate: fixCandidateOf({
                fix,
                id,
                group: rosterFixGroupOf(plan.funded.candidate.id),
                funded: plan.funded.candidate,
              }),
              index: plan.funded.index,
              label: plan.funded.label,
              settleKey: plan.funded.settleKey,
              funded: plan.funded.candidate.id,
            };
          }),
        }));
        const base = EffectArray.reduce(input.entries, Number.MAX_SAFE_INTEGER, (position, entry) =>
          Math.min(position, entry.candidate.position),
        );
        const ordered = optionalArrayValue(
          EffectArray.flatMap(input.entries, (entry) => {
            const fixes =
              EffectOption.getOrUndefined(
                EffectArray.findFirst(generated, (plan) => plan.funded === entry),
              )?.entries ?? [];
            return [...fixes, entry];
          }),
          (value) =>
            EffectArray.map(value, (entry, index) => ({
              ...entry,
              candidate: { ...entry.candidate, position: base + index },
            })),
        );
        const verified = evaluateTransactionPlan({
          facts: input.facts,
          moves: [...input.open, ...EffectArray.map(ordered, (entry) => entry.candidate)],
          checkedAt: input.at,
        });
        const current = new Set(
          EffectArray.flatMap(verified.moves, (entry) => {
            const flatMapped2 = entry.validation.status === "current" ? [entry.move] : [];
            return arrayValueIsArray(flatMapped2) ? flatMapped2 : [flatMapped2];
          }),
        );
        const kept = EffectArray.filter(
          ordered,
          (entry) => entry.funded === undefined || current.has(entry.funded),
        );
        return { entries: kept, cures };
      },
    );

    const propose = Effect.fn("TransactionPlanService.propose")(function* (
      userId: UserId,
      input: TransactionPlanProposeInput,
    ) {
      const at = yield* DateTime.now;
      const decision = input.decision ?? ownerDecision("transactions.propose");
      yield* repository.loadPlan({ userId, team: input.team, at });
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const open = EffectArray.filter(stored, isOpenMove);
      const facts = yield* factsPort.read({
        userId,
        team: input.team,
        at,
        players: [...new Set([...namedPlayers(open), ...draftPlayers(input.moves)])],
        needsBudget: needsBudget(open) || needsBudget(input.moves),
      });
      const roster = new Map(
        EffectArray.map(facts.roster, (player) => [player.key, player] as const),
      );
      const rule = rosterRuleOf(facts.constraints, facts.slots);
      const planMoves = planProjection({ facts, open, stored });
      const yielded1 = yield* Effect.forEach(
        [
          ...new Set(
            EffectArray.flatMap(input.moves, (draft) => {
              const flatMapped3 = draft.group === undefined ? [] : [draft.group];
              return arrayValueIsArray(flatMapped3) ? flatMapped3 : [flatMapped3];
            }),
          ),
        ],
        (label) => newId.pipe(Effect.map((id) => [label, id] as const)),
        { concurrency: 1 },
      );
      const groupIds = new Map(yielded1);
      const firstPosition =
        EffectArray.reduce(stored, -1, (position, move) => Math.max(position, move.position)) + 1;
      const ids = yield* Effect.forEach(
        input.moves,
        () =>
          newId.pipe(
            Effect.flatMap((id) =>
              Schema.decodeEffect(TransactionMoveIdSchema)(id).pipe(Effect.orDie),
            ),
          ),
        { concurrency: 1 },
      );
      const entries = EffectArray.map(input.moves, (draft, index): ProposedEntry => {
        const id = requireId(ids, index);
        return {
          candidate: draftCandidate({
            draft,
            id,
            position: firstPosition + index,
            group: draft.group === undefined ? undefined : groupIds.get(draft.group),
            effectiveDate: undefined,
            roster,
            facts,
          }),
          index,
          label: draft.group,
          settleKey: draft.group ?? id,
          funded: undefined,
        };
      });
      const cure = rosterCurePair({ facts, rule, open, entries, at });
      const prepared =
        cure === undefined
          ? entries
          : yield* newId.pipe(
              Effect.flatMap((id) =>
                Schema.decodeEffect(TransactionMoveIdSchema)(id).pipe(Effect.orDie),
              ),
              Effect.map((group) =>
                EffectArray.map(entries, (entry, index) =>
                  index === cure[0] || index === cure[1]
                    ? {
                        ...entry,
                        settleKey: group,
                        candidate: { ...entry.candidate, group },
                      }
                    : entry,
                ),
              ),
            );
      const fixed = yield* rosterFixedEntries({
        facts,
        rule,
        open: planMoves,
        entries: prepared,
        at,
      });
      const settled = settleProposals({
        team: input.team,
        projection: planMoves,
        accepted: open,
        proposals: proposedGroups(fixed.entries),
        facts,
        roster,
        placeClaims: (place) => exclusivePlace(rule, place),
        cures: fixed.cures,
        checkedAt: at,
      });

      if (settled.accepted.length > open.length) {
        const acceptedIds = new Set(EffectArray.map(settled.accepted, (move) => move.id));
        const evaluation = evaluateTransactionPlan({
          facts,
          moves: planProjection({ facts, open: settled.accepted, stored }),
          checkedAt: at,
        });
        const evaluated = evaluatedMoves(evaluation);
        const planClaims = claimPlan({
          moves: settled.accepted,
          after: evaluation,
          roster,
          placeClaims: (place) => exclusivePlace(rule, place),
        });
        const preference = yield* repository.readTimingPreference(userId);
        const scheduledByDay = new Map<string, DateTime.Utc | undefined>();
        const scheduledForAppend = (
          runDay: StoredMoveDate | undefined,
        ): Effect.Effect<DateTime.Utc | undefined, TransactionPlanPersistenceFailed> =>
          Effect.gen(function* () {
            if (!preference.enabled || runDay === undefined || runDay <= facts.today) {
              return undefined;
            }
            if (scheduledByDay.has(runDay)) {
              return scheduledByDay.get(runDay);
            }
            const resolved = yield* resolveScheduledAtForDay({
              userId,
              runDay,
              preference,
              providerTimeZone: facts.timing.timeZone,
            });
            scheduledByDay.set(runDay, resolved);
            return resolved;
          });
        const acceptedEntries = EffectArray.filter(
          fixed.entries,
          (entry) =>
            acceptedIds.has(entry.candidate.id) &&
            (entry.funded === undefined || acceptedIds.has(entry.funded)),
        );
        const appends = yield* Effect.forEach(
          acceptedEntries,
          (entry) =>
            Effect.gen(function* () {
              const appended = appendOf(
                entry.candidate,
                entryOf(evaluated, entry.candidate.id),
                planClaims.claims.get(entry.candidate.id) ?? [],
                input.proposedBy,
                decision,
                at,
              );
              const scheduledAt = yield* scheduledForAppend(appended.content.runDay);
              return scheduledAt === undefined
                ? appended
                : { ...appended, content: { ...appended.content, scheduledAt } };
            }),
          { concurrency: 1 },
        );
        const [first, ...rest] = appends;
        if (first === undefined) {
          return yield* Effect.die(new Error("Accepted proposals produced no moves to append"));
        }
        yield* repository.appendMoves({
          userId,
          team: input.team,
          at,
          moves: [first, ...rest],
        });
      }

      return {
        plan: yield* readView({ userId, team: input.team, facts, at }),
        refused: settled.refused,
      };
    });

    const resolveDraft = Effect.fn("TransactionPlanService.resolveDraft")(function* (input: {
      readonly userId: UserId;
      readonly team: TeamId;
      readonly providerTeamKey: string;
      readonly teamName: string;
      readonly leagueKey: string;
      readonly draft: TransactionPlanRefMoveDraft;
    }) {
      const open = (
        refs: ReadonlyArray<string>,
      ): Effect.Effect<ReadonlyArray<string | undefined>> =>
        Effect.gen(function* () {
          const decoded = yield* Effect.forEach(
            refs,
            (ref) => Schema.decodeEffect(PlayerRef)(ref).pipe(Effect.orDie),
            { concurrency: 1 },
          );
          return yield* tokens.openPlayerRefs({
            userId: input.userId,
            leagueKey: input.leagueKey,
            refs: decoded,
          });
        });
      const addRefs = yield* open(input.draft.adds ?? []);
      const fallbackRefs = yield* open(input.draft.fallbacks ?? []);
      const dropRefs = yield* open(input.draft.drops ?? []);
      const slotPlayer =
        input.draft.slotMove === undefined ? [] : yield* open([input.draft.slotMove.player]);
      const intentPlayer =
        input.draft.player === undefined ? [] : yield* open([input.draft.player]);
      const invalid =
        addRefs.includes(undefined) ||
        fallbackRefs.includes(undefined) ||
        dropRefs.includes(undefined) ||
        slotPlayer.includes(undefined) ||
        intentPlayer.includes(undefined);
      if (invalid) {
        return {
          status: "refused",
          code: "reference_invalid",
          detail: "A player reference is not valid for this account and league.",
        } as const;
      }
      const counterparty = input.draft.counterparty;
      const counterpartyKey =
        counterparty === undefined
          ? undefined
          : yield* Effect.result(
              tokens.openCounterpartyRef({
                userId: input.userId,
                leagueKey: input.leagueKey,
                ref: counterparty,
              }),
            ).pipe(
              Effect.map((result) => (result._tag === "Success" ? result.success : undefined)),
            );
      if (counterparty !== undefined && counterpartyKey === undefined) {
        return {
          status: "refused",
          code: "reference_invalid",
          detail: "The other team's reference is not valid for this account and league.",
        } as const;
      }
      const party = (ref: string): { readonly key: string; readonly name: string } | undefined => {
        if (ref === input.team) {
          return { key: input.providerTeamKey, name: input.teamName };
        }
        return counterparty !== undefined && ref === counterparty && counterpartyKey !== undefined
          ? { key: counterpartyKey, name: "the other team" }
          : undefined;
      };
      const picks = [];
      for (const pick of input.draft.picks ?? []) {
        const source = party(pick.from);
        const destination = party(pick.to);
        if (source === undefined || destination === undefined) {
          return {
            status: "refused",
            code: "trade_pick_team_not_party",
            detail: "A draft pick names a team that is not part of this trade.",
          } as const;
        }
        picks.push({
          round: pick.round,
          sourceTeamKey: source.key,
          destinationTeamKey: destination.key,
          sourceName: source.name,
          destinationName: destination.name,
        });
      }
      return {
        status: "resolved",
        draft: {
          ...(input.draft.move === undefined ? {} : { move: input.draft.move }),
          ...(input.draft.group === undefined ? {} : { group: input.draft.group }),
          kind: input.draft.kind,
          adds: EffectArray.filter(addRefs, (ref): ref is string => ref !== undefined),
          fallbacks: EffectArray.filter(fallbackRefs, (ref): ref is string => ref !== undefined),
          drops: EffectArray.filter(dropRefs, (ref): ref is string => ref !== undefined),
          picks,
          ...(input.draft.slotMove === undefined || slotPlayer[0] === undefined
            ? {}
            : { slotMove: { player: slotPlayer[0], toSlot: input.draft.slotMove.toSlot } }),
          ...(input.draft.to === undefined ? {} : { to: input.draft.to }),
          ...(intentPlayer[0] === undefined ? {} : { player: intentPlayer[0] }),
          ...(counterpartyKey === undefined ? {} : { counterparty: counterpartyKey }),
          ...(input.draft.bid === undefined ? {} : { bid: input.draft.bid }),
          reason: input.draft.reason,
          ...(input.draft.runDay === undefined ? {} : { runDay: input.draft.runDay }),
        },
      } as const;
    });

    const proposeRefs = Effect.fn("TransactionPlanService.proposeRefs")(function* (
      userId: UserId,
      input: TransactionPlanRefProposeInput,
    ) {
      const team = yield* repository.readTeamProviderKeys({ userId, team: input.team });
      if (Option.isNone(team)) {
        return yield* TransactionPlanTeamNotFound.make({ team: input.team });
      }
      const resolved = yield* Effect.forEach(
        input.moves,
        (draft, index) =>
          resolveDraft({
            userId,
            team: input.team,
            providerTeamKey: team.value.providerTeamKey,
            teamName: team.value.name,
            leagueKey: team.value.providerLeagueKey,
            draft,
          }).pipe(Effect.map((result) => ({ index, result }))),
        { concurrency: 1 },
      );
      const refused: Array<TransactionPlanRefusal> = EffectArray.flatMap(resolved, (entry) => {
        const flatMapped4 =
          entry.result.status === "refused"
            ? [
                {
                  code: entry.result.code,
                  team: input.team,
                  detail: entry.result.detail,
                  moves: [entry.index],
                },
              ]
            : [];
        return arrayValueIsArray(flatMapped4) ? flatMapped4 : [flatMapped4];
      });
      if (refused.length > 0) {
        const at = yield* DateTime.now;
        const stored = yield* repository.readPlanMoves({ userId, team: input.team });
        const facts = yield* factsPort.read({
          userId,
          team: input.team,
          at,
          players: [],
          needsBudget: needsBudget(EffectArray.filter(stored, isOpenMove)),
        });
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused,
          confirmationCleared: false,
        };
      }
      const resolvedMoves = EffectArray.flatMap(resolved, (entry) => {
        const flatMapped5 =
          entry.result.status === "resolved"
            ? [{ index: entry.index, draft: entry.result.draft }]
            : [];
        return arrayValueIsArray(flatMapped5) ? flatMapped5 : [flatMapped5];
      });
      const amendments: Array<{
        readonly index: number;
        readonly move: TransactionMoveId;
        readonly draft: TransactionPlanMoveDraft;
      }> = [];
      const appends: Array<{ readonly index: number; readonly draft: TransactionPlanMoveDraft }> =
        [];
      for (const entry of resolvedMoves) {
        const move = entry.draft.move;
        if (move === undefined) {
          appends.push(entry);
        } else {
          amendments.push({ index: entry.index, move, draft: entry.draft });
        }
      }
      let plan: TransactionPlanView | undefined;
      let confirmationCleared = false;
      for (const amendment of amendments) {
        const result = yield* edit(userId, {
          team: input.team,
          move: amendment.move,
          change: amendment.draft,
          ...(input.decision === undefined ? {} : { decision: input.decision }),
        });
        confirmationCleared = confirmationCleared || result.confirmationCleared;
        for (const refusal of result.refused) {
          refused.push({
            ...refusal,
            moves: EffectArray.map(refusal.moves, () => amendment.index),
          });
        }
        plan = result.plan;
      }
      if (appends.length > 0) {
        const result = yield* propose(userId, {
          team: input.team,
          proposedBy: input.proposedBy,
          ...(input.decision === undefined ? {} : { decision: input.decision }),
          moves: EffectArray.map(appends, (entry) => entry.draft),
        });
        for (const refusal of result.refused) {
          refused.push({
            ...refusal,
            moves: EffectArray.map(
              refusal.moves,
              (position) => appends[position]?.index ?? position,
            ),
          });
        }
        plan = result.plan;
      }
      if (plan !== undefined) {
        return { plan, refused, confirmationCleared };
      }
      const at = yield* DateTime.now;
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const facts = yield* factsPort.read({
        userId,
        team: input.team,
        at,
        players: [],
        needsBudget: needsBudget(EffectArray.filter(stored, isOpenMove)),
      });
      return {
        plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
        refused,
        confirmationCleared: false,
      };
    });

    const evaluateRefs = Effect.fn("TransactionPlanService.evaluateRefs")(function* (
      userId: UserId,
      input: TransactionPlanEvaluateRefsInput,
    ) {
      const team = yield* repository.readTeamProviderKeys({ userId, team: input.team });
      if (Option.isNone(team)) {
        return yield* TransactionPlanTeamNotFound.make({ team: input.team });
      }
      const at = yield* DateTime.now;
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const open = EffectArray.filter(stored, isOpenMove);
      const resolved = yield* Effect.forEach(
        input.moves,
        (draft, index) =>
          resolveDraft({
            userId,
            team: input.team,
            providerTeamKey: team.value.providerTeamKey,
            teamName: team.value.name,
            leagueKey: team.value.providerLeagueKey,
            draft,
          }).pipe(Effect.map((result) => ({ index, result }))),
        { concurrency: 1 },
      );
      const resolveRefused: Array<TransactionPlanRefusal> = EffectArray.flatMap(
        resolved,
        (entry) => {
          const items =
            entry.result.status === "refused"
              ? [
                  {
                    code: entry.result.code,
                    team: input.team,
                    detail: entry.result.detail,
                    moves: [entry.index],
                  },
                ]
              : [];
          return arrayValueIsArray(items) ? items : [items];
        },
      );
      const drafts = EffectArray.flatMap(resolved, (entry) =>
        entry.result.status === "resolved"
          ? [
              {
                ...entry.result.draft,
                ...(entry.result.draft.runDay === undefined && input.runDay !== undefined
                  ? { runDay: input.runDay }
                  : {}),
              },
            ]
          : [],
      );
      const facts = yield* factsPort.read({
        userId,
        team: input.team,
        at,
        players: [...new Set([...namedPlayers(open), ...draftPlayers(drafts)])],
        needsBudget: needsBudget(open) || needsBudget(drafts),
      });
      const roster = new Map(
        EffectArray.map(facts.roster, (player) => [player.key, player] as const),
      );
      const rule = rosterRuleOf(facts.constraints, facts.slots);
      const timing = {
        ...(facts.timing.rule === undefined ? {} : { rule: facts.timing.rule }),
        today: facts.today,
        ...(facts.timing.currentPeriod === undefined
          ? {}
          : { currentPeriod: facts.timing.currentPeriod }),
        ...(facts.timing.periodStart === undefined
          ? {}
          : { periodStart: facts.timing.periodStart }),
      };
      if (resolveRefused.length > 0 || drafts.length === 0) {
        const occupancy = rosterOccupancy({ rule, players: facts.roster });
        return {
          team: input.team,
          timing,
          moves: [],
          refused: resolveRefused,
          legality: {
            places: occupancy.places,
            reserve: EffectArray.map(occupancy.reserve, ({ name, occupied, capacity, free }) => ({
              name,
              occupied,
              capacity,
              free,
            })),
            illegal: EffectArray.map(occupancy.illegal, ({ name, slot, fact, cure }) => ({
              name,
              slot,
              fact,
              cure,
            })),
          },
        } satisfies TransactionPlanEvaluateResult;
      }
      const planMoves = planProjection({ facts, open, stored });
      const groupLabels = [
        ...new Set(
          EffectArray.flatMap(drafts, (draft) => (draft.group === undefined ? [] : [draft.group])),
        ),
      ];
      const groupPairs = yield* Effect.forEach(
        groupLabels,
        (label) => newId.pipe(Effect.map((id) => [label, id] as const)),
        { concurrency: 1 },
      );
      const groupIds = new Map(groupPairs);
      const firstPosition =
        EffectArray.reduce(stored, -1, (position, move) => Math.max(position, move.position)) + 1;
      const ids = yield* Effect.forEach(
        drafts,
        () =>
          newId.pipe(
            Effect.flatMap((id) =>
              Schema.decodeEffect(TransactionMoveIdSchema)(id).pipe(Effect.orDie),
            ),
          ),
        { concurrency: 1 },
      );
      const entries = EffectArray.map(drafts, (draft, index): ProposedEntry => {
        const id = requireId(ids, index);
        return {
          candidate: draftCandidate({
            draft,
            id,
            position: firstPosition + index,
            group: draft.group === undefined ? undefined : groupIds.get(draft.group),
            effectiveDate: undefined,
            roster,
            facts,
          }),
          index,
          label: draft.group,
          settleKey: draft.group ?? id,
          funded: undefined,
        };
      });
      const cure = rosterCurePair({ facts, rule, open, entries, at });
      const prepared =
        cure === undefined
          ? entries
          : yield* newId.pipe(
              Effect.flatMap((id) =>
                Schema.decodeEffect(TransactionMoveIdSchema)(id).pipe(Effect.orDie),
              ),
              Effect.map((group) =>
                EffectArray.map(entries, (entry, index) =>
                  index === cure[0] || index === cure[1]
                    ? {
                        ...entry,
                        settleKey: group,
                        candidate: { ...entry.candidate, group },
                      }
                    : entry,
                ),
              ),
            );
      const fixed = yield* rosterFixedEntries({
        facts,
        rule,
        open: planMoves,
        entries: prepared,
        at,
      });
      const settled = settleProposals({
        team: input.team,
        projection: planMoves,
        accepted: open,
        proposals: proposedGroups(fixed.entries),
        facts,
        roster,
        placeClaims: (place) => exclusivePlace(rule, place),
        cures: fixed.cures,
        checkedAt: at,
      });
      const allMoves = [...open, ...EffectArray.map(fixed.entries, (entry) => entry.candidate)];
      const evaluation = evaluateTransactionPlan({
        facts,
        moves: planProjection({ facts, open: allMoves, stored }),
        checkedAt: at,
      });
      const evaluated = evaluatedMoves(evaluation);
      const acceptedEvaluation =
        settled.accepted.length > open.length
          ? evaluateTransactionPlan({
              facts,
              moves: planProjection({ facts, open: settled.accepted, stored }),
              checkedAt: at,
            })
          : undefined;
      const finalStepId = acceptedEvaluation?.order.steps.at(-1)?.move;
      const finalRoster =
        finalStepId === undefined
          ? facts.roster
          : (acceptedEvaluation?.moves.find((m) => m.move === finalStepId)?.projectedRoster ??
            facts.roster);
      const occupancy = rosterOccupancy({ rule, players: finalRoster });

      const evaluatedDrafts: ReadonlyArray<TransactionPlanEvaluatedMove> = EffectArray.map(
        fixed.entries,
        (entry) => {
          const item = entryOf(evaluated, entry.candidate.id);
          return {
            kind: entry.candidate.kind,
            ...(entry.label === undefined ? {} : { group: entry.label }),
            runDay: item.runDay,
            ...(item.effectiveDate === undefined ? {} : { effectiveDate: item.effectiveDate }),
            ...(item.scoringWeek === undefined ? {} : { scoringWeek: item.scoringWeek }),
            ...(item.sendsAt === undefined ? {} : { sendsAt: item.sendsAt }),
            adds: entry.candidate.adds,
            drops: entry.candidate.drops,
            ...(entry.candidate.slotMove === undefined
              ? {}
              : { slotMove: entry.candidate.slotMove }),
            ...(item.placement === undefined ? {} : { placement: item.placement }),
            validation: item.validation,
          };
        },
      );

      return {
        team: input.team,
        timing,
        moves: evaluatedDrafts,
        refused: settled.refused,
        legality: {
          places: occupancy.places,
          reserve: EffectArray.map(occupancy.reserve, ({ name, occupied, capacity, free }) => ({
            name,
            occupied,
            capacity,
            free,
          })),
          illegal: EffectArray.map(occupancy.illegal, ({ name, slot, fact, cure }) => ({
            name,
            slot,
            fact,
            cure,
          })),
        },
      } satisfies TransactionPlanEvaluateResult;
    });

    const save = Effect.fn("TransactionPlanService.save")(function* (
      userId: UserId,
      input: TransactionPlanSaveInput,
    ) {
      const at = yield* DateTime.now;
      const decision = input.decision ?? ownerDecision("transactions.save");
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const move = EffectOption.getOrUndefined(
        EffectArray.findFirst(stored, (entry) => entry.id === input.move),
      );
      if (move === undefined) {
        return yield* TransactionPlanMoveNotFound.make({ team: input.team, move: input.move });
      }
      const open = EffectArray.filter(stored, isOpenMove);
      const facts = yield* factsPort.read({
        userId,
        team: input.team,
        at,
        players: namedPlayers(open),
        needsBudget: needsBudget(open),
      });
      const roster = new Map(
        EffectArray.map(facts.roster, (player) => [player.key, player] as const),
      );
      const refused = moveChangeRefusal({ team: input.team, move });
      if (refused !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [refused],
          confirmationCleared: false,
        };
      }
      if (!Schema.is(StoredMoveDate)(input.runDay)) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [
            {
              code: "run_day_invalid",
              team: input.team,
              detail: `A saved move runs on a date like ${facts.today}.`,
              moves: [0],
            },
          ],
          confirmationCleared: false,
        };
      }
      if (input.runDay < facts.today) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [
            {
              code: "run_day_past",
              team: input.team,
              detail: `A saved move runs on ${facts.today} or a later day, so ${input.runDay} has already passed.`,
              moves: [0],
            },
          ],
          confirmationCleared: false,
        };
      }

      const dayChanged = input.runDay !== move.runDay;
      const before = evaluateTransactionPlan({
        facts,
        moves: planProjection({ facts, open, stored }),
        checkedAt: at,
      });
      const peers = dayChanged ? [...groupPeers(open, move), ...fixPeers(open, move)] : [];
      const confirmationCleared =
        dayChanged &&
        (move.confirmedAt !== undefined ||
          EffectArray.some(peers, (peer) => peer.confirmedAt !== undefined));
      const changed = EffectArray.map(open, (entry) =>
        entry.id === move.id || EffectArray.some(peers, (peer) => peer.id === entry.id)
          ? movedToDay(entry, input.runDay, facts.today)
          : entry,
      );
      const after = evaluateTransactionPlan({
        facts,
        moves: planProjection({ facts, open: changed, stored }),
        checkedAt: at,
      });
      const revalidation = revalidationRefusal({
        team: input.team,
        target: move,
        moves: open,
        before,
        after,
        requireTarget: true,
        indexes: [0],
      });
      if (revalidation !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [revalidation],
          confirmationCleared: false,
        };
      }
      const planClaims = claimPlan({
        moves: changed,
        after,
        roster,
        placeClaims: (place) => exclusivePlace(rosterRuleOf(facts.constraints, facts.slots), place),
      });
      const collision = planClaims.refused[0];
      if (collision !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [claimRefusalOf(input.team, collision, [0])],
          confirmationCleared: false,
        };
      }

      const entry = entryOf(evaluatedMoves(after), move.id);
      const preference = yield* repository.readTimingPreference(userId);
      const scheduledAt =
        input.runDay > facts.today && preference.enabled
          ? yield* resolveScheduledAtForDay({
              userId,
              runDay: input.runDay,
              preference,
              providerTimeZone: facts.timing.timeZone,
            })
          : undefined;
      const content = {
        ...contentOfMove(move, entry, input.runDay, facts.today, decision, at),
        scheduledAt,
      };
      yield* repository.editMove({
        userId,
        team: input.team,
        move: move.id,
        at,
        edit: {
          content: dayChanged ? content : { ...content, ...preservedDecisionOf(move) },
          claims: planClaims.claims.get(move.id) ?? [],
        },
        groupDays: EffectArray.map(peers, (peer) => ({
          move: peer.id,
          runDay: input.runDay,
          scheduledAt,
          effectiveDate: entryOf(evaluatedMoves(after), peer.id).effectiveDate,
          decision: decisionFor(input.runDay, facts.today),
          decidedBy: decision.decidedBy,
          surface: decision.surface,
        })),
      });
      if (!dayChanged && move.decision === "confirmed") {
        yield* dispatchIfSoon({
          team: input.team,
          runDay: input.runDay,
          scheduledAt,
          at,
        });
      }

      return {
        plan: yield* readView({ userId, team: input.team, facts, at }),
        refused: [],
        confirmationCleared,
      };
    });

    const edit = Effect.fn("TransactionPlanService.edit")(function* (
      userId: UserId,
      input: TransactionPlanEditInput,
    ) {
      const at = yield* DateTime.now;
      const decision = input.decision ?? ownerDecision("transactions.edit");
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const move = EffectOption.getOrUndefined(
        EffectArray.findFirst(stored, (entry) => entry.id === input.move),
      );
      if (move === undefined) {
        return yield* TransactionPlanMoveNotFound.make({ team: input.team, move: input.move });
      }
      const open = EffectArray.filter(stored, isOpenMove);
      const facts = yield* factsPort.read({
        userId,
        team: input.team,
        at,
        players: namedPlayers(open),
        needsBudget: needsBudget(open) || needsBudget([input.change]),
      });
      const roster = new Map(
        EffectArray.map(facts.roster, (player) => [player.key, player] as const),
      );
      const refused = moveChangeRefusal({ team: input.team, move });
      if (refused !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [refused],
          confirmationCleared: false,
        };
      }
      if (input.change.group !== undefined && input.change.group !== move.group) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [
            {
              code: "intent_invalid",
              team: input.team,
              detail:
                "Cannot change a move's group by amending it. Discard the moves and propose them together with the same group.",
              moves: [0],
            },
          ],
          confirmationCleared: false,
        };
      }
      const runDay = input.change.runDay ?? move.runDay;
      if (runDay !== undefined && !Schema.is(StoredMoveDate)(runDay)) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [
            {
              code: "run_day_invalid",
              team: input.team,
              detail: `A saved move runs on a date like ${facts.today}.`,
              moves: [0],
            },
          ],
          confirmationCleared: false,
        };
      }
      if (runDay !== undefined && runDay < facts.today) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [
            {
              code: "run_day_past",
              team: input.team,
              detail: `A saved move runs on ${facts.today} or a later day, so ${runDay} has already passed.`,
              moves: [0],
            },
          ],
          confirmationCleared: false,
        };
      }
      const change = {
        ...input.change,
        ...(runDay === undefined ? {} : { runDay }),
      };

      const candidate = draftCandidate({
        draft: change,
        id: move.id,
        position: move.position,
        group: move.group,
        effectiveDate: runDay === move.runDay ? move.effectiveDate : undefined,
        roster,
        facts,
      });
      const unchanged = sameMoveShape(move, candidate);
      const rule = rosterRuleOf(facts.constraints, facts.slots);
      const before = evaluateTransactionPlan({
        facts,
        moves: planProjection({ facts, open, stored }),
        checkedAt: at,
      });
      const peers = runDay === move.runDay ? [] : groupPeers(open, move);
      const confirmationCleared =
        !unchanged &&
        (move.confirmedAt !== undefined ||
          EffectArray.some(peers, (peer) => peer.confirmedAt !== undefined));
      const replacedFixes = fixPeers(open, move);
      const surviving = EffectArray.filter(
        open,
        (entry) =>
          entry.id !== move.id &&
          !EffectArray.some(peers, (peer) => peer.id === entry.id) &&
          !EffectArray.some(replacedFixes, (fix) => fix.id === entry.id),
      );
      const withPeers = [
        ...surviving,
        ...EffectArray.map(peers, (peer) => movedToDay(peer, runDay, facts.today)),
      ];
      const fixed = yield* rosterFixedEntries({
        facts,
        rule,
        open: withPeers,
        entries: [
          {
            candidate,
            index: 0,
            label: undefined,
            settleKey: candidate.id,
            funded: undefined,
          },
        ],
        at,
      });
      const changed = [...EffectArray.map(fixed.entries, (entry) => entry.candidate), ...withPeers];
      const after = evaluateTransactionPlan({
        facts,
        moves: planProjection({ facts, open: changed, stored }),
        checkedAt: at,
      });
      const revalidation = revalidationRefusal({
        team: input.team,
        target: candidate,
        moves: withPeers,
        before,
        after,
        requireTarget: true,
        indexes: [0],
      });
      if (revalidation !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [withCure(revalidation, fixed.cures.get(candidate.id))],
          confirmationCleared: false,
        };
      }
      const planClaims = claimPlan({
        moves: changed,
        after,
        roster,
        placeClaims: (place) => exclusivePlace(rosterRuleOf(facts.constraints, facts.slots), place),
      });
      const collision = planClaims.refused[0];
      if (collision !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [claimRefusalOf(input.team, collision, [0])],
          confirmationCleared: false,
        };
      }
      if (unchanged) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [],
          confirmationCleared,
        };
      }

      const evaluatedAfter = evaluatedMoves(after);
      const entry = entryOf(evaluatedAfter, move.id);
      yield* repository.editMove({
        userId,
        team: input.team,
        move: move.id,
        at,
        edit: {
          content: contentOfCandidate(candidate, entry, facts.today, decision, at),
          claims: planClaims.claims.get(move.id) ?? [],
        },
        groupDays: EffectArray.map(peers, (peer) => ({
          move: peer.id,
          runDay,
          effectiveDate: entryOf(evaluatedAfter, peer.id).effectiveDate,
          decision: decisionFor(runDay, facts.today),
          decidedBy: decision.decidedBy,
          surface: decision.surface,
        })),
      });
      if (replacedFixes.length > 0) {
        yield* repository.discardMoves({
          userId,
          team: input.team,
          moves: nonEmpty(
            EffectArray.map(replacedFixes, (fix) => fix.id),
            "A replaced roster fix was lost",
          ),
          decision,
          at,
        });
      }
      const generated = EffectArray.filter(
        fixed.entries,
        (generated) => generated.funded !== undefined,
      );
      if (generated.length > 0) {
        const appends = EffectArray.map(generated, (generated) =>
          appendOf(
            generated.candidate,
            entryOf(evaluatedAfter, generated.candidate.id),
            planClaims.claims.get(generated.candidate.id) ?? [],
            move.proposedBy,
            decision,
            at,
          ),
        );
        const [first, ...rest] = appends;
        if (first === undefined) {
          return yield* Effect.die(new Error("Generated roster fixes produced no moves to append"));
        }
        yield* repository.appendMoves({
          userId,
          team: input.team,
          at,
          moves: [first, ...rest],
        });
      }

      return {
        plan: yield* readView({ userId, team: input.team, facts, at }),
        refused: [],
        confirmationCleared,
      };
    });

    const discard = Effect.fn("TransactionPlanService.discard")(function* (
      userId: UserId,
      input: TransactionPlanDiscardInput,
    ) {
      const at = yield* DateTime.now;
      const decision = input.decision ?? ownerDecision("transactions.discard");
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const facts = yield* factsPort.read({
        userId,
        team: input.team,
        at,
        players: [],
        needsBudget: needsBudget(EffectArray.filter(stored, isOpenMove)),
      });
      const move = EffectOption.getOrUndefined(
        EffectArray.findFirst(stored, (entry) => entry.id === input.move),
      );
      if (move === undefined) {
        return yield* TransactionPlanMoveNotFound.make({ team: input.team, move: input.move });
      }
      const refused = moveChangeRefusal({ team: input.team, move });
      if (refused !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [refused],
        };
      }

      const fixes = fixPeers(EffectArray.filter(stored, isOpenMove), move);
      yield* repository.discardMoves({
        userId,
        team: input.team,
        moves: nonEmpty(
          [move.id, ...EffectArray.map(fixes, (fix) => fix.id)],
          "A discarded move named no move to discard",
        ),
        decision,
        at,
      });

      return { plan: yield* readView({ userId, team: input.team, facts, at }), refused: [] };
    });

    const discardGroup = Effect.fn("TransactionPlanService.discardGroup")(function* (
      userId: UserId,
      input: TransactionPlanDiscardGroupInput,
    ) {
      const at = yield* DateTime.now;
      const decision = input.decision ?? ownerDecision("transactions.discard_group");
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const facts = yield* factsPort.read({
        userId,
        team: input.team,
        at,
        players: [],
        needsBudget: needsBudget(EffectArray.filter(stored, isOpenMove)),
      });
      const move = EffectOption.getOrUndefined(
        EffectArray.findFirst(stored, (entry) => entry.id === input.move),
      );
      if (move === undefined) {
        return yield* TransactionPlanMoveNotFound.make({ team: input.team, move: input.move });
      }
      const refused = moveChangeRefusal({ team: input.team, move });
      if (refused !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [refused],
        };
      }

      const targets = EffectArray.filter(
        confirmationTargets(EffectArray.filter(stored, isOpenMove), [move]),
        (entry) => entry.decision !== "discarded",
      );
      const blocked = EffectArray.flatMap(targets, (target) => {
        const refusal = moveChangeRefusal({ team: input.team, move: target });
        return refusal === undefined ? [] : [refusal];
      });
      if (blocked.length > 0) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: blocked,
        };
      }

      yield* repository.discardMoves({
        userId,
        team: input.team,
        moves: nonEmpty(
          EffectArray.map(targets, (target) => target.id),
          "A discarded group named no move to discard",
        ),
        decision,
        at,
      });

      return { plan: yield* readView({ userId, team: input.team, facts, at }), refused: [] };
    });

    const fix = Effect.fn("TransactionPlanService.fix")(function* (
      userId: UserId,
      input: TransactionPlanFixInput,
    ) {
      const at = yield* DateTime.now;
      const decision = input.decision ?? ownerDecision("transactions.fix");
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const open = EffectArray.filter(stored, isOpenMove);
      const facts = yield* factsPort.read({
        userId,
        team: input.team,
        at,
        players: namedPlayers(open),
        needsBudget: needsBudget(open),
      });
      const move = EffectOption.getOrUndefined(
        EffectArray.findFirst(stored, (entry) => entry.id === input.move),
      );
      if (move === undefined) {
        return yield* TransactionPlanMoveNotFound.make({ team: input.team, move: input.move });
      }
      const changeRefusal = moveChangeRefusal({ team: input.team, move });
      if (changeRefusal !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [changeRefusal],
        };
      }

      const refusal = (code: string, detail: string): TransactionPlanResult => ({
        plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
        refused: [{ code, team: input.team, detail, moves: [0] }],
      });
      const existing = EffectArray.filter(
        fixPeers(open, move),
        (entry) => entry.decision !== "discarded",
      );
      if (existing.length > 0) {
        return refusal(
          "roster_fixes_present",
          "This move already carries a Roster fixes group. Discard it before adding another.",
        );
      }
      const rule = rosterRuleOf(facts.constraints, facts.slots);
      const roster = new Map(
        EffectArray.map(facts.roster, (player) => [player.key, player] as const),
      );
      const projection = planProjection({ facts, open, stored });
      const evaluation = evaluateTransactionPlan({ facts, moves: projection, checkedAt: at });
      const entry = entryOf(evaluatedMoves(evaluation), move.id);
      if (entry.validation.status === "current") {
        return refusal("move_not_blocked", "This move already fits, so it needs no roster fixes.");
      }
      const search = searchRosterFixes({
        facts,
        rule,
        funded: move,
        reasons: entry.validation.reasons,
      });
      if (search.fixes.length === 0) {
        return refusal(
          "no_roster_fix",
          search.detail ?? "No roster change can make room for this move.",
        );
      }

      const ids = yield* Effect.forEach(
        search.fixes,
        () =>
          newId.pipe(
            Effect.flatMap((id) =>
              Schema.decodeEffect(TransactionMoveIdSchema)(id).pipe(Effect.orDie),
            ),
          ),
        { concurrency: 1 },
      );
      const candidates = EffectArray.map(search.fixes, (fix, index) =>
        fixCandidateOf({
          fix,
          id: requireId(ids, index),
          group: rosterFixGroupOf(move.id),
          funded: move,
        }),
      );
      const after = evaluateTransactionPlan({
        facts,
        moves: [...projection, ...candidates],
        checkedAt: at,
      });
      const evaluatedAfter = evaluatedMoves(after);
      if (entryOf(evaluatedAfter, move.id).validation.status !== "current") {
        const reason = entryOf(evaluatedAfter, move.id).validation.reasons[0]?.detail;
        return refusal(
          "no_roster_fix",
          reason ?? "These roster fixes do not make room for this move.",
        );
      }
      const planClaims = claimPlan({
        moves: [...open, ...candidates],
        after,
        roster,
        placeClaims: (place) => exclusivePlace(rule, place),
      });
      const collision = planClaims.refused[0];
      if (collision !== undefined) {
        return {
          plan: planViewOf({ stored, facts, checkedAt: at, team: input.team }),
          refused: [claimRefusalOf(input.team, collision, [0])],
        };
      }

      yield* repository.appendMoves({
        userId,
        team: input.team,
        at,
        moves: nonEmpty(
          EffectArray.map(candidates, (candidate) =>
            appendOf(
              candidate,
              entryOf(evaluatedAfter, candidate.id),
              planClaims.claims.get(candidate.id) ?? [],
              move.proposedBy,
              decision,
              at,
            ),
          ),
          "A roster fix produced no move to append",
        ),
      });

      return { plan: yield* readView({ userId, team: input.team, facts, at }), refused: [] };
    });

    const runMoves = Effect.fn("TransactionPlanService.runMoves")(function* (input: {
      readonly userId: UserId;
      readonly team: TeamId;
      readonly at: DateTime.Utc;
      readonly facts: TransactionPlanTeamFacts;
      readonly open: ReadonlyArray<TransactionMoveRowRecord>;
      readonly mode: RunMode;
      readonly only?: ReadonlySet<TransactionMoveId>;
      readonly decision: TransactionDecision;
      readonly runClaim: string;
      readonly runId: TransactionRunId;
    }) {
      const submitted: Array<TransactionMoveRowRecord> = [
        ...(yield* repository.readSubmittedMoves({
          userId: input.userId,
          teams: [input.team],
          dates: effectiveDatesOf(input.open, input.facts),
        })),
      ];
      const project = (
        facts: TransactionPlanTeamFacts,
        moves: ReadonlyArray<TransactionMoveRowRecord>,
      ): ReadonlyArray<TransactionPlanMove> => [
        ...moves,
        ...projectionLegs({ facts, submitted, dates: effectiveDatesOf(moves, facts) }),
      ];
      const evaluation = evaluateTransactionPlan({
        facts: input.facts,
        moves: project(input.facts, input.open),
        checkedAt: input.at,
      });
      const entries = evaluatedMoves(evaluation);
      const selection = selectRunGroups({
        team: input.team,
        mode: input.mode,
        facts: input.facts,
        open: input.open,
        entries,
        ...(input.only === undefined ? {} : { only: input.only }),
      });
      const counts = emptyRunCounts();
      counts.moves = selection.selected.length;
      const outcomes = new Map<TransactionMoveId, TransactionMoveResult>();
      const deferred = new Set<TransactionMoveId>();
      const openById = new Map(
        EffectArray.map([...input.open, ...submitted], (move) => [move.id, move] as const),
      );
      const selectedIds = new Set(EffectArray.map(selection.selected, (move) => move.id));
      const settled = new Set<TransactionMoveId>();

      const settle = Effect.fn("TransactionPlanService.settle")(function* (
        settlements: ReadonlyArray<TransactionMoveSettlement>,
      ) {
        if (!EffectArray.isReadonlyArrayNonEmpty(settlements)) {
          return;
        }
        const movesById = new Map(
          EffectArray.map([...input.open, ...submitted], (move) => [move.id, move] as const),
        );
        for (const settlement of settlements) {
          const move = movesById.get(settlement.move);
          if (move === undefined) {
            return yield* Effect.die(
              new Error("A settlement named a move that is not part of the run"),
            );
          }
          yield* verifySettlement({ move, settlement });
        }
        const settledByClaim = yield* repository.settleMoves({
          userId: input.userId,
          team: input.team,
          runClaim: input.runClaim,
          at: input.at,
          settlements,
        });
        if (!settledByClaim) {
          return yield* TransactionPlanRunInProgress.make({
            team: input.team,
            detail: "Another run took this team's plan before the result could be stored.",
          });
        }
        for (const settlement of settlements) {
          outcomes.set(settlement.move, settlement.result);
          settled.add(settlement.move);
          countRunResult(counts, settlement.result);
          const stored = EffectOption.getOrUndefined(
            EffectArray.findFirst(input.open, (move) => move.id === settlement.move),
          );
          if (stored !== undefined && settlement.result === "executed") {
            submitted.push({ ...stored, result: "executed" });
          }
        }
      });

      const skip = (
        moves: ReadonlyArray<TransactionMoveRowRecord>,
        entries: ReadonlyMap<TransactionMoveId, TransactionPlanMoveEvaluation>,
        detail: string,
      ): Effect.Effect<void, TransactionPlanPersistenceFailed | TransactionPlanRunInProgress> =>
        settle(
          EffectArray.map(moves, (move) =>
            settlementOf({
              move,
              entry: entryOf(entries, move.id),
              result: "skipped",
              detail,
              facts: input.facts,
              at: input.at,
              attempted: false,
              actions: [],
              run: undefined,
            }),
          ),
        );

      const runMember = (
        state: RunState,
      ): Effect.Effect<RunStop, TransactionPlanPersistenceFailed | TransactionPlanRunInProgress> =>
        Effect.gen(function* () {
          const move = state.members[state.index];
          if (move === undefined) {
            return "settled";
          }
          const entry = entryOf(state.entries, move.id);
          const write = yield* writes.apply(
            writeRequestOf({ userId: input.userId, team: input.team, move, entry }),
          );
          const decided = writeResultOf(write);
          if (decided.status === "retry") {
            counts.retry += 1;
            return "retry";
          }
          const submittedClaim = decided.result === "pending" && move.kind === "waiver_claim";
          yield* settle([
            settlementOf({
              move,
              entry,
              result: decided.result,
              detail: decided.detail,
              facts: state.facts,
              at: input.at,
              attempted: true,
              actions: decided.actions,
              ...(submittedClaim
                ? {
                    phase: "with_league" as const,
                    attempts: claimSubmittedAttempts(
                      move,
                      decided.detail ?? "Submitted to the league.",
                      input.at,
                    ),
                  }
                : {}),
              run: {
                id: input.runId,
                at: input.at,
                decidedBy: input.decision.decidedBy,
                surface: input.decision.surface,
              },
            }),
          ]);
          const rest = state.members.slice(state.index + 1);
          if (decided.result === "failed" || decided.result === "unknown") {
            yield* skip(
              rest,
              state.entries,
              decided.result === "unknown"
                ? `${describeTransactionPlanMove(move)} has an unknown outcome, so the rest of its group was skipped.`
                : `${describeTransactionPlanMove(move)} failed, so the rest of its group was skipped.`,
            );
            return "settled";
          }
          if (rest.length === 0) {
            return "settled";
          }

          const remaining = EffectArray.filter(input.open, (open) => !settled.has(open.id));
          const reread = yield* Effect.result(
            factsPort.read({
              userId: input.userId,
              team: input.team,
              at: input.at,
              players: namedPlayers(remaining),
              needsBudget: needsBudget(remaining),
            }),
          );
          if (reread._tag === "Failure") {
            yield* skip(
              rest,
              state.entries,
              `${describeTransactionPlanMove(move)} reached your league, and the roster could not be read again, so the rest of its group did not run.`,
            );
            return "settled";
          }
          const reevaluated = evaluateTransactionPlan({
            facts: reread.success,
            moves: project(reread.success, remaining),
            checkedAt: input.at,
          });
          const entries = evaluatedMoves(reevaluated);
          const next = rest[0];
          if (next === undefined) {
            return "settled";
          }
          const nextEntry = entries.get(next.id);
          if (nextEntry === undefined || nextEntry.validation.status !== "current") {
            const reason = nextEntry?.validation.reasons[0];
            yield* settle([
              settlementOf({
                move: next,
                entry: nextEntry ?? entryOf(state.entries, next.id),
                result: "failed",
                detail: `${describeTransactionPlanMove(next)} did not run after ${describeTransactionPlanMove(move)} reached your league: ${reason?.detail ?? "its check no longer passes."} Your roster was read again; check it, then choose the move again or discard it.`,
                facts: reread.success,
                at: input.at,
                attempted: false,
                actions: [],
                run: undefined,
              }),
            ]);
            yield* skip(
              rest.slice(1),
              entries,
              `The group stopped after ${describeTransactionPlanMove(next)} could not run.`,
            );
            return "settled";
          }
          return yield* runMember({
            members: rest,
            index: 0,
            facts: reread.success,
            entries,
          });
        });

      for (const group of selection.groups) {
        const blocked = blockingRunDependency({
          group,
          entries,
          openById,
          outcomes,
          selected: selectedIds,
          deferred,
        });
        if (blocked !== undefined) {
          if (blocked.kind === "deferred") {
            counts.retry += group.moves.length;
            for (const move of group.moves) {
              deferred.add(move.id);
            }
            continue;
          }
          yield* settle(
            EffectArray.map(group.moves, (move) =>
              settlementOf({
                move,
                entry: entryOf(entries, move.id),
                result: "skipped",
                detail: blocked.detail,
                facts: input.facts,
                at: input.at,
                attempted: false,
                actions: [],
                run: undefined,
              }),
            ),
          );
          continue;
        }

        const invalid = EffectOption.getOrUndefined(
          EffectArray.findFirst(
            group.moves,
            (move) => entryOf(entries, move.id).validation.status !== "current",
          ),
        );
        if (invalid !== undefined) {
          const label = describeTransactionPlanMove(invalid);
          const reason = entryOf(entries, invalid.id).validation.reasons[0];
          yield* settle(
            EffectArray.map(group.moves, (move) => {
              const entry = entryOf(entries, move.id);
              return move.id === invalid.id
                ? settlementOf({
                    move,
                    entry,
                    result: "failed",
                    detail: reason?.detail ?? `${label} could not run.`,
                    facts: input.facts,
                    at: input.at,
                    attempted: false,
                    actions: [],
                    run: undefined,
                  })
                : settlementOf({
                    move,
                    entry,
                    result: "skipped",
                    detail: `The group did not run because ${label} could not run.`,
                    facts: input.facts,
                    at: input.at,
                    attempted: false,
                    actions: [],
                    run: undefined,
                  });
            }),
          );
          continue;
        }

        const stop = yield* runMember({
          members: group.moves,
          index: 0,
          facts: input.facts,
          entries,
        });
        if (stop === "retry") {
          for (const move of group.moves) {
            if (!outcomes.has(move.id)) {
              deferred.add(move.id);
            }
          }
        }
      }

      return { counts, refusals: selection.refused };
    });

    const claimRunWithWait = (input: {
      readonly userId: UserId;
      readonly team: TeamId;
      readonly runClaim: string;
      readonly at: DateTime.Utc;
      readonly attempt: number;
    }): Effect.Effect<TransactionPlanRecord, TransactionPlanServiceError> =>
      Effect.gen(function* () {
        const claimed = yield* repository.claimRun({
          userId: input.userId,
          team: input.team,
          runClaim: input.runClaim,
          at: input.at,
        });
        if (claimed.status === "claimed") {
          return claimed.plan;
        }
        if (input.attempt >= transactionRunWaitAttempts) {
          return yield* TransactionPlanRunInProgress.make({
            team: input.team,
            detail: "Another run holds this team's plan, so this submit is still waiting.",
          });
        }
        yield* Effect.sleep(Duration.millis(transactionRunPollMillis));
        return yield* claimRunWithWait({ ...input, attempt: input.attempt + 1 });
      });

    const recordedSubmission = Effect.fn("TransactionPlanService.recordedSubmission")(function* (
      userId: UserId,
      team: TeamId,
      recorded: TransactionRunRecord,
      at: DateTime.Utc,
    ) {
      const finished = yield* finishedRun(recorded, 0);
      const stored = yield* repository.readPlanMoves({ userId, team });
      const facts = yield* factsPort.read({
        userId,
        team,
        at,
        players: namedPlayers(EffectArray.filter(stored, isOpenMove)),
        needsBudget: needsBudget(EffectArray.filter(stored, isOpenMove)),
      });
      return {
        team,
        today: facts.today,
        counts: finished.counts,
        refusals: finished.refusals,
        plan: planViewOf({ stored, facts, checkedAt: at, team }),
      } satisfies TransactionPlanSubmission;
    });

    const ownerRun = Effect.fn("TransactionPlanService.ownerRun")(function* (input: {
      readonly userId: UserId;
      readonly team: TeamId;
      readonly at: DateTime.Utc;
      readonly decision: TransactionDecision;
      readonly key: string;
      readonly mode: RunMode;
      readonly only?: ReadonlySet<TransactionMoveId>;
    }) {
      const recorded = yield* repository.readRunByKey({
        userId: input.userId,
        team: input.team,
        key: input.key,
      });
      if (Option.isSome(recorded)) {
        return yield* recordedSubmission(input.userId, input.team, recorded.value, input.at);
      }
      const runClaim = yield* newClaim;
      yield* claimRunWithWait({
        userId: input.userId,
        team: input.team,
        runClaim,
        at: input.at,
        attempt: 0,
      });
      const runId = yield* newRunId;
      const started = yield* repository.beginRun({
        userId: input.userId,
        team: input.team,
        run: runId,
        trigger: "submit",
        decision: input.decision,
        key: input.key,
        counts: emptyRunCounts(),
        refusals: [],
        at: input.at,
      });
      if (started.status === "recorded") {
        yield* repository.releaseRun({
          userId: input.userId,
          team: input.team,
          runClaim,
          at: input.at,
        });
        return yield* recordedSubmission(input.userId, input.team, started.run, input.at);
      }
      return yield* Effect.gen(function* () {
        const stored = yield* repository.readPlanMoves({ userId: input.userId, team: input.team });
        const open = EffectArray.filter(stored, isOpenMove);
        const facts = yield* factsPort.read({
          userId: input.userId,
          team: input.team,
          at: input.at,
          players: namedPlayers(open),
          needsBudget: needsBudget(open),
        });
        const run = yield* runMoves({
          userId: input.userId,
          team: input.team,
          at: input.at,
          facts,
          open,
          mode: input.mode,
          ...(input.only === undefined ? {} : { only: input.only }),
          decision: input.decision,
          runClaim,
          runId,
        });
        const counts = { ...run.counts, plans: 1, claimed: 1 };
        yield* repository.finishRun({
          run: runId,
          counts,
          refusals: run.refusals,
          at: input.at,
        });
        return {
          team: input.team,
          today: facts.today,
          counts,
          refusals: run.refusals,
          plan: planViewOf({
            stored: yield* repository.readPlanMoves({ userId: input.userId, team: input.team }),
            facts,
            checkedAt: input.at,
            team: input.team,
          }),
        } satisfies TransactionPlanSubmission;
      }).pipe(
        Effect.ensuring(
          repository
            .releaseRun({ userId: input.userId, team: input.team, runClaim, at: input.at })
            .pipe(Effect.ignore),
        ),
      );
    });

    const submit = Effect.fn("TransactionPlanService.submit")(function* (
      userId: UserId,
      input: TransactionPlanSubmitInput,
    ) {
      const at = yield* DateTime.now;
      return yield* ownerRun({
        userId,
        team: input.team,
        at,
        decision: input.decision ?? ownerDecision("transactions.submit"),
        key: input.key,
        mode: "submit",
      });
    });

    const retry = Effect.fn("TransactionPlanService.retry")(function* (
      userId: UserId,
      input: TransactionPlanRetryInput,
    ) {
      const at = yield* DateTime.now;
      const decision = input.decision ?? ownerDecision("transactions.retry");
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const move = EffectOption.getOrUndefined(
        EffectArray.findFirst(stored, (entry) => entry.id === input.move),
      );
      if (move === undefined) {
        return yield* TransactionPlanMoveNotFound.make({ team: input.team, move: input.move });
      }
      const members = cardMoves(stored, move);
      const refused = retryRefusal({ team: input.team, members });
      if (refused !== undefined) {
        return {
          team: input.team,
          retried: [],
          counts: emptyRunCounts(),
          refusals: [refused],
          plan: yield* plan(userId, { team: input.team }),
        } satisfies TransactionPlanRetry;
      }
      const targets = EffectArray.filter(members, isOpenMove);
      const run = yield* ownerRun({
        userId,
        team: input.team,
        at,
        decision,
        key: input.key,
        mode: "retry",
        only: new Set(EffectArray.map(targets, (target) => target.id)),
      });
      return {
        team: input.team,
        retried: EffectArray.map(targets, (target) => target.id),
        counts: run.counts,
        refusals: run.refusals,
        plan: yield* plan(userId, { team: input.team }),
      } satisfies TransactionPlanRetry;
    });

    const confirm = Effect.fn("TransactionPlanService.confirm")(function* (
      userId: UserId,
      input: TransactionPlanConfirmInput,
    ) {
      const at = yield* DateTime.now;
      const decision = input.decision ?? ownerDecision("transactions.confirm");
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const open = EffectArray.filter(stored, isOpenMove);
      const requested: Array<TransactionMoveRecord> = [];
      for (const move of input.moves) {
        const found = EffectOption.getOrUndefined(
          EffectArray.findFirst(stored, (entry) => entry.id === move),
        );
        if (found === undefined) {
          return yield* TransactionPlanMoveNotFound.make({ team: input.team, move });
        }
        requested.push(found);
      }
      const refused = EffectArray.flatMap(requested, (move) => {
        const refusal = moveChangeRefusal({ team: input.team, move });
        return refusal === undefined ? [] : [refusal];
      });
      if (refused.length > 0) {
        return {
          status: "confirmed",
          confirmed: [],
          counts: emptyRunCounts(),
          refusals: EffectArray.map(refused, (entry) => ({
            code: entry.code,
            team: input.team,
            detail: entry.detail,
            moves: [...input.moves],
          })),
          plan: yield* storedRead({ userId, team: input.team, at }),
        } satisfies TransactionPlanConfirmation;
      }
      const targets = confirmationTargets(open, requested);
      if (targets.length === 0) {
        return {
          status: "confirmed",
          confirmed: [],
          counts: emptyRunCounts(),
          refusals: [],
          plan: yield* storedRead({ userId, team: input.team, at }),
        } satisfies TransactionPlanConfirmation;
      }
      const today = yield* factsPort.today({ userId, team: input.team, at });
      const decisions = EffectArray.map(targets, (move) => ({
        move: move.id,
        decision: isDueMove(move, today) ? ("now" as const) : ("confirmed" as const),
      }));
      const [first, ...rest] = decisions;
      if (first === undefined) {
        return {
          status: "confirmed",
          confirmed: [],
          counts: emptyRunCounts(),
          refusals: [],
          plan: yield* storedRead({ userId, team: input.team, at, today }),
        } satisfies TransactionPlanConfirmation;
      }
      yield* repository.confirmMoves({
        userId,
        team: input.team,
        confirmedBy: userId,
        decision,
        moves: [first, ...rest],
        at,
      });
      if (!EffectArray.some(decisions, (entry) => entry.decision === "now")) {
        const toDispatch = new Map<
          string,
          { readonly runDay: StoredMoveDate; readonly scheduledAt: DateTime.Utc }
        >();
        for (const move of targets) {
          if (move.runDay !== undefined && move.scheduledAt !== undefined) {
            toDispatch.set(move.runDay, { runDay: move.runDay, scheduledAt: move.scheduledAt });
          }
        }
        yield* Effect.forEach(
          [...toDispatch.values()],
          (entry) =>
            dispatchIfSoon({
              team: input.team,
              runDay: entry.runDay,
              scheduledAt: entry.scheduledAt,
              at,
            }),
          { concurrency: 4 },
        );
        return {
          status: "confirmed",
          confirmed: EffectArray.map(decisions, (entry) => entry.move),
          counts: emptyRunCounts(),
          refusals: [],
          plan: yield* storedRead({ userId, team: input.team, at, today }),
        } satisfies TransactionPlanConfirmation;
      }
      const submission = yield* ownerRun({
        userId,
        team: input.team,
        at,
        decision,
        key: input.key,
        mode: "submit",
        only: new Set(EffectArray.map(decisions, (entry) => entry.move)),
      });
      return {
        status: "confirmed",
        confirmed: EffectArray.map(decisions, (entry) => entry.move),
        counts: submission.counts,
        refusals: submission.refusals,
        plan: yield* plan(userId, { team: input.team }),
      } satisfies TransactionPlanConfirmation;
    });

    const reconcileClaims = Effect.fn("TransactionPlanService.reconcileClaims")(function* (input: {
      readonly at: DateTime.Utc;
      readonly limit: number;
    }) {
      const counts = emptyRunCounts();
      const plans = yield* repository.readClaimPlans({ limit: input.limit });
      counts.plans = plans.length;
      if (plans.length === 0) {
        return { at: input.at, counts };
      }

      const activeClaims = new Map<
        string,
        { readonly userId: UserId; readonly team: TeamId; readonly runClaim: string }
      >();

      const claimNext = (
        index: number,
        claimed: ReadonlyArray<{ readonly plan: TransactionPlanRef; readonly runClaim: string }>,
      ): Effect.Effect<
        ReadonlyArray<{ readonly plan: TransactionPlanRef; readonly runClaim: string }>,
        TransactionPlanPersistenceFailed
      > =>
        Effect.gen(function* () {
          const plan = plans[index];
          if (plan === undefined) {
            return claimed;
          }
          const runClaim = yield* newClaim;
          const claim = yield* repository.claimRun({
            userId: plan.userId,
            team: plan.team,
            runClaim,
            at: input.at,
          });
          if (claim.status === "held") {
            counts.busy += 1;
            return yield* claimNext(index + 1, claimed);
          }
          activeClaims.set(`${plan.userId}:${plan.team}:${runClaim}`, {
            userId: plan.userId,
            team: plan.team,
            runClaim,
          });
          counts.claimed += 1;
          return yield* claimNext(index + 1, [...claimed, { plan, runClaim }]);
        });

      yield* Effect.gen(function* () {
        const claimed = yield* claimNext(0, []);
        if (claimed.length === 0) {
          return;
        }

        const claimMoves = yield* repository.readClaimMovesForPlans({
          plans: EffectArray.map(claimed, (entry) => entry.plan),
        });
        const openMoves = yield* repository.readOpenMovesForPlans({
          plans: EffectArray.map(claimed, (entry) => entry.plan),
        });

        const reconcileNext = (index: number): Effect.Effect<void, TransactionPlanServiceError> =>
          Effect.gen(function* () {
            const entry = claimed[index];
            if (entry === undefined) {
              return;
            }
            const owned = EffectArray.filter(
              claimMoves,
              (move) => move.userId === entry.plan.userId && move.team === entry.plan.team,
            );
            const open = EffectArray.filter(
              openMoves,
              (move) => move.userId === entry.plan.userId && move.team === entry.plan.team,
            );
            const runClaim = entry.runClaim;
            const claimId = `${entry.plan.userId}:${entry.plan.team}:${runClaim}`;
            yield* Effect.gen(function* () {
              const players = [
                ...new Set([
                  ...EffectArray.flatMap(owned, (move) => [
                    ...EffectArray.map(move.adds, (player) => player.key),
                    ...EffectArray.map(move.fallbacks, (player) => player.key),
                  ]),
                  ...namedPlayers(open),
                ]),
              ];
              const facts = yield* Effect.result(
                factsPort.read({
                  userId: entry.plan.userId,
                  team: entry.plan.team,
                  at: input.at,
                  players,
                  needsBudget: needsBudget(open),
                }),
              );
              if (facts._tag === "Failure") {
                counts.unavailable += 1;
                return;
              }

              const runId = yield* newRunId;
              const local = emptyRunCounts();
              const settlements: Array<TransactionMoveSettlement> = [];
              for (const move of owned) {
                const decided = yield* reconcileClaim({
                  move,
                  facts: facts.success,
                  open,
                  userId: entry.plan.userId,
                  team: entry.plan.team,
                  at: input.at,
                  runId,
                  writes,
                });
                if (decided === undefined) {
                  continue;
                }
                local.moves += 1;
                countRunResult(local, decided.result);
                if (decided.settlement.attempts.at(-1)?.outcome === "retry") {
                  local.retry += 1;
                }
                settlements.push(decided.settlement);
              }
              if (settlements.length === 0) {
                return;
              }
              const ownedById = new Map(EffectArray.map(owned, (move) => [move.id, move] as const));
              for (const settlement of settlements) {
                const move = ownedById.get(settlement.move);
                if (move === undefined) {
                  return yield* Effect.die(
                    new Error("A claim settlement named a move that was not claimed"),
                  );
                }
                yield* verifySettlement({ move, settlement });
              }
              yield* repository.beginRun({
                userId: entry.plan.userId,
                team: entry.plan.team,
                run: runId,
                trigger: "tick",
                decision: transactionPlanTickDecision,
                key: undefined,
                counts: emptyRunCounts(),
                refusals: [],
                at: input.at,
              });
              const settledByClaim = yield* repository.settleMoves({
                userId: entry.plan.userId,
                team: entry.plan.team,
                runClaim,
                at: input.at,
                settlements: nonEmpty(settlements, "A reconciled claim produced no settlement"),
              });
              if (!settledByClaim) {
                return yield* TransactionPlanRunInProgress.make({
                  team: entry.plan.team,
                  detail: "Another run took this team's plan before the result could be stored.",
                });
              }
              yield* repository.finishRun({
                run: runId,
                counts: local,
                refusals: [],
                at: input.at,
              });
              counts.moves += local.moves;
              counts.executed += local.executed;
              counts.pending += local.pending;
              counts.failed += local.failed;
              counts.skipped += local.skipped;
              counts.unknown += local.unknown;
              counts.retry += local.retry;
            }).pipe(
              Effect.ensuring(
                repository
                  .releaseRun({
                    userId: entry.plan.userId,
                    team: entry.plan.team,
                    runClaim,
                    at: input.at,
                  })
                  .pipe(
                    Effect.tap(() =>
                      Effect.sync(() => {
                        activeClaims.delete(claimId);
                      }),
                    ),
                    Effect.ignore,
                  ),
              ),
            );
            return yield* reconcileNext(index + 1);
          });
        yield* reconcileNext(0);
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() =>
            activeClaims.size === 0
              ? Effect.void
              : repository
                  .releaseRuns(
                    EffectArray.map([...activeClaims.values()], (claim) => ({
                      ...claim,
                      at: input.at,
                    })),
                  )
                  .pipe(Effect.asVoid, Effect.ignore),
          ),
        ),
      );

      return { at: input.at, counts };
    });

    const runDue = Effect.fn("TransactionPlanService.runDue")(function* (
      limit: number,
      at: DateTime.Utc,
    ) {
      const before = DateTime.formatIsoDateUtc(DateTime.add(at, { days: 1 }));
      const reconciled = yield* reconcileClaims({ at, limit });
      const recovered = yield* repository.releaseStaleRuns({ before: staleClaimBefore(at) });
      const candidates = yield* repository.readDuePlans({ before, limit });
      const counts = {
        ...emptyRunCounts(),
        plans: candidates.length + reconciled.counts.plans,
        claimed: reconciled.counts.claimed,
        busy: reconciled.counts.busy,
        recovered,
        unavailable: reconciled.counts.unavailable,
        moves: reconciled.counts.moves,
        executed: reconciled.counts.executed,
        pending: reconciled.counts.pending,
        failed: reconciled.counts.failed,
        skipped: reconciled.counts.skipped,
        unknown: reconciled.counts.unknown,
        retry: reconciled.counts.retry,
      };
      if (candidates.length === 0) {
        return { at, counts };
      }

      const candidateMoves = yield* repository.readOpenMovesForPlans({ plans: candidates });
      const factsByPlan = new Map<string, TransactionPlanTeamFacts>();
      yield* Effect.forEach(
        candidates,
        (plan) => {
          const planMoves = EffectArray.filter(
            candidateMoves,
            (move) => move.userId === plan.userId && move.team === plan.team,
          );
          return Effect.result(
            factsPort.read({
              userId: plan.userId,
              team: plan.team,
              at,
              players: namedPlayers(planMoves),
              needsBudget: needsBudget(planMoves),
            }),
          ).pipe(
            Effect.map((read) => {
              if (read._tag === "Failure") {
                counts.unavailable += 1;
                return;
              }
              factsByPlan.set(planKey(plan), read.success);
            }),
          );
        },
        { concurrency: 3 },
      );

      const known = EffectArray.filter(candidates, (plan) => factsByPlan.has(planKey(plan)));
      if (known.length === 0) {
        return { at, counts };
      }
      const dueMoves = yield* repository.readDueMovesForPlans({ plans: known, before });
      const duePlans = EffectArray.filter(known, (plan) => {
        const facts = factsByPlan.get(planKey(plan));
        return (
          facts !== undefined &&
          EffectArray.some(
            dueMoves,
            (move) =>
              move.userId === plan.userId &&
              move.team === plan.team &&
              (move.runDay === undefined || move.runDay <= facts.today) &&
              (move.scheduledAt === undefined ||
                DateTime.toEpochMillis(move.scheduledAt) <= DateTime.toEpochMillis(at)),
          )
        );
      });

      const activeClaims = new Map<
        string,
        { readonly userId: UserId; readonly team: TeamId; readonly runClaim: string }
      >();

      const claimDue = (
        index: number,
        claimed: ReadonlyArray<DueClaim>,
      ): Effect.Effect<ReadonlyArray<DueClaim>, TransactionPlanPersistenceFailed> =>
        Effect.gen(function* () {
          const plan = duePlans[index];
          if (plan === undefined) {
            return claimed;
          }
          const runClaim = yield* newClaim;
          const claim = yield* repository.claimRun({
            userId: plan.userId,
            team: plan.team,
            runClaim,
            at,
          });
          if (claim.status === "held") {
            counts.busy += 1;
            return yield* claimDue(index + 1, claimed);
          }
          const claimId = `${plan.userId}:${plan.team}:${runClaim}`;
          activeClaims.set(claimId, { userId: plan.userId, team: plan.team, runClaim });
          const facts = factsByPlan.get(planKey(plan));
          if (facts === undefined) {
            yield* repository.releaseRun({
              userId: plan.userId,
              team: plan.team,
              runClaim,
              at,
            });
            activeClaims.delete(claimId);
            return yield* claimDue(index + 1, claimed);
          }
          counts.claimed += 1;
          return yield* claimDue(index + 1, [...claimed, { plan, facts, runClaim }]);
        });

      yield* Effect.gen(function* () {
        const claimed = yield* claimDue(0, []);
        if (claimed.length === 0) {
          return;
        }

        const open = yield* repository.readOpenMovesForPlans({
          plans: EffectArray.map(claimed, (entry) => entry.plan),
        });
        const runClaimed = (index: number): Effect.Effect<void, TransactionPlanServiceError> =>
          Effect.gen(function* () {
            const entry = claimed[index];
            if (entry === undefined) {
              return;
            }
            const planMoves = EffectArray.filter(
              open,
              (move) => move.userId === entry.plan.userId && move.team === entry.plan.team,
            );
            const claimId = `${entry.plan.userId}:${entry.plan.team}:${entry.runClaim}`;
            const runId = yield* newRunId;
            const run = yield* Effect.gen(function* () {
              yield* repository.beginRun({
                userId: entry.plan.userId,
                team: entry.plan.team,
                run: runId,
                trigger: "tick",
                decision: transactionPlanTickDecision,
                key: undefined,
                counts: emptyRunCounts(),
                refusals: [],
                at,
              });
              const result = yield* runMoves({
                userId: entry.plan.userId,
                team: entry.plan.team,
                at,
                facts: entry.facts,
                open: planMoves,
                mode: "due",
                decision: transactionPlanTickDecision,
                runClaim: entry.runClaim,
                runId,
              });
              yield* repository.finishRun({
                run: runId,
                counts: result.counts,
                refusals: result.refusals,
                at,
              });
              return result;
            }).pipe(
              Effect.ensuring(
                repository
                  .releaseRun({
                    userId: entry.plan.userId,
                    team: entry.plan.team,
                    runClaim: entry.runClaim,
                    at,
                  })
                  .pipe(
                    Effect.tap(() =>
                      Effect.sync(() => {
                        activeClaims.delete(claimId);
                      }),
                    ),
                    Effect.ignore,
                  ),
              ),
            );
            counts.moves += run.counts.moves;
            counts.executed += run.counts.executed;
            counts.pending += run.counts.pending;
            counts.failed += run.counts.failed;
            counts.skipped += run.counts.skipped;
            counts.unknown += run.counts.unknown;
            counts.retry += run.counts.retry;
            return yield* runClaimed(index + 1);
          });
        yield* runClaimed(0);
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() =>
            activeClaims.size === 0
              ? Effect.void
              : repository
                  .releaseRuns(
                    EffectArray.map([...activeClaims.values()], (claim) => ({
                      ...claim,
                      at,
                    })),
                  )
                  .pipe(Effect.asVoid, Effect.ignore),
          ),
        ),
      );

      yield* Effect.annotateCurrentSpan({
        "transaction_plan.plans": counts.plans,
        "transaction_plan.claimed": counts.claimed,
        "transaction_plan.busy": counts.busy,
        "transaction_plan.recovered": counts.recovered,
        "transaction_plan.moves": counts.moves,
        "transaction_plan.executed": counts.executed,
        "transaction_plan.pending": counts.pending,
        "transaction_plan.failed": counts.failed,
        "transaction_plan.skipped": counts.skipped,
        "transaction_plan.unknown": counts.unknown,
        "transaction_plan.retry": counts.retry,
      });

      return { at, counts };
    });

    const teamSummary = Effect.fn("TransactionPlanService.teamSummary")(function* (
      userId: UserId,
      team: TeamId,
    ) {
      const loaded = yield* repository.readTeam({ userId, team });
      if (Option.isNone(loaded)) {
        return yield* TransactionPlanTeamNotFound.make({ team });
      }
      return loaded.value;
    });

    const checkTeams = Effect.fn("TransactionPlanService.checkTeams")(function* (input: {
      readonly userId: UserId;
      readonly at: DateTime.Utc;
      readonly teams: ReadonlyArray<TeamId>;
      readonly moves: ReadonlyArray<TransactionMoveRowRecord>;
    }) {
      const movesByTeam = new Map<TeamId, Array<TransactionMoveRowRecord>>();
      for (const move of input.moves) {
        const held = movesByTeam.get(move.team) ?? [];
        held.push(move);
        movesByTeam.set(move.team, held);
      }
      const submitted = yield* repository.readSubmittedMoves({
        userId: input.userId,
        teams: input.teams,
        dates: effectiveDatesOf(input.moves),
      });
      const reads = yield* Effect.forEach(
        input.teams,
        (team) =>
          Effect.result(
            factsPort.read({
              userId: input.userId,
              team,
              at: input.at,
              players: namedPlayers(movesByTeam.get(team) ?? []),
              needsBudget: needsBudget(movesByTeam.get(team) ?? []),
            }),
          ).pipe(Effect.map((read) => ({ team, read }))),
        { concurrency: 3 },
      );
      const checked = EffectArray.flatMap(reads, ({ team, read }) => {
        if (read._tag === "Failure") {
          return [];
        }
        const facts = read.success;
        const rule = rosterRuleOf(facts.constraints, facts.slots);
        const occupancy = rosterOccupancy({ rule, players: facts.roster });
        const freeable = planReserveMoves({ rule, players: facts.roster });
        const teamMoves = movesByTeam.get(team) ?? [];
        return [
          {
            team,
            facts,
            occupancy,
            freeable,
            evaluation: evaluateTransactionPlan({
              facts,
              moves: [
                ...teamMoves,
                ...projectionLegs({
                  facts,
                  submitted: EffectArray.filter(submitted, (move) => move.team === team),
                  dates: effectiveDatesOf(teamMoves, facts),
                }),
              ],
              checkedAt: input.at,
            }),
            playerKeys: [
              ...new Set([
                ...EffectArray.map(freeable, (move) => move.playerKey),
                ...EffectArray.map(occupancy.illegal, (entry) => entry.key),
              ]),
            ],
          },
        ];
      });
      const sealed = yield* tokens.sealPlayerRefGroups({
        userId: input.userId,
        groups: EffectArray.map(checked, (entry) => ({
          leagueKey: entry.facts.leagueKey,
          playerKeys: entry.playerKeys,
        })),
      });
      return new Map<TeamId, TransactionTeamCheck>([
        ...EffectArray.map(checked, (entry, index): readonly [TeamId, TransactionTeamCheck] => {
          const playerRefs = sealed[index];
          if (playerRefs === undefined) {
            throw new Error("A checked team was not sealed");
          }
          const refByKey = new Map(
            EffectArray.map(entry.playerKeys, (key, held) => [key, playerRefs[held]] as const),
          );
          const refOf = (key: string): PlayerRef => {
            const ref = refByKey.get(key);
            if (ref === undefined) {
              throw new Error("A roster player was published without a reference");
            }
            return ref;
          };
          const addsPossible =
            entry.occupancy.places.free +
            EffectArray.reduce(entry.occupancy.reserve, 0, (total, list) => total + list.free);
          return [
            entry.team,
            {
              status: "checked",
              today: entry.facts.today,
              snapshot: {
                status: "live",
                checkedAt: input.at,
                source: entry.facts.rosterSource,
              },
              places: entry.occupancy.places,
              reserve: entry.occupancy.reserve,
              addsPossible,
              addsWithFixes: addsPossible + entry.freeable.length,
              canFree: EffectArray.map(entry.freeable, (move) => ({
                player: refOf(move.playerKey),
                name: move.playerName,
                list: move.toSlot,
                place: move.fromSlot,
              })),
              illegal: EffectArray.map(entry.occupancy.illegal, (blocker) => ({
                player: refOf(blocker.key),
                name: blocker.name,
                slot: blocker.slot,
                fact: blocker.fact,
                cure: blocker.cure,
              })),
              waiverBid: entry.facts.waiverBid,
              waiver: entry.facts.waiver,
              moves: new Map(
                EffectArray.map(entry.evaluation.moves, (held) => [held.move, held] as const),
              ),
              blocked: new Map(
                EffectArray.map(
                  entry.evaluation.order.blocked,
                  (held) => [held.move, held.detail] as const,
                ),
              ),
            },
          ];
        }),
        ...EffectArray.flatMap(reads, ({ team, read }) => {
          const flatMapped7 =
            read._tag === "Failure" ? [[team, { status: "unavailable" }] as const] : [];
          return arrayValueIsArray(flatMapped7) ? flatMapped7 : [flatMapped7];
        }),
      ]);
    });

    const groupReadsFor = Effect.fn("TransactionPlanService.groupReadsFor")(function* (input: {
      readonly moves: ReadonlyArray<TransactionMoveRecord>;
      readonly check: TransactionTeamCheck | undefined;
    }) {
      const grouped = EffectArray.filter(input.moves, (move) => move.group !== undefined);
      if (grouped.length === 0) {
        return [];
      }
      const steps = yield* repository.readSteps({
        moves: nonEmpty(
          EffectArray.map(grouped, (move) => move.id),
          "A grouped move was read without an identifier",
        ),
      });
      return planGroupReads({
        members: EffectArray.map(grouped, (move) => groupMemberOf(move, input.check)),
        steps,
      });
    });

    const countMoves = Effect.fn("TransactionPlanService.countMoves")(function* (
      userId: UserId,
      team: TeamId | undefined,
    ) {
      const teams = yield* repository.countOwnerMoves({ userId, team });
      const teamCount = yield* repository.countOwnerTeams({ userId, team });
      return { totals: countTotals(teams), teams, teamCount };
    });

    const readMovePage = Effect.fn("TransactionPlanService.readMovePage")(function* (
      userId: UserId,
      input: {
        readonly team: TeamId | undefined;
        readonly state: TransactionMoveReadState;
        readonly after: TransactionMoveCursor | undefined;
        readonly limit: TransactionMovePageLimit;
      },
    ) {
      const at = yield* DateTime.now;
      const team = input.team === undefined ? undefined : yield* teamSummary(userId, input.team);
      const rows = yield* repository.readOwnerMoves({
        userId,
        team: input.team,
        state: input.state,
        after: input.after,
        limit: input.limit + 1,
      });
      const page = rows.slice(0, input.limit);
      const openTeams = [
        ...new Set(
          EffectArray.flatMap(page, (row) => {
            const flatMapped8 = isOpenMove(row.move) ? [row.move.team] : [];
            return arrayValueIsArray(flatMapped8) ? flatMapped8 : [flatMapped8];
          }),
        ),
      ];
      const planMoves =
        openTeams.length === 0
          ? []
          : yield* repository.readOpenMovesForTeams({ userId, teams: openTeams });
      const checks = yield* checkTeams({ userId, at, teams: openTeams, moves: planMoves });
      const moves = moveReadViews({ moves: page, checks });
      const teamFacts = EffectArray.flatMap([...checks], ([teamId, check]) => {
        const flatMapped9 =
          check.status === "checked"
            ? [{ team: teamId, places: check.places, reserve: check.reserve, waiver: check.waiver }]
            : [];
        return arrayValueIsArray(flatMapped9) ? flatMapped9 : [flatMapped9];
      });
      const todayOf = new Map(
        EffectArray.flatMap([...checks], ([teamId, check]) => {
          const flatMapped10 = check.status === "checked" ? [[teamId, check.today] as const] : [];
          return arrayValueIsArray(flatMapped10) ? flatMapped10 : [flatMapped10];
        }),
      );
      const counts = yield* countMoves(userId, input.team);
      const last = page[page.length - 1];
      const complete = rows.length <= input.limit;
      const pageGroups = [
        ...new Set(
          EffectArray.flatMap(page, (row) => {
            const flatMapped11 = row.move.group === undefined ? [] : [row.move.group];
            return arrayValueIsArray(flatMapped11) ? flatMapped11 : [flatMapped11];
          }),
        ),
      ];
      const groupMoves =
        pageGroups.length === 0
          ? []
          : yield* repository.readGroupMoves({
              userId,
              groups: nonEmpty(pageGroups, "A grouped move was read without its group"),
            });
      const groups = (yield* Effect.forEach(
        [...new Set(EffectArray.map(groupMoves, (move) => move.team))],
        (teamId) =>
          groupReadsFor({
            moves: EffectArray.filter(groupMoves, (move) => move.team === teamId),
            check: checks.get(teamId),
          }),
        { concurrency: 1 },
      ))
        .flat()
        .sort((left, right) => left.team.localeCompare(right.team));
      return {
        status: "ok",
        team,
        nextCheckAt: nextCheckAt(at),
        moves,
        days: moveDays({ moves, todayOf }),
        teamFacts,
        counts: counts.totals,
        teamCount: counts.teamCount,
        groups,
        page: {
          returned: moves.length,
          complete,
          next: complete || last === undefined ? undefined : moveCursor(last.move),
        },
      } satisfies TransactionMoveList;
    });

    const timeline = Effect.fn("TransactionPlanService.timeline")(function* (
      userId: UserId,
      input: TransactionTimelineInput,
    ) {
      return yield* readMovePage(userId, {
        team: undefined,
        state: "open",
        after: input.after,
        limit: input.limit ?? 20,
      });
    });

    const list = Effect.fn("TransactionPlanService.list")(function* (
      userId: UserId,
      input: TransactionMoveListInput,
    ) {
      return yield* readMovePage(userId, {
        team: input.team,
        state: input.state ?? "today",
        after: input.after,
        limit: input.limit ?? 20,
      });
    });

    const plan = Effect.fn("TransactionPlanService.plan")(function* (
      userId: UserId,
      input: TransactionPlanReadInput,
    ) {
      const at = yield* DateTime.now;
      const team = yield* teamSummary(userId, input.team);
      const stored = yield* repository.readPlanMoves({ userId, team: input.team });
      const open = EffectArray.filter(stored, isOpenMove);
      const checks = yield* checkTeams({
        userId,
        at,
        teams: [input.team],
        moves: open,
      });
      const check = checks.get(input.team);
      const moves = EffectArray.map(stored, (move) => moveReadView({ move, team, check }));
      const today = check?.status === "checked" ? check.today : undefined;
      return {
        team,
        today,
        nextCheckAt: nextCheckAt(at),
        snapshot: check?.status === "checked" ? check.snapshot : storedSnapshot(stored),
        ...(check?.status === "checked"
          ? {
              places: check.places,
              reserve: check.reserve,
              addsPossible: check.addsPossible,
              addsWithFixes: check.addsWithFixes,
              canFree: check.canFree,
              illegal: check.illegal,
              waiverBid: check.waiverBid,
              waiver: check.waiver,
            }
          : {}),
        moves,
        days: planDays({ moves, today }),
        groups: yield* groupReadsFor({ moves: stored, check }),
      } satisfies TransactionPlanRead;
    });

    const runDueForTeam = Effect.fn("TransactionPlanService.runDueForTeam")(function* (
      team: TeamId,
      at: DateTime.Utc,
    ) {
      const before = DateTime.formatIsoDateUtc(DateTime.add(at, { days: 1 }));
      const candidate = yield* repository.readDuePlanForTeam({ team, before });
      if (Option.isNone(candidate)) {
        return { at, counts: emptyRunCounts() };
      }
      return yield* runDue(50, at);
    });

    const dispatchUpcoming = Effect.fn("TransactionPlanService.dispatchUpcoming")(function* (
      limit: number,
      at: DateTime.Utc,
    ) {
      const upcoming = yield* repository.readUpcomingScheduledPlans({
        after: at,
        before: DateTime.add(at, { minutes: lookaheadWindowMinutes }),
        limit,
      });
      yield* Effect.forEach(
        upcoming,
        (entry) => {
          const minuteBucket = Math.floor(DateTime.toEpochMillis(entry.scheduledAt) / 60_000);
          return scheduleDispatcher.scheduleTeamRun({
            team: entry.team,
            runAt: entry.scheduledAt,
            dedupeKey: `${entry.runDay}-${String(minuteBucket)}`,
          });
        },
        { concurrency: 4 },
      );
      return { dispatched: upcoming.length };
    });

    const readTimingPreference = Effect.fn("TransactionPlanService.readTimingPreference")(
      function* (userId: UserId) {
        return yield* repository.readTimingPreference(userId);
      },
    );

    const saveTimingPreference = Effect.fn("TransactionPlanService.saveTimingPreference")(
      function* (userId: UserId, preference: TransactionTimingPreference) {
        const at = yield* DateTime.now;
        const saved = yield* repository.saveTimingPreference({ userId, preference, at });
        const openScheduled = yield* repository.readOpenScheduledMovesForOwner(userId);
        if (openScheduled.length === 0) {
          return saved;
        }
        if (!saved.enabled) {
          yield* repository.updateMovesScheduledAt({
            userId,
            updates: EffectArray.map(openScheduled, (move) => ({
              move: move.id,
              scheduledAt: undefined,
            })),
            at,
          });
          return saved;
        }
        const distinctTeams = [...new Set(EffectArray.map(openScheduled, (move) => move.team))];
        const timeZoneByTeam = new Map<TeamId, string | undefined>();
        yield* Effect.forEach(
          distinctTeams,
          (teamId) =>
            Effect.result(
              factsPort.read({
                userId,
                team: teamId,
                at,
                players: [],
                needsBudget: false,
              }),
            ).pipe(
              Effect.map((result) => {
                timeZoneByTeam.set(
                  teamId,
                  result._tag === "Success" ? result.success.timing.timeZone : undefined,
                );
              }),
            ),
          { concurrency: 3 },
        );
        const scheduledByDay = new Map<string, DateTime.Utc | undefined>();
        const updates: Array<{
          readonly move: TransactionMoveId;
          readonly scheduledAt: DateTime.Utc | undefined;
        }> = [];
        const toDispatch = new Map<
          string,
          {
            readonly team: TeamId;
            readonly runDay: StoredMoveDate;
            readonly scheduledAt: DateTime.Utc;
          }
        >();
        for (const move of openScheduled) {
          const runDay = move.runDay;
          if (runDay === undefined) {
            continue;
          }
          let scheduledAt = scheduledByDay.get(runDay);
          if (!scheduledByDay.has(runDay)) {
            scheduledAt = computeScheduledAt({
              runDay,
              preference: saved,
              providerTimeZone: timeZoneByTeam.get(move.team),
            });
            scheduledByDay.set(runDay, scheduledAt);
          }
          updates.push({ move: move.id, scheduledAt });
          if (scheduledAt !== undefined && move.decision === "confirmed") {
            toDispatch.set(`${move.team}:${runDay}`, { team: move.team, runDay, scheduledAt });
          }
        }
        yield* repository.updateMovesScheduledAt({ userId, updates, at });
        yield* Effect.forEach(
          [...toDispatch.values()],
          (entry) =>
            dispatchIfSoon({
              team: entry.team,
              runDay: entry.runDay,
              scheduledAt: entry.scheduledAt,
              at,
            }),
          { concurrency: 4 },
        );
        return saved;
      },
    );

    const counts = Effect.fn("TransactionPlanService.counts")(function* (
      userId: UserId,
      input: TransactionPlanCountsInput,
    ) {
      if (input.team !== undefined) {
        yield* teamSummary(userId, input.team);
      }
      return yield* countMoves(userId, input.team);
    });

    return {
      propose,
      proposeRefs,
      evaluateRefs,
      save,
      edit,
      discard,
      discardGroup,
      fix,
      retry,
      confirm,
      submit,
      runDue,
      runDueForTeam,
      dispatchUpcoming,
      readTimingPreference,
      saveTimingPreference,
      timeline,
      list,
      plan,
      counts,
    };
  }),
);
