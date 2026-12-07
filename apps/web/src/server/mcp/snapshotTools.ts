import type { AuthenticatedAgent } from "@lineupgrade/backend/auth/Auth";
import { providerSessionRefusal } from "@lineupgrade/backend/connections/Connection";
import { FantasyQueries } from "@lineupgrade/backend/connections/FantasyQueries";
import { TeamId } from "@lineupgrade/backend/connections/FantasyTeam";
import {
  ProviderReadCache,
  makeProviderReadCache,
} from "@lineupgrade/backend/connections/ProviderReadCache";
import { fantasyQueryScopes } from "@lineupgrade/backend/connections/QueryScopes";
import type { PlayerRef } from "@lineupgrade/backend/connections/QueryValues";
import { TransactionOffers } from "@lineupgrade/backend/connections/TransactionOffers";
import { TransactionPlanService } from "@lineupgrade/backend/connections/TransactionPlans";
import { RequestContext } from "@lineupgrade/backend/runtime/RequestContext";
import { Cause, DateTime, Effect, Option, Record as EffectRecord, Result, Schema } from "effect";
import type { Layer } from "effect";
import { Array as EffectArray } from "effect";
import { Tool, Toolkit } from "effect/ai";

import { RequiredScope, requireMcpAgent } from "./toolAuthorization";

const ToolFailure = Schema.Struct({ code: Schema.String, message: Schema.String });

const SnapshotInput = Schema.Struct({
  team: TeamId.pipe(
    Schema.annotate({
      description: "The linked team whose morning state to read.",
    }),
  ),
});

const SnapshotFailure = Schema.Struct({
  section: Schema.NonEmptyString,
  code: Schema.NonEmptyString,
  message: Schema.NonEmptyString,
});

const SnapshotResult = Schema.Struct({
  status: Schema.Literal("ok"),
  team: TeamId,
  summary: Schema.optional(Schema.Unknown),
  league: Schema.optional(Schema.Unknown),
  roster: Schema.optional(Schema.Unknown),
  plan: Schema.optional(Schema.Unknown),
  transactions: Schema.optional(Schema.Unknown),
  offers: Schema.optional(Schema.Unknown),
  pool: Schema.optional(Schema.Unknown),
  playerStats: Schema.optional(Schema.Unknown),
  failures: Schema.Array(SnapshotFailure),
});

export const snapshotTools = Toolkit.make(
  Tool.make("get_team_snapshot", {
    description:
      "Team read: summary, league, roster, queue, offers, 25 free agents, and season stats (25 rostered). Use `get_players` (last_days/range) for recent stats/logs and `search_players` (gamesWindow) for deeper pool.",
    parameters: SnapshotInput,
    success: Schema.toCodecJson(SnapshotResult),
    failure: ToolFailure,
    dependencies: [FantasyQueries, TransactionPlanService, TransactionOffers],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.read)
    .annotate(Tool.Title, "Get team snapshot")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
);

export const snapshotToolHandlers: Layer.Layer<
  Tool.HandlersFor<Toolkit.Tools<typeof snapshotTools>>
> = snapshotTools.toLayer({
  get_team_snapshot: (input) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const queries = yield* FantasyQueries;
      const plans = yield* TransactionPlanService;
      const offers = yield* TransactionOffers;
      return yield* readSnapshot(agent.userId, input, queries, plans, offers).pipe(
        Effect.provideService(ProviderReadCache, makeProviderReadCache()),
        Effect.filterOrFail(
          (snapshot) =>
            !EffectArray.some(
              snapshot.failures,
              (failure) => failure.code === "query.connection_not_ready",
            ),
          () => ({
            code: "connection_not_ready",
            message: providerSessionRefusal("reconnect-required"),
          }),
        ),
      );
    }),
});

function readSnapshot(
  userId: AuthenticatedAgent["userId"],
  input: typeof SnapshotInput.Type,
  queries: FantasyQueries["Service"],
  plans: TransactionPlanService["Service"],
  offers: TransactionOffers["Service"],
): Effect.Effect<typeof SnapshotResult.Type, never, never> {
  return Effect.gen(function* () {
    const { summary, league, rosterWithStats, plan, transactions, pendingOffers, pool } =
      yield* Effect.all(
        {
          summary: capture("summary", () =>
            queries.getTeamSummary(userId, {
              team: input.team,
              groups: ["league", "standings", "categories", "matchup", "schedule", "roster"],
            }),
          ),
          league: capture("league", () => queries.getLeague(userId, { team: input.team })),
          rosterWithStats: capture("roster", () =>
            queries.getRosters(userId, { team: input.team, detail: "full" }),
          ).pipe(
            Effect.flatMap((rosterResult) =>
              captureRosterStats(userId, input.team, rosterResult.value, queries).pipe(
                Effect.map((playerStatsResult) => ({
                  roster: rosterResult,
                  playerStats: playerStatsResult,
                })),
              ),
            ),
          ),
          plan: capture("plan", () => plans.plan(userId, { team: input.team })),
          transactions: capture("transactions", () =>
            queries.getTransactions(userId, { team: input.team, scope: "team", limit: 20 }),
          ),
          pendingOffers: capture("offers", () =>
            offers.readPendingOffers(userId, { team: input.team }),
          ),
          pool: capture("pool", () =>
            queries.searchPlayers(userId, {
              team: input.team,
              availability: "free_agent",
              sort: "ownership",
              gamesWindow: { kind: "current" },
              limit: 25,
            }),
          ),
        },
        { concurrency: 4 },
      );

    const failures: ReadonlyArray<typeof SnapshotFailure.Type> = [
      ...summary.failures,
      ...league.failures,
      ...rosterWithStats.roster.failures,
      ...plan.failures,
      ...transactions.failures,
      ...pendingOffers.failures,
      ...pool.failures,
      ...rosterWithStats.playerStats.failures,
    ];

    return {
      status: "ok" as const,
      team: input.team,
      ...(summary.value === undefined ? {} : { summary: summary.value }),
      ...(league.value === undefined ? {} : { league: league.value }),
      ...(rosterWithStats.roster.value === undefined
        ? {}
        : { roster: rosterWithStats.roster.value }),
      ...(plan.value === undefined ? {} : { plan: plan.value }),
      ...(transactions.value === undefined ? {} : { transactions: transactions.value }),
      ...(pendingOffers.value === undefined ? {} : { offers: pendingOffers.value }),
      ...(pool.value === undefined ? {} : { pool: pool.value }),
      ...(rosterWithStats.playerStats.value === undefined
        ? {}
        : { playerStats: rosterWithStats.playerStats.value }),
      failures,
    };
  });
}

type SectionCapture = {
  readonly value: unknown;
  readonly failures: ReadonlyArray<typeof SnapshotFailure.Type>;
};

const emptyCapture: SectionCapture = { value: undefined, failures: [] };

class SnapshotSerializationError extends Schema.TaggedError<
  SnapshotSerializationError,
  { readonly brand: unique symbol }
>()("SnapshotSerializationError", {
  detail: Schema.String,
}) {}

function capture(
  section: string,
  read: () => Effect.Effect<unknown, SectionError>,
): Effect.Effect<SectionCapture, never, never> {
  return read().pipe(
    Effect.flatMap(normalizeJsonValue),
    Effect.map((value): SectionCapture => ({ value, failures: [] })),
    Effect.catchCause((cause) =>
      Effect.gen(function* () {
        const failure = Cause.findFail(cause);
        if (Result.isSuccess(failure)) {
          return {
            value: undefined,
            failures: [snapshotFailure(section, failure.success.error)],
          };
        }
        const context = yield* Effect.serviceOption(RequestContext);
        yield* Effect.logError("Snapshot section failed unexpectedly", {
          section,
          cause: Cause.pretty(cause),
        });
        return {
          value: undefined,
          failures: [
            {
              section,
              code: "internal_error",
              message: Option.isSome(context)
                ? `An internal error occurred while reading this section (ref ${context.value.requestId}).`
                : "An internal error occurred while reading this section.",
            },
          ],
        };
      }),
    ),
  );
}

function normalizeJsonValue(value: unknown): Effect.Effect<unknown, SnapshotSerializationError> {
  if (value === undefined) {
    return Effect.undefined;
  }
  return Effect.fromResult(normalizeJsonNode(value, new Set<object>()));
}

function normalizeJsonNode(
  value: unknown,
  seen: Set<object>,
): Result.Result<unknown, SnapshotSerializationError> {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return Result.succeed(value);
  }
  if (typeof value === "number") {
    return Result.succeed(Number.isFinite(value) ? value : null);
  }
  if (typeof value !== "object") {
    return Result.fail(
      SnapshotSerializationError.make({
        detail: `Unsupported ${typeof value} value in snapshot section.`,
      }),
    );
  }
  if (DateTime.isDateTime(value)) {
    return Result.succeed(DateTime.formatIso(value));
  }
  if (seen.has(value)) {
    return Result.fail(
      SnapshotSerializationError.make({
        detail: "Cyclic object in snapshot section.",
      }),
    );
  }
  seen.add(value);
  if (hasToJsonMethod(value)) {
    const converted = value.toJSON();
    if (converted === undefined) {
      seen.delete(value);
      return Result.succeed(undefined);
    }
    const normalized = normalizeJsonNode(converted, seen);
    seen.delete(value);
    return normalized;
  }
  if (EffectArray.isArray(value)) {
    const out: Array<unknown> = [];
    for (const entry of value) {
      if (entry === undefined || typeof entry === "function" || typeof entry === "symbol") {
        out.push(null);
        continue;
      }
      const normalized = normalizeJsonNode(entry, seen);
      if (Result.isFailure(normalized)) {
        seen.delete(value);
        return normalized;
      }
      out.push(normalized.success === undefined ? null : normalized.success);
    }
    seen.delete(value);
    return Result.succeed(out);
  }
  const out: Record<string, unknown> = {};
  const record: Readonly<Record<string, unknown>> = { ...value };
  for (const [key, entry] of EffectRecord.toEntries(record)) {
    if (entry === undefined || typeof entry === "function" || typeof entry === "symbol") {
      continue;
    }
    const normalized = normalizeJsonNode(entry, seen);
    if (Result.isFailure(normalized)) {
      seen.delete(value);
      return normalized;
    }
    if (normalized.success !== undefined) {
      out[key] = normalized.success;
    }
  }
  seen.delete(value);
  return Result.succeed(out);
}

function hasToJsonMethod(value: object): value is { readonly toJSON: () => unknown } {
  return "toJSON" in value && typeof value.toJSON === "function";
}

function captureRosterStats(
  userId: AuthenticatedAgent["userId"],
  team: TeamId,
  roster: unknown,
  queries: FantasyQueries["Service"],
): Effect.Effect<SectionCapture, never, never> {
  if (!isRoster(roster)) {
    return Effect.succeed(emptyCapture);
  }
  const players = EffectArray.map(roster.players, (player) => player.player);
  if (players.length === 0) {
    return Effect.succeed(emptyCapture);
  }
  const truncationFailure: ReadonlyArray<typeof SnapshotFailure.Type> =
    players.length > 25
      ? [
          {
            section: "playerStats",
            code: "truncated",
            message: "Only the first 25 roster players were included in playerStats.",
          },
        ]
      : [];
  return capture("playerStats", () =>
    queries.getPlayers(userId, {
      team,
      players: players.slice(0, 25),
      groups: ["identity", "availability", "actual_stats", "scoring_context"],
    }),
  ).pipe(
    Effect.map((result) => ({
      value: result.value,
      failures: [...truncationFailure, ...result.failures],
    })),
  );
}

function isRoster(value: unknown): value is {
  readonly status: "ok";
  readonly players: ReadonlyArray<{ readonly player: PlayerRef }>;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    value.status === "ok" &&
    "players" in value &&
    EffectArray.isArray(value.players)
  );
}

function snapshotFailure(section: string, error: SectionError): typeof SnapshotFailure.Type {
  return {
    section,
    code: error._tag,
    message: typeof error.detail === "string" ? error.detail : "The section could not be read.",
  };
}

type SectionError = { readonly _tag: string; readonly detail?: unknown };
