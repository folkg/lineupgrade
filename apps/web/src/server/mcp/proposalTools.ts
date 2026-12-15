import { providerSessionRefusal } from "@lineupgrade/backend/connections/Connection";
import { FantasyQueries } from "@lineupgrade/backend/connections/FantasyQueries";
import { TeamId } from "@lineupgrade/backend/connections/FantasyTeam";
import { GamesLedgerResult } from "@lineupgrade/backend/connections/QueryResults";
import { fantasyQueryScopes } from "@lineupgrade/backend/connections/QueryScopes";
import { PlayerRef } from "@lineupgrade/backend/connections/QueryValues";
import {
  PendingTradeOffersInput,
  PendingTradeOffersResult,
  TransactionOffers,
} from "@lineupgrade/backend/connections/TransactionOffers";
import type { TransactionOffersError } from "@lineupgrade/backend/connections/TransactionOffers";
import {
  ListTransactionMovesInput,
  TransactionMoveId,
  TransactionMoveList,
  TransactionMoveRead,
  TransactionMoveTeam,
  TransactionPlanDay,
  TransactionPlanGroupRead,
  TransactionPlanInput,
  TransactionPlanRead,
  TransactionPlanService,
  StoredMoveDate,
} from "@lineupgrade/backend/connections/TransactionPlans";
import type { TransactionPlanServiceError } from "@lineupgrade/backend/connections/TransactionPlans";
import { Effect, Schema } from "effect";
import type { Layer } from "effect";
import { Array as EffectArray } from "effect";
import { Tool, Toolkit } from "effect/ai";

import { RequiredScope, requireMcpAgent } from "./toolAuthorization";

const ToolFailure = Schema.Struct({ code: Schema.String, message: Schema.String });

const PlanRefusal = Schema.Struct({
  code: Schema.String,
  team: TeamId,
  detail: Schema.String,
  group: Schema.optional(Schema.String),
  moves: Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});

const ProposedTransactions = Schema.Struct({
  team: TransactionMoveTeam,
  today: Schema.optional(StoredMoveDate),
  moves: Schema.Array(TransactionMoveRead),
  days: Schema.Array(TransactionPlanDay),
  groups: Schema.Array(TransactionPlanGroupRead),
  refused: Schema.Array(PlanRefusal),
  confirmationCleared: Schema.Boolean.pipe(
    Schema.annotate({
      description:
        "True when an amend cleared an earlier confirmation, so the owner must confirm the move again.",
    }),
  ),
});

const AgentTransactionMove = Schema.Struct({
  move: Schema.optional(TransactionMoveId).annotate({
    description: "A queued move to change in place; omit it to add a move.",
  }),
  group: Schema.optional(Schema.NonEmptyString).annotate({
    description:
      "Shared label: confirmed as one unit, run in dependency order, stopped on leg failure.",
  }),
  kind: Schema.Literals(["free_agent_add", "waiver_claim", "drop", "stash", "activate"]).annotate({
    description:
      "Add/claim: `adds`; drop: `drops`; stash/activate: `player` (pair stash with add/activate).",
  }),
  adds: Schema.Array(PlayerRef).pipe(
    Schema.check(Schema.isMaxLength(1)),
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  fallbacks: Schema.optional(
    Schema.NullOr(
      Schema.Array(PlayerRef).pipe(
        Schema.check(Schema.isMaxLength(10)),
        Schema.annotate({ description: "Other players to try in order." }),
      ),
    ),
  ),
  drops: Schema.Array(PlayerRef).pipe(
    Schema.check(Schema.isMaxLength(1)),
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  player: Schema.optional(PlayerRef).annotate({
    description:
      "The rostered player a stash or activate moves; the server chooses the reserve list or active place.",
  }),
  bid: Schema.optional(
    Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
      description: "A claim's FAAB bid in a league that publishes a balance.",
    }),
  ),
  reason: Schema.NonEmptyString,
  window: Schema.optional(Schema.NullOr(StoredMoveDate)).annotate({
    description:
      "The league day Lineupgrade sends the move; omit it to send today. This is not the effective date.",
  }),
});

const ProposeAgentTransactionsInput = Schema.Struct({
  team: TeamId,
  moves: Schema.Array(AgentTransactionMove).pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ),
  client: Schema.optional(Schema.NullOr(Schema.Trim.pipe(Schema.check(Schema.isMaxLength(60))))),
});

const DiscardTransactionMoveToolInput = Schema.Struct({
  team: TeamId,
  move: TransactionMoveId.annotate({ description: "The saved move to discard." }),
  reason: Schema.optional(Schema.NonEmptyString).annotate({
    description: "Why you are discarding it; returned with the result.",
  }),
});

const DiscardedTransactionPlan = Schema.Struct({
  team: TransactionMoveTeam,
  today: Schema.optional(StoredMoveDate),
  moves: Schema.Array(TransactionMoveRead),
  days: Schema.Array(TransactionPlanDay),
  groups: Schema.Array(TransactionPlanGroupRead),
  refused: Schema.Array(PlanRefusal),
  reason: Schema.optional(Schema.NonEmptyString),
});

const EvaluateTransactionMove = Schema.Struct({
  group: Schema.optional(Schema.NonEmptyString),
  kind: Schema.Literals(["free_agent_add", "waiver_claim", "drop", "stash", "activate"]),
  adds: Schema.Array(PlayerRef).pipe(
    Schema.check(Schema.isMaxLength(1)),
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  drops: Schema.Array(PlayerRef).pipe(
    Schema.check(Schema.isMaxLength(1)),
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  player: Schema.optional(PlayerRef),
  bid: Schema.optional(Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
  window: Schema.optional(Schema.NullOr(StoredMoveDate)),
});

const EvaluateTransactionsInput = Schema.Struct({
  team: TeamId,
  moves: Schema.Array(EvaluateTransactionMove).pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ),
  runDay: Schema.optional(StoredMoveDate),
  days: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 14 }))),
});

const EvaluatedTransactionsResult = Schema.Struct({
  team: TeamId,
  timing: Schema.Struct({
    rule: Schema.optional(Schema.Literals(["same_day", "next_day", "weekly_lock"])),
    today: StoredMoveDate,
    currentPeriod: Schema.optional(Schema.Int),
    periodStart: Schema.optional(StoredMoveDate),
  }),
  moves: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals([
        "free_agent_add",
        "waiver_claim",
        "drop",
        "trade",
        "activate",
        "stash",
        "slot_move",
      ]),
      group: Schema.optional(Schema.String),
      runDay: StoredMoveDate,
      effectiveDate: Schema.optional(StoredMoveDate),
      scoringWeek: Schema.optional(Schema.Int),
      sendsAt: Schema.optional(Schema.DateTimeUtc),
      adds: Schema.Array(Schema.Struct({ name: Schema.optional(Schema.String) })),
      drops: Schema.Array(Schema.Struct({ name: Schema.optional(Schema.String) })),
      placement: Schema.optional(
        Schema.Struct({
          playerName: Schema.optional(Schema.String),
          fromSlot: Schema.optional(Schema.String),
          toSlot: Schema.String,
          detail: Schema.String,
        }),
      ),
      validation: Schema.Struct({
        status: Schema.Literals(["current", "stale", "illegal", "unchecked"]),
        reasons: Schema.Array(Schema.Struct({ code: Schema.String, detail: Schema.String })),
      }),
    }),
  ),
  refused: Schema.Array(PlanRefusal),
  legality: Schema.Struct({
    places: Schema.Struct({ used: Schema.Int, maximum: Schema.Int, free: Schema.Int }),
    reserve: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        occupied: Schema.Int,
        capacity: Schema.Int,
        free: Schema.Int,
      }),
    ),
    illegal: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        slot: Schema.String,
        fact: Schema.String,
        cure: Schema.String,
      }),
    ),
  }),
  gamesLedger: GamesLedgerResult,
});

export const proposalTools = Toolkit.make(
  Tool.make("evaluate_transactions", {
    description:
      "Dry-run hypothetical moves (saves nothing): returns effectiveDate, scoringWeek, post-move roster legality, refusals, and a per-day games ledger (games kept/lost and starting-slot fit).",
    parameters: EvaluateTransactionsInput,
    success: Schema.toCodecJson(EvaluatedTransactionsResult),
    failure: ToolFailure,
    dependencies: [TransactionPlanService, FantasyQueries],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.read)
    .annotate(Tool.Title, "Evaluate hypothetical transactions")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("propose_transactions", {
    description:
      "Add or amend a team's queue: add, claim, drop, stash, or activate. Put swap drops on the add/claim move. Stash/activate name `player`; the server chooses the place. Name no slot. `window` is send day, not effective date. Moves wait for the owner to confirm; no tool confirms a move. Confirmed future moves auto-run on `window`. `fallbacks` retry lost claims. Cross-league: `reference_invalid`.",
    parameters: ProposeAgentTransactionsInput,
    success: Schema.toCodecJson(ProposedTransactions),
    failure: ToolFailure,
    dependencies: [TransactionPlanService],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.reviewTransactions)
    .annotate(Tool.Title, "Propose transactions")
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, false)
    .annotate(Tool.OpenWorld, false),
  Tool.make("get_pending_trade_offers", {
    description:
      "Pending trade offers the league's site publishes for one team you own, each with its reference. Read-only: nothing here can accept, reject, vote on, or counter an offer.",
    parameters: PendingTradeOffersInput,
    success: Schema.toCodecJson(PendingTradeOffersResult),
    failure: ToolFailure,
    dependencies: [TransactionOffers],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.read)
    .annotate(Tool.Title, "Read pending trade offers")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_transaction_proposals", {
    description:
      "List open moves across owned teams, grouped by run day and team. Filter by team and state `today`, `saved`, or `ended`. Each move carries its check and run. A submitted claim is `ended` while its `phase` is `with_league`, `won`, or `lost`; discarded moves are omitted.",
    parameters: ListTransactionMovesInput,
    success: Schema.toCodecJson(TransactionMoveList),
    failure: ToolFailure,
    dependencies: [TransactionPlanService],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.read)
    .annotate(Tool.Title, "List transaction moves")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("get_transaction_plan", {
    description:
      "Read one team's queue by runDay: each move's `runDay` (send day), `effectiveDate` (apply day), `sendsAt`, decision, check, and claim phase. Buckets group by runDay. `addsPossible` is open roster places, not weekly adds; `canFree` and `illegal` say what fits and blocks it.",
    parameters: TransactionPlanInput,
    success: Schema.toCodecJson(TransactionPlanRead),
    failure: ToolFailure,
    dependencies: [TransactionPlanService],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.read)
    .annotate(Tool.Title, "Read a team's transaction plan")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("discard_transaction_move", {
    description:
      "Discard one move from a team's queue and return the plan, which stays open with its other moves. Discarding is the owner's removal and confirms nothing. A move that already ran is refused with its reason.",
    parameters: DiscardTransactionMoveToolInput,
    success: Schema.toCodecJson(DiscardedTransactionPlan),
    failure: ToolFailure,
    dependencies: [TransactionPlanService],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.reviewTransactions)
    .annotate(Tool.Title, "Discard a transaction move")
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, false)
    .annotate(Tool.OpenWorld, false),
);

const transactionProposer = { kind: "agent", reference: "mcp", surface: "mcp" } as const;

function isOpenPlanMoveStatus(status: TransactionMoveRead["status"]): boolean {
  return (
    status === "open_undecided" ||
    status === "open_saved" ||
    status === "open_now" ||
    status === "open_confirmed" ||
    status === "claim_waiting" ||
    status === "claim_lost_retrying"
  );
}

export const proposalToolHandlers: Layer.Layer<
  Tool.HandlersFor<Toolkit.Tools<typeof proposalTools>>
> = proposalTools.toLayer({
  evaluate_transactions: (input) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const service = yield* TransactionPlanService;
      const queries = yield* FantasyQueries;
      const evaluated = yield* mapPlanFailure(
        service.evaluateRefs(agent.userId, {
          team: input.team,
          ...(input.runDay === undefined ? {} : { runDay: input.runDay }),
          moves: EffectArray.map(input.moves, (move) => ({
            ...(move.group === undefined ? {} : { group: move.group }),
            kind: move.kind,
            adds: move.adds,
            drops: move.drops,
            ...(move.player === undefined ? {} : { player: move.player }),
            ...(move.bid === undefined || move.bid === null ? {} : { bid: move.bid }),
            reason: "Dry-run evaluation",
            ...(move.window === undefined || move.window === null ? {} : { runDay: move.window }),
          })),
        }),
      );
      const gamesLedger = yield* queries
        .evaluateGamesLedger(agent.userId, {
          team: input.team,
          start: input.runDay ?? evaluated.timing.today,
          ...(input.days === undefined ? {} : { days: input.days }),
          moves: evaluated.moves,
        })
        .pipe(
          Effect.orElseSucceed(() => ({
            status: "unavailable" as const,
            detail: "The schedule could not be read for this window.",
          })),
        );
      return {
        team: evaluated.team,
        timing: evaluated.timing,
        moves: EffectArray.map(evaluated.moves, (move) => ({
          kind: move.kind,
          ...(move.group === undefined ? {} : { group: move.group }),
          runDay: move.runDay,
          ...(move.effectiveDate === undefined ? {} : { effectiveDate: move.effectiveDate }),
          ...(move.scoringWeek === undefined ? {} : { scoringWeek: move.scoringWeek }),
          ...(move.sendsAt === undefined ? {} : { sendsAt: move.sendsAt }),
          adds: EffectArray.map(move.adds, (p) => (p.name === undefined ? {} : { name: p.name })),
          drops: EffectArray.map(move.drops, (p) => (p.name === undefined ? {} : { name: p.name })),
          ...(move.placement === undefined
            ? {}
            : {
                placement: {
                  ...(move.placement.playerName === undefined
                    ? {}
                    : { playerName: move.placement.playerName }),
                  ...(move.placement.fromSlot === undefined
                    ? {}
                    : { fromSlot: move.placement.fromSlot }),
                  toSlot: move.placement.toSlot,
                  detail: move.placement.detail,
                },
              }),
          validation: {
            status: move.validation.status,
            reasons: EffectArray.map(move.validation.reasons, ({ code, detail }) => ({
              code,
              detail,
            })),
          },
        })),
        refused: evaluated.refused,
        legality: evaluated.legality,
        gamesLedger,
      };
    }),
  propose_transactions: (input) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const plans = yield* TransactionPlanService;
      return yield* plans
        .proposeRefs(agent.userId, {
          team: input.team,
          decision: { decidedBy: "agent", surface: "propose_transactions" },
          proposedBy: {
            ...transactionProposer,
            ...(input.client === undefined || input.client === null
              ? {}
              : { client: input.client }),
          },
          moves: EffectArray.map(input.moves, (move) => ({
            ...(move.move === undefined ? {} : { move: move.move }),
            ...(move.group === undefined ? {} : { group: move.group }),
            kind: move.kind,
            adds: move.adds,
            ...(move.fallbacks === undefined || move.fallbacks === null
              ? {}
              : { fallbacks: move.fallbacks }),
            drops: move.drops,
            ...(move.player === undefined ? {} : { player: move.player }),
            ...(move.bid === undefined || move.bid === null ? {} : { bid: move.bid }),
            reason: move.reason,
            ...(move.window === undefined || move.window === null ? {} : { runDay: move.window }),
          })),
        })
        .pipe(
          Effect.zipWith(plans.plan(agent.userId, { team: input.team }), (result, plan) => {
            const openMoves = EffectArray.filter(plan.moves, (move) =>
              isOpenPlanMoveStatus(move.status),
            );
            const openGroupIds = new Set(
              EffectArray.flatMap(openMoves, (move) =>
                move.group === undefined ? [] : [move.group],
              ),
            );
            const openGroups = EffectArray.filter(plan.groups, (group) =>
              openGroupIds.has(group.group),
            );
            const openDays = EffectArray.flatMap(plan.days, (day) => {
              const dayMoves = EffectArray.filter(day.moves, (move) =>
                isOpenPlanMoveStatus(move.status),
              );
              return dayMoves.length === 0 ? [] : [{ ...day, moves: dayMoves }];
            });
            return {
              ...plan,
              moves: openMoves,
              days: openDays,
              groups: openGroups,
              refused: result.refused,
              confirmationCleared: result.confirmationCleared,
            };
          }),
          mapPlanFailure,
        );
    }),
  get_pending_trade_offers: (input) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const offers = yield* TransactionOffers;
      return yield* offers.readPendingOffers(agent.userId, input).pipe(mapOfferFailure);
    }),
  list_transaction_proposals: (input) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const plans = yield* TransactionPlanService;
      return yield* plans
        .list(agent.userId, {
          ...(input.team === undefined ? {} : { team: input.team }),
          ...(input.state === undefined ? {} : { state: input.state }),
          ...(input.after === undefined ? {} : { after: input.after }),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
        })
        .pipe(mapPlanFailure);
    }),
  get_transaction_plan: (input) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const plans = yield* TransactionPlanService;
      return yield* plans.plan(agent.userId, input).pipe(mapPlanFailure);
    }),
  discard_transaction_move: (input) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const plans = yield* TransactionPlanService;
      return yield* Effect.zipWith(
        plans.discard(agent.userId, {
          team: input.team,
          move: input.move,
          decision: { decidedBy: "agent", surface: "discard_transaction_move" },
        }),
        plans.plan(agent.userId, { team: input.team }),
        (result, plan) => ({
          ...plan,
          refused: result.refused,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
        }),
      ).pipe(mapPlanFailure);
    }),
});

function mapPlanFailure<A>(
  program: Effect.Effect<A, TransactionPlanServiceError>,
): Effect.Effect<A, { code: string; message: string }, never> {
  return program.pipe(
    Effect.catch((error) => {
      switch (error._tag) {
        case "transaction_plan.facts_unavailable":
          return reject("state_unavailable", error.detail);
        case "transaction_plan.team_not_found":
          return reject(
            "team_not_found",
            "The selected team is not available to this account. List your teams and try again.",
          );
        case "transaction_plan.move_not_found":
          return reject(
            "move_not_found",
            "The selected move is not available to this account. Read the plan again and try another move.",
          );
        case "transaction_plan.run_in_progress":
          return reject(
            "run_in_progress",
            "This team's plan is running, so nothing else was sent. Read it again in a moment to see the outcome.",
          );
        case "transaction_plan.persistence_failed":
          return reject(
            "plan_unavailable",
            "The plan could not be read or stored. Try again, or start again from the first page.",
          );
      }
    }),
  );
}

function mapOfferFailure<A>(
  program: Effect.Effect<A, TransactionOffersError>,
): Effect.Effect<A, { code: string; message: string }, never> {
  return program.pipe(
    Effect.catch((error) => {
      switch (error._tag) {
        case "transaction_offers.team_not_found":
          return reject(
            "team_not_found",
            "The selected team is not available to this account. List your teams and try again.",
          );
        case "transaction_offers.connection_not_ready":
          return reject("connection_not_ready", providerSessionRefusal(error.status));
        case "transaction_offers.provider_unavailable":
          return reject("provider_unavailable", error.detail);
        case "transaction_offers.persistence_failed":
          return reject(
            "offers_unavailable",
            "The pending offers could not be read. Try again in a moment.",
          );
      }
    }),
  );
}

function reject(
  code: string,
  message: string,
): Effect.Effect<never, { code: string; message: string }, never> {
  return Effect.annotateCurrentSpan({ "app.outcome": "rejected", "error.type": code }).pipe(
    Effect.andThen(Effect.fail({ code, message })),
  );
}
