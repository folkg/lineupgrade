import {
  Array as EffectArray,
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Result,
  Schema,
} from "effect";

import { ProviderRequestFailed } from "./Provider.ts";
import type {
  Provider,
  ProviderAvailableDraftPick,
  ProviderDraftPick,
  ProviderGamesPlayedUsage,
  ProviderLeagueGame,
  ProviderLeagueRoster,
  ProviderLeagueSettings,
  ProviderLeagueTeam,
  ProviderMatchup,
  ProviderPendingTrade,
  ProviderPlayerDetail,
  ProviderPlayerGameLogEntry,
  ProviderPlayerPeriod,
  ProviderPlayerSearchResult,
  ProviderPlayerWeekFact,
  ProviderPlayerWeekOpponent,
  ProviderQueryPort,
  ProviderReadFailure,
  ProviderRoster,
  ProviderRosterSchedule,
  ProviderStandings,
  ProviderTransaction,
} from "./Provider.ts";

export class ProviderReadCache extends Context.Service<ProviderReadCache, ProviderReadCacheShape>()(
  "@lineupgrade/backend/contexts/connections/ProviderReadCache",
) {}

export type ProviderReadCacheShape = {
  readonly wrap: (provider: Provider, scope: string) => Provider;
};

export function makeProviderReadCache(): ProviderReadCacheShape {
  const gamesPlayed = new Map<string, CacheEntry<ProviderGamesPlayedUsage>>();
  const leagues = new Map<string, CacheEntry<ProviderLeagueSettings>>();
  const rosters = new Map<string, CacheEntry<ProviderRoster>>();
  const leagueRosters = new Map<string, CacheEntry<ReadonlyArray<ProviderLeagueRoster>>>();
  const rosterSchedules = new Map<string, CacheEntry<ProviderRosterSchedule>>();
  const leagueGames = new Map<string, CacheEntry<ReadonlyArray<ProviderLeagueGame>>>();
  const playerDetails = new Map<string, CacheEntry<ReadonlyArray<ProviderPlayerDetail>>>();
  const playerWeeks = new Map<string, CacheEntry<ReadonlyArray<ProviderPlayerWeekFact>>>();
  const playerWeekOpponents = new Map<
    string,
    CacheEntry<ReadonlyArray<ProviderPlayerWeekOpponent>>
  >();
  const playerHistory = new Map<string, CacheEntry<ReadonlyArray<ProviderPlayerPeriod>>>();
  const playerGameLogs = new Map<string, CacheEntry<ProviderPlayerGameLogEntry>>();
  const searches = new Map<string, CacheEntry<ProviderPlayerSearchResult>>();
  const matchups = new Map<string, CacheEntry<ReadonlyArray<ProviderMatchup>>>();
  const transactions = new Map<string, CacheEntry<ReadonlyArray<ProviderTransaction>>>();
  const completedTrades = new Map<string, CacheEntry<ReadonlyArray<ProviderTransaction>>>();
  const pendingTrades = new Map<string, CacheEntry<ReadonlyArray<ProviderPendingTrade>>>();
  const draftResults = new Map<string, CacheEntry<ReadonlyArray<ProviderDraftPick>>>();
  const availableDraftPicks = new Map<
    string,
    CacheEntry<ReadonlyArray<ProviderAvailableDraftPick>>
  >();
  const standings = new Map<string, CacheEntry<ProviderStandings>>();
  const leagueTeams = new Map<string, CacheEntry<ReadonlyArray<ProviderLeagueTeam>>>();

  return {
    wrap: (provider, scope) => {
      const key = (input: { readonly session?: unknown }): Effect.Effect<string> =>
        readKey(scope, input);
      const readLeagueGames = provider.readLeagueGames;
      const readPlayerGameLogs = provider.readPlayerGameLogs;
      const cachedQueries: ProviderQueryPort = {
        readGamesPlayed: (input) =>
          cached(gamesPlayed, key(input), provider.readGamesPlayed(input)),
        readLeague: (input) => cached(leagues, key(input), provider.readLeague(input)),
        readRoster: (input) => cached(rosters, key(input), provider.readRoster(input)),
        readLeagueRosters: (input) =>
          cached(leagueRosters, key(input), provider.readLeagueRosters(input)),
        readRosterSchedule: (input) =>
          cached(rosterSchedules, key(input), provider.readRosterSchedule(input)),
        ...(readLeagueGames === undefined
          ? {}
          : {
              readLeagueGames: (input) => cached(leagueGames, key(input), readLeagueGames(input)),
            }),
        readPlayerDetails: (input) =>
          cached(playerDetails, key(input), provider.readPlayerDetails(input)),
        readPlayerWeeks: (input) =>
          cached(playerWeeks, key(input), provider.readPlayerWeeks(input)),
        readPlayerWeekOpponents: (input) =>
          cached(playerWeekOpponents, key(input), provider.readPlayerWeekOpponents(input)),
        readPlayerHistory: (input) =>
          cached(playerHistory, key(input), provider.readPlayerHistory(input)),
        ...(readPlayerGameLogs === undefined
          ? {}
          : {
              readPlayerGameLogs: (input) =>
                cachedPlayerGameLogs(playerGameLogs, scope, input, readPlayerGameLogs),
            }),
        searchPlayers: (input) => cached(searches, key(input), provider.searchPlayers(input)),
        readMatchups: (input) => cached(matchups, key(input), provider.readMatchups(input)),
        readTransactions: (input) =>
          cached(transactions, key(input), provider.readTransactions(input)),
        readCompletedTrades: (input) =>
          cached(completedTrades, key(input), provider.readCompletedTrades(input)),
        readPendingTrades: (input) =>
          cached(pendingTrades, key(input), provider.readPendingTrades(input)),
        readDraftResults: (input) =>
          cached(draftResults, key(input), provider.readDraftResults(input)),
        readAvailableDraftPicks: (input) =>
          cached(availableDraftPicks, key(input), provider.readAvailableDraftPicks(input)),
        readStandings: (input) => cached(standings, key(input), provider.readStandings(input)),
        readLeagueTeams: (input) =>
          cached(leagueTeams, key(input), provider.readLeagueTeams(input)),
      };
      return {
        ...provider,
        ...cachedQueries,
      };
    },
  };
}

const json = Schema.fromJsonString(Schema.Unknown);

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).toSorted(([left], [right]) => left.localeCompare(right));
    const normalized: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of entries) {
      if (entryValue !== undefined) {
        normalized[entryKey] = canonicalizeValue(entryValue);
      }
    }
    return normalized;
  }
  return value;
}

function readKey(scope: string, input: Readonly<Record<string, unknown>>): Effect.Effect<string> {
  const { session: _session, ...rest } = input;
  void _session;
  return Schema.encodeEffect(json)(canonicalizeValue(rest)).pipe(
    Effect.orDie,
    Effect.map((encoded) => `${scope}:${encoded}`),
  );
}

function cached<A>(
  entries: Map<string, CacheEntry<A>>,
  key: Effect.Effect<string>,
  read: Effect.Effect<A, ProviderReadFailure>,
): Effect.Effect<A, ProviderReadFailure> {
  return Effect.gen(function* () {
    const cacheKey = yield* key;
    const existing = entries.get(cacheKey);
    if (existing !== undefined) {
      if (existing._tag === "pending") {
        return yield* Deferred.await(existing.deferred);
      }
      return existing._tag === "ok" ? existing.value : yield* existing.error;
    }
    const deferred = Deferred.makeUnsafe<A, ProviderReadFailure>();
    entries.set(cacheKey, { _tag: "pending", deferred });
    return yield* Effect.uninterruptibleMask((restore) =>
      restore(read).pipe(
        Effect.exit,
        Effect.flatMap((exit) => {
          if (Exit.isSuccess(exit)) {
            entries.set(cacheKey, { _tag: "ok", value: exit.value });
            Deferred.doneUnsafe(deferred, exit);
            return Effect.succeed(exit.value);
          }
          const failure = Cause.findFail(exit.cause);
          if (
            Result.isSuccess(failure) &&
            !Cause.hasDies(exit.cause) &&
            !Cause.hasInterrupts(exit.cause) &&
            failure.success.error._tag !== "provider.request_failed"
          ) {
            entries.set(cacheKey, { _tag: "error", error: failure.success.error });
            Deferred.doneUnsafe(deferred, exit);
            return Effect.fail(failure.success.error);
          }
          entries.delete(cacheKey);
          Deferred.doneUnsafe(deferred, exit);
          return Effect.failCause(exit.cause);
        }),
      ),
    );
  });
}

type CacheEntry<A> =
  | { readonly _tag: "pending"; readonly deferred: Deferred.Deferred<A, ProviderReadFailure> }
  | { readonly _tag: "ok"; readonly value: A }
  | { readonly _tag: "error"; readonly error: ProviderReadFailure };

function cachedPlayerGameLogs(
  entries: Map<string, CacheEntry<ProviderPlayerGameLogEntry>>,
  scope: string,
  input: Parameters<NonNullable<ProviderQueryPort["readPlayerGameLogs"]>>[0],
  read: NonNullable<ProviderQueryPort["readPlayerGameLogs"]>,
): Effect.Effect<ReadonlyArray<ProviderPlayerGameLogEntry>, ProviderReadFailure> {
  return Effect.gen(function* () {
    const requested = input.providerPlayerKeys;
    if (requested.length === 0) {
      return [];
    }
    const keyFor = (playerKey: string): Effect.Effect<string> =>
      readKey(scope, {
        provider: input.provider,
        providerLeagueKey: input.providerLeagueKey,
        providerPlayerKey: playerKey,
      });
    const uniqueKeys = [...new Set(requested)];
    const cacheKeys = new Map<string, string>();
    for (const playerKey of uniqueKeys) {
      const cacheKey = yield* keyFor(playerKey);
      cacheKeys.set(playerKey, cacheKey);
    }

    const toFetch: Array<string> = [];
    const pendingOwned: Array<{
      readonly playerKey: string;
      readonly cacheKey: string;
      readonly deferred: Deferred.Deferred<ProviderPlayerGameLogEntry, ProviderReadFailure>;
    }> = [];
    const pendingWait: Array<{
      readonly playerKey: string;
      readonly deferred: Deferred.Deferred<ProviderPlayerGameLogEntry, ProviderReadFailure>;
    }> = [];
    const resolved = new Map<string, ProviderPlayerGameLogEntry>();

    for (const playerKey of uniqueKeys) {
      const cacheKey = cacheKeys.get(playerKey);
      if (cacheKey === undefined) {
        continue;
      }
      const existing = entries.get(cacheKey);
      if (existing === undefined) {
        const deferred = Deferred.makeUnsafe<ProviderPlayerGameLogEntry, ProviderReadFailure>();
        entries.set(cacheKey, { _tag: "pending", deferred });
        toFetch.push(playerKey);
        pendingOwned.push({ playerKey, cacheKey, deferred });
      } else if (existing._tag === "pending") {
        pendingWait.push({ playerKey, deferred: existing.deferred });
      } else if (existing._tag === "ok") {
        resolved.set(playerKey, existing.value);
      } else {
        return yield* existing.error;
      }
    }

    if (toFetch.length > 0) {
      yield* Effect.uninterruptibleMask((restore) =>
        restore(read({ ...input, providerPlayerKeys: toFetch })).pipe(
          Effect.exit,
          Effect.flatMap((exit) => {
            if (Exit.isSuccess(exit)) {
              const byKey = new Map(
                EffectArray.map(exit.value, (entry) => [entry.providerPlayerKey, entry] as const),
              );
              for (const owned of pendingOwned) {
                const entry = byKey.get(owned.playerKey);
                if (entry === undefined) {
                  entries.delete(owned.cacheKey);
                  Deferred.doneUnsafe(
                    owned.deferred,
                    Exit.fail(ProviderRequestFailed.make({ operation: "read_player_game_log" })),
                  );
                } else {
                  resolved.set(owned.playerKey, entry);
                  if (
                    entry.status === "failed" &&
                    entry.failure._tag === "provider.request_failed"
                  ) {
                    entries.delete(owned.cacheKey);
                  } else {
                    entries.set(owned.cacheKey, { _tag: "ok", value: entry });
                  }
                  Deferred.doneUnsafe(owned.deferred, Exit.succeed(entry));
                }
              }
              return Effect.void;
            }
            const failure = Cause.findFail(exit.cause);
            const deterministic =
              Result.isSuccess(failure) &&
              !Cause.hasDies(exit.cause) &&
              !Cause.hasInterrupts(exit.cause) &&
              failure.success.error._tag !== "provider.request_failed";
            const failedExit = Exit.failCause(exit.cause);
            for (const owned of pendingOwned) {
              if (deterministic) {
                entries.set(owned.cacheKey, { _tag: "error", error: failure.success.error });
              } else {
                entries.delete(owned.cacheKey);
              }
              Deferred.doneUnsafe(owned.deferred, failedExit);
            }
            return Effect.failCause(exit.cause);
          }),
        ),
      );
    }

    for (const waiter of pendingWait) {
      const waited = yield* Deferred.await(waiter.deferred);
      resolved.set(waiter.playerKey, waited);
    }

    return EffectArray.flatMap(requested, (playerKey) => {
      const entry = resolved.get(playerKey);
      return entry === undefined ? [] : [entry];
    });
  });
}
