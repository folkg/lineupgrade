import * as Yahoo from "@lineupgrade/yahoo-sdk";
import {
  Context,
  Deferred,
  Effect,
  Layer,
  Option,
  Ref,
  Schedule,
  Schema,
  Tracer,
  Array as EffectArray,
  Option as EffectOption,
} from "effect";
import { dual } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  ProviderPeriodMismatch,
  ProviderRequestFailed,
  ProviderResponseInvalid,
  ProviderRosterCoverage,
  ProviderSessionRejected,
} from "#contexts/connections/Provider.ts";
import type {
  PlayerWeekOpponent,
  ProviderFailure,
  ProviderLeagueGame,
  ProviderLeaguePlayerSearch,
  ProviderPlayerGameLog,
  ProviderPlayerGameLogEntry,
  ProviderLeagueRoster,
  ProviderLeagueTeam,
  ProviderOperation,
  ProviderPlayerDetail,
  ProviderPlayerSearchInput,
  ProviderPlayerSearchResult,
  ProviderPlayerSearchSort,
  ProviderPlayerStatus,
  ProviderReadFailure,
  ProviderRoster,
  ProviderRosterPlayer,
  ProviderRosterSlot,
  ProviderStanding,
  ProviderStandings,
  ProviderSchedulePlayer,
  ProviderStartingLineup,
  ProviderStatBasis,
  ProviderTradeProposalResult,
  ProviderTransactionTrend,
  ProviderWriteResult,
  RecentFormWindow,
} from "#contexts/connections/Provider.ts";
import { describeStatWindow } from "#contexts/connections/StatWindow.ts";
import type { PublicInternet } from "#runtime/PublicInternet.ts";

import { yahooReadDeadlineMillis } from "./YahooLimits.ts";
import { yahooCapabilities, yahooPlayerStatus } from "./YahooLineup.ts";

export type {
  YahooDraftPick,
  YahooGamesPlayed,
  YahooLeagueSettings,
  YahooMatchup,
  YahooPendingTrade,
  YahooPercentCut,
  YahooPlayerDetail,
  YahooPlayerRank,
  YahooTransaction,
  YahooTransactionPick,
  YahooTransactionPlayer,
  YahooTransactionTeam,
} from "@lineupgrade/yahoo-sdk";

const maximumDetailPlayers = 25;

export const yahooSdkContext = (
  internet: PublicInternet["Service"],
): Effect.Effect<Context.Context<HttpClient.HttpClient | Yahoo.Protocol>, never> =>
  Effect.scoped(
    Layer.build(
      Layer.mergeAll(
        Layer.succeed(HttpClient.HttpClient)(yahooSdkHttpClient(internet)),
        Yahoo.YahooProtocol,
      ),
    ),
  ).pipe(Effect.orDie);

export const readLeagueThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<Yahoo.YahooLeagueSettings, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<Yahoo.YahooLeagueSettings, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<Yahoo.YahooLeagueSettings, ProviderReadFailure> =>
    runReadThroughSdk(context, operation, cookie, Yahoo.leagues.settings({ leagueKey })),
);

export const readStandingsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ProviderStandings, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<ProviderStandings, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<ProviderStandings, ProviderReadFailure> =>
    Effect.gen(function* () {
      const standings = yield* runReadThroughSdk(
        context,
        operation,
        cookie,
        Yahoo.leagues.standings({ leagueKey }),
      );
      return providerStandingsOf(standings);
    }),
);

export const readMatchupsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    week: number,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<Yahoo.YahooMatchup>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    week: number,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooMatchup>, ProviderReadFailure>;
} = dual(
  5,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    week: number,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooMatchup>, ProviderReadFailure> =>
    runReadThroughSdk(context, operation, cookie, Yahoo.matchups.week({ leagueKey, week })),
);

export type YahooStatcloudMatchupScores = Yahoo.YahooStatcloudMatchupScores;

export const readStatcloudMatchupScoresThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly week: number;
      readonly teamKey: string;
      readonly includeOtherMatchups?: boolean;
    },
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<Yahoo.YahooStatcloudMatchupScores, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly week: number;
      readonly teamKey: string;
      readonly includeOtherMatchups?: boolean;
    },
  ): Effect.Effect<Yahoo.YahooStatcloudMatchupScores, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly week: number;
      readonly teamKey: string;
      readonly includeOtherMatchups?: boolean;
    },
  ): Effect.Effect<Yahoo.YahooStatcloudMatchupScores, ProviderReadFailure> =>
    runReadThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.statcloud.matchupScores({
        leagueKey: input.leagueKey,
        week: input.week,
        teamKey: input.teamKey,
        ...(input.includeOtherMatchups === undefined
          ? {}
          : { includeOtherMatchups: input.includeOtherMatchups }),
      }),
    ),
);

export const readTransactionsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly teamKey: string | undefined;
      readonly limit: number;
      readonly offset: number;
      readonly type?: Yahoo.TransactionTypeFilter;
    },
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<Yahoo.YahooTransaction>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly teamKey: string | undefined;
      readonly limit: number;
      readonly offset: number;
      readonly type?: Yahoo.TransactionTypeFilter;
    },
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooTransaction>, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly teamKey: string | undefined;
      readonly limit: number;
      readonly offset: number;
      readonly type?: Yahoo.TransactionTypeFilter;
    },
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooTransaction>, ProviderReadFailure> =>
    runReadThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.transactions.list({
        leagueKey: input.leagueKey,
        limit: input.limit,
        ...(input.teamKey === undefined || input.teamKey === "" ? {} : { teamKey: input.teamKey }),
        ...(input.offset === 0 ? {} : { offset: input.offset }),
        ...(input.type === undefined ? {} : { type: input.type }),
      }),
    ),
);

export const readPendingTradesThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKey: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<Yahoo.YahooPendingTrade>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKey: string,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooPendingTrade>, ProviderReadFailure>;
} = dual(
  5,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKey: string,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooPendingTrade>, ProviderReadFailure> =>
    runReadThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.transactions.pendingTrades({ leagueKey, teamKey }),
    ),
);

export const readDraftResultsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<Yahoo.YahooDraftPick>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooDraftPick>, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooDraftPick>, ProviderReadFailure> =>
    runReadThroughSdk(context, operation, cookie, Yahoo.draft.results({ leagueKey })),
);

export const readAvailableDraftPicksThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKeys: ReadonlyArray<string>,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<Yahoo.YahooAvailableDraftPick>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKeys: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooAvailableDraftPick>, ProviderReadFailure>;
} = dual(
  5,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKeys: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooAvailableDraftPick>, ProviderReadFailure> =>
    runReadThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.leagues.availableDraftPicks({ leagueKey, teamKeys }),
    ),
);

export const readLeagueTeamsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<ProviderLeagueTeam>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<ReadonlyArray<ProviderLeagueTeam>, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<ReadonlyArray<ProviderLeagueTeam>, ProviderReadFailure> =>
    Effect.gen(function* () {
      const teams = yield* runReadThroughSdk(
        context,
        operation,
        cookie,
        Yahoo.teams.list({ leagueKey }),
      );
      return EffectArray.map(teams, providerLeagueTeamOf);
    }),
);

export const readTeamGamesPlayedThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKey: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<Yahoo.YahooGamesPlayed>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKey: string,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooGamesPlayed>, ProviderReadFailure>;
} = dual(
  5,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    teamKey: string,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooGamesPlayed>, ProviderReadFailure> =>
    runReadThroughSdk(context, operation, cookie, Yahoo.teams.gamesPlayed({ leagueKey, teamKey })),
);

export const readRosterThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    teamKey: string,
    coverage: ProviderRosterCoverage | undefined,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ProviderRoster, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    teamKey: string,
    coverage: ProviderRosterCoverage | undefined,
  ): Effect.Effect<ProviderRoster, ProviderReadFailure>;
} = dual(
  5,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    teamKey: string,
    coverage: ProviderRosterCoverage | undefined,
  ): Effect.Effect<ProviderRoster, ProviderReadFailure> =>
    Effect.gen(function* () {
      const roster = yield* runReadThroughSdk(
        context,
        operation,
        cookie,
        Yahoo.rosters.forTeam({ teamKey, ...(coverage === undefined ? {} : { coverage }) }),
      ).pipe(Effect.mapError((failure) => rosterFailureOf(operation, coverage, failure)));
      return providerRosterOf(teamKey, roster);
    }),
);

export const readLeagueGamesThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    week: number,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<ProviderLeagueGame>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    week: number,
  ): Effect.Effect<ReadonlyArray<ProviderLeagueGame>, ProviderReadFailure>;
} = dual(
  5,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    week: number,
  ): Effect.Effect<ReadonlyArray<ProviderLeagueGame>, ProviderReadFailure> =>
    Effect.gen(function* () {
      const games = yield* runReadThroughSdk(
        context,
        operation,
        cookie,
        Yahoo.mobile.games({ league: leagueKey, week }),
      );
      return EffectArray.flatMap(games, (game) => {
        const date = game.startDate;
        if (game.week !== week || date === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
          return [];
        }
        return [
          {
            id: game.gameId,
            date,
            week: game.week,
            home: { abbreviation: game.homeTeam.abbreviation, name: game.homeTeam.displayName },
            away: { abbreviation: game.awayTeam.abbreviation, name: game.awayTeam.displayName },
          },
        ];
      });
    }),
);

export const readRosterScheduleThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    teamKey: string,
    coverage: ProviderRosterCoverage,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<ProviderSchedulePlayer>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    teamKey: string,
    coverage: ProviderRosterCoverage,
  ): Effect.Effect<ReadonlyArray<ProviderSchedulePlayer>, ProviderReadFailure>;
} = dual(
  5,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    teamKey: string,
    coverage: ProviderRosterCoverage,
  ): Effect.Effect<ReadonlyArray<ProviderSchedulePlayer>, ProviderReadFailure> =>
    Effect.gen(function* () {
      const roster = yield* runReadThroughSdk(
        context,
        operation,
        cookie,
        Yahoo.rosters.forTeam({ teamKey, coverage }),
      );
      return EffectArray.map(roster.players, (player) =>
        providerSchedulePlayerOf(player, coverage),
      );
    }),
);

function providerSchedulePlayerOf(
  player: Yahoo.YahooRosterPlayer,
  coverage: ProviderRosterCoverage,
): ProviderSchedulePlayer {
  const opponent = scheduledOpponent(player.opponent);
  return {
    providerPlayerKey: player.playerKey,
    name: player.name,
    proTeamKey: player.proTeamKey,
    proTeamAbbreviation: player.proTeamAbbreviation,
    games:
      opponent === undefined
        ? []
        : [{ date: coverage.type === "date" ? coverage.date : undefined, ...opponent }],
  };
}

export const readLeagueRostersThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<ProviderLeagueRoster>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<ReadonlyArray<ProviderLeagueRoster>, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
  ): Effect.Effect<ReadonlyArray<ProviderLeagueRoster>, ProviderReadFailure> =>
    Effect.gen(function* () {
      const rosters = yield* runReadThroughSdk(
        context,
        operation,
        cookie,
        Yahoo.rosters.forLeague({ leagueKey }),
      );
      return EffectArray.map(rosters.teams, (team) => ({
        providerTeamKey: team.teamKey,
        providerLeagueKey: rosters.leagueKey,
        name: team.name,
        coverage: rosters.coverage,
        players: EffectArray.map(team.players, providerRosterPlayerOf),
      }));
    }),
);

const mobileGameLogConcurrency = 4;

const mobileGameLogRetry = Yahoo.Retry.policy({
  while: (error) =>
    Yahoo.Retry.isTransient(error) ||
    (typeof error === "object" &&
      error !== null &&
      "_tag" in error &&
      error._tag === "Unauthorized"),
  schedule: Schedule.recurs(1),
});

export const readPlayerGameLogsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    playerKeys: ReadonlyArray<string>,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<ProviderPlayerGameLogEntry>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    playerKeys: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<ProviderPlayerGameLogEntry>, ProviderReadFailure>;
} = dual(
  5,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    leagueKey: string,
    playerKeys: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<ProviderPlayerGameLogEntry>, ProviderReadFailure> =>
    Effect.gen(function* () {
      const uniqueKeys = [...new Set(playerKeys)];
      if (uniqueKeys.length === 0) {
        return [];
      }
      const session = yield* Yahoo.makeSession(cookie).pipe(
        Effect.mapError(() => ProviderSessionRejected.make({ operation })),
      );
      const sharedProbe = yield* Ref.make<Deferred.Deferred<SessionProbeOutcome> | undefined>(
        undefined,
      );
      const probeOnce = (triggerStatus: number | undefined): Effect.Effect<SessionProbeOutcome> =>
        Effect.gen(function* () {
          const fresh = yield* Deferred.make<SessionProbeOutcome>();
          const existing = yield* Ref.modify(sharedProbe, (current) =>
            current === undefined ? [undefined, fresh] : [current, current],
          );
          if (existing !== undefined) {
            return yield* Deferred.await(existing);
          }
          const outcome = yield* probeSession(context, session, triggerStatus);
          yield* Deferred.succeed(fresh, outcome);
          return outcome;
        });

      const byKey = new Map<string, ProviderPlayerGameLogEntry>();
      const rawEntries = yield* Effect.forEach(
        uniqueKeys,
        (playerKey) =>
          Yahoo.mobile.playerGameLog({ leagueKey, playerKey }).pipe(
            mobileGameLogRetry,
            Effect.provideContext(Context.add(context, Yahoo.Credentials, Effect.succeed(session))),
            Effect.provideService(Tracer.DisablePropagation, true),
            Effect.map(
              (log) =>
                ({
                  providerPlayerKey: playerKey,
                  status: "ok" as const,
                  gameLog: providerPlayerGameLogOf(log),
                  liveSessionAuthRejected: false,
                }) as const,
            ),
            Effect.catch((error) =>
              Effect.gen(function* () {
                if (error._tag === "Unauthorized" || error._tag === "Forbidden") {
                  const outcome = yield* probeOnce(error.status);
                  if (outcome === "session_rejected") {
                    return yield* ProviderSessionRejected.make({
                      operation,
                      ...(error.status === undefined ? {} : { status: error.status }),
                      ...(error.structured ? { detail: error.message } : {}),
                    });
                  }
                  return {
                    providerPlayerKey: playerKey,
                    status: "failed" as const,
                    liveSessionAuthRejected: outcome === "session_alive",
                    failure: ProviderRequestFailed.make({
                      operation,
                      ...(error.status === undefined ? {} : { status: error.status }),
                    }),
                  };
                }
                const failure =
                  error._tag === "YahooCoverageMismatch"
                    ? periodMismatchOf(operation, error)
                    : error._tag === "TooManyRequests"
                      ? ProviderRequestFailed.make({
                          operation,
                          status: error.status ?? 429,
                          detail:
                            "Yahoo rate-limited game-log requests. Request game_log only for shortlisted players and retry shortly.",
                        })
                      : providerFailureOf(operation, error);
                if (failure._tag === "provider.session_rejected") {
                  return yield* failure;
                }
                return {
                  providerPlayerKey: playerKey,
                  status: "failed" as const,
                  liveSessionAuthRejected: false,
                  failure,
                };
              }),
            ),
          ),
        { concurrency: mobileGameLogConcurrency },
      );
      const allLiveAuthRejected =
        rawEntries.length > 0 &&
        EffectArray.every(
          rawEntries,
          (entry) => entry.status === "failed" && entry.liveSessionAuthRejected,
        );
      for (const entry of rawEntries) {
        if (entry.status === "ok") {
          byKey.set(entry.providerPlayerKey, {
            providerPlayerKey: entry.providerPlayerKey,
            status: "ok",
            gameLog: entry.gameLog,
          });
        } else if (
          entry.liveSessionAuthRejected &&
          entry.failure._tag === "provider.request_failed"
        ) {
          byKey.set(entry.providerPlayerKey, {
            providerPlayerKey: entry.providerPlayerKey,
            status: "failed",
            failure: ProviderRequestFailed.make({
              operation: entry.failure.operation,
              ...(entry.failure.status === undefined ? {} : { status: entry.failure.status }),
              detail: allLiveAuthRejected
                ? "Yahoo rejected game-log access for this private league even though your main Yahoo session is active. Reconnect Yahoo in Lineupgrade to refresh game logs, or use actual_stats with a recent window."
                : "Yahoo temporarily rejected some game-log requests. Request game_log only for shortlisted players and retry shortly.",
            }),
          });
        } else {
          byKey.set(entry.providerPlayerKey, {
            providerPlayerKey: entry.providerPlayerKey,
            status: "failed",
            failure: entry.failure,
          });
        }
      }
      return EffectArray.flatMap(playerKeys, (playerKey) => {
        const entry = byKey.get(playerKey);
        return entry === undefined ? [] : [entry];
      });
    }),
);

const graphiteGameLogRetry = Yahoo.Retry.policy({
  while: Yahoo.Retry.isTransient,
  schedule: Schedule.recurs(1),
});

export const readPublicPlayerGameLogsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    sport: Yahoo.YahooGameKey,
    playerKeys: ReadonlyArray<string>,
    season?: number,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<ProviderPlayerGameLogEntry>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    sport: Yahoo.YahooGameKey,
    playerKeys: ReadonlyArray<string>,
    season?: number,
  ): Effect.Effect<ReadonlyArray<ProviderPlayerGameLogEntry>, ProviderReadFailure>;
} = dual(
  (args) => args.length >= 5 && typeof args[1] === "string",
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    sport: Yahoo.YahooGameKey,
    playerKeys: ReadonlyArray<string>,
    season?: number,
  ): Effect.Effect<ReadonlyArray<ProviderPlayerGameLogEntry>, ProviderReadFailure> =>
    Effect.gen(function* () {
      const uniqueKeys = [...new Set(playerKeys)];
      if (uniqueKeys.length === 0) {
        return [];
      }
      const session = yield* Yahoo.makeSession(cookie).pipe(
        Effect.mapError(() => ProviderSessionRejected.make({ operation })),
      );
      const byKey = new Map<string, ProviderPlayerGameLogEntry>();
      const entries = yield* Effect.forEach(
        uniqueKeys,
        (playerKey) => {
          const numericId = playerKey.slice(playerKey.lastIndexOf(".p.") + 3);
          const playerId = `${sport}.p.${numericId}`;
          return Yahoo.schedule
            .playerGameLog({
              sport,
              playerId,
              ...(season === undefined ? {} : { season }),
            })
            .pipe(
              graphiteGameLogRetry,
              Effect.provideContext(
                Context.add(context, Yahoo.Credentials, Effect.succeed(session)),
              ),
              Effect.provideService(Tracer.DisablePropagation, true),
              Effect.map((log): ProviderPlayerGameLogEntry => ({
                providerPlayerKey: playerKey,
                status: "ok",
                gameLog: providerPlayerGameLogOf(log),
              })),
              Effect.catch((error) => {
                const failure =
                  error._tag === "TooManyRequests"
                    ? ProviderRequestFailed.make({
                        operation,
                        status: error.status ?? 429,
                        detail:
                          "Yahoo rate-limited game-log requests. Request game_log only for shortlisted players and retry shortly.",
                      })
                    : error._tag === "Unauthorized" || error._tag === "Forbidden"
                      ? ProviderRequestFailed.make({
                          operation,
                          ...(error.status === undefined ? {} : { status: error.status }),
                        })
                      : error._tag === "YahooCoverageMismatch"
                        ? periodMismatchOf(operation, error)
                        : providerFailureOf(operation, error);
                if (failure._tag === "provider.session_rejected") {
                  return Effect.succeed<ProviderPlayerGameLogEntry>({
                    providerPlayerKey: playerKey,
                    status: "failed",
                    failure: ProviderRequestFailed.make({
                      operation,
                      ...(failure.status === undefined ? {} : { status: failure.status }),
                    }),
                  });
                }
                return Effect.succeed<ProviderPlayerGameLogEntry>({
                  providerPlayerKey: playerKey,
                  status: "failed",
                  failure,
                });
              }),
            );
        },
        { concurrency: mobileGameLogConcurrency },
      );
      for (const entry of entries) {
        byKey.set(entry.providerPlayerKey, entry);
      }
      return EffectArray.flatMap(playerKeys, (playerKey) => {
        const entry = byKey.get(playerKey);
        return entry === undefined ? [] : [entry];
      });
    }),
);

function providerPlayerGameLogOf(log: Yahoo.YahooPlayerGameLog): ProviderPlayerGameLog {
  return {
    headers: EffectArray.map(log.headers, (header) => ({
      value: header.value,
      format: header.format,
    })),
    games: EffectArray.map(log.games, (game) => ({
      date: game.date,
      opponent: game.opponentAbbr,
      cells: EffectArray.map(game.cells, (cell) => ({
        value: cell.value,
        format: cell.format,
      })),
    })),
  };
}

export const readPlayerDetailsRawThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: Yahoo.players.DetailsRequest,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<Yahoo.YahooPlayerDetail>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: Yahoo.players.DetailsRequest,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooPlayerDetail>, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: Yahoo.players.DetailsRequest,
  ): Effect.Effect<ReadonlyArray<Yahoo.YahooPlayerDetail>, ProviderReadFailure> =>
    runReadThroughSdk(context, operation, cookie, Yahoo.players.details(input)),
);

export const readPlayerDetailsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly playerKeys: ReadonlyArray<string>;
      readonly stats: Yahoo.YahooStatQuery;
    },
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<ProviderPlayerDetail>, ProviderReadFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly playerKeys: ReadonlyArray<string>;
      readonly stats: Yahoo.YahooStatQuery;
    },
  ): Effect.Effect<ReadonlyArray<ProviderPlayerDetail>, ProviderReadFailure>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly playerKeys: ReadonlyArray<string>;
      readonly stats: Yahoo.YahooStatQuery;
    },
  ): Effect.Effect<ReadonlyArray<ProviderPlayerDetail>, ProviderReadFailure> =>
    Effect.gen(function* () {
      const details = yield* readPlayerDetailsRawThroughSdk(context, operation, cookie, {
        leagueKey: input.leagueKey,
        playerKeys: input.playerKeys,
        stats: input.stats,
      });
      return EffectArray.map(details, (player) => providerPlayerDetailOf(player, input.stats));
    }),
);

export const validateSessionThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<void, ProviderFailure>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
  ): Effect.Effect<void, ProviderFailure>;
} = dual(
  3,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
  ): Effect.Effect<void, ProviderFailure> =>
    Effect.gen(function* () {
      const session = yield* Yahoo.makeSession(cookie).pipe(
        Effect.mapError(() => ProviderSessionRejected.make({ operation })),
      );
      yield* Yahoo.session.validate({}).pipe(
        Yahoo.Retry.none,
        Effect.provideContext(Context.add(context, Yahoo.Credentials, Effect.succeed(session))),
        Effect.provideService(Tracer.DisablePropagation, true),
        Effect.mapError((error) => providerFailureOf(operation, error)),
      );
    }),
);

export const discoverLeaguesThroughSdk: {
  <GameKey extends Yahoo.YahooGameKey>(
    operation: ProviderOperation,
    cookie: string,
    gameKeys: ReadonlyArray<GameKey>,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ReadonlyArray<DiscoveredLeague<GameKey>>, ProviderFailure>;
  <GameKey extends Yahoo.YahooGameKey>(
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    gameKeys: ReadonlyArray<GameKey>,
  ): Effect.Effect<ReadonlyArray<DiscoveredLeague<GameKey>>, ProviderFailure>;
} = dual(
  4,
  <GameKey extends Yahoo.YahooGameKey>(
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    gameKeys: ReadonlyArray<GameKey>,
  ): Effect.Effect<ReadonlyArray<DiscoveredLeague<GameKey>>, ProviderFailure> =>
    Effect.gen(function* () {
      const leagues = yield* runAuthReadThroughSdk(
        context,
        operation,
        cookie,
        Yahoo.leagues.discover({ gameKeys }),
      );
      return EffectArray.map(leagues, (league) => ({
        ...league,
        gameKey: requestedGameKeyOf(league, gameKeys),
      }));
    }),
);

function requestedGameKeyOf<GameKey extends Yahoo.YahooGameKey>(
  league: Yahoo.YahooDiscoveredLeague,
  gameKeys: ReadonlyArray<GameKey>,
): GameKey {
  const gameKey = EffectOption.getOrUndefined(
    EffectArray.findFirst(gameKeys, (key) => key === league.gameKey),
  );
  if (gameKey === undefined) {
    throw new Error("Yahoo discovered a game key that was not requested.");
  }
  return gameKey;
}

type DiscoveredLeague<GameKey extends Yahoo.YahooGameKey> = Omit<
  Yahoo.YahooDiscoveredLeague,
  "gameKey"
> & { readonly gameKey: GameKey };

type ProviderPlayerSearchRead = {
  readonly leagueKey: string;
  readonly season: number;
  readonly query: string | undefined;
  readonly availability: ProviderPlayerSearchInput["availability"];
  readonly sort: ProviderPlayerSearchSort;
  readonly statType: "season";
  readonly statId: number | undefined;
  readonly window: Yahoo.players.RecentFormWindow | undefined;
  readonly positions: ReadonlyArray<string> | undefined;
  readonly limit: number;
};

export const searchPlayersThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: ProviderPlayerSearchRead,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<
    ReadonlyArray<ProviderPlayerSearchResult["players"][number]>,
    ProviderReadFailure
  >;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: ProviderPlayerSearchRead,
  ): Effect.Effect<
    ReadonlyArray<ProviderPlayerSearchResult["players"][number]>,
    ProviderReadFailure
  >;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: ProviderPlayerSearchRead,
  ): Effect.Effect<
    ReadonlyArray<ProviderPlayerSearchResult["players"][number]>,
    ProviderReadFailure
  > =>
    Effect.gen(function* () {
      const groups = yield* runReadThroughSdk(
        context,
        operation,
        cookie,
        Yahoo.players.search({
          leagueKeys: [input.leagueKey],
          availability: input.availability,
          sort: input.sort,
          sortType: input.statType,
          limit: input.limit,
          ...(input.query === undefined ? {} : { query: input.query }),
          ...(input.statId === undefined ? {} : { statId: input.statId }),
          ...(input.window === undefined ? {} : { recentWindow: input.window }),
          ...(input.positions === undefined
            ? {}
            : { position: EffectArray.join(input.positions, ",") }),
        }),
      );
      const players = EffectOption.getOrUndefined(
        EffectArray.findFirst(groups, (group) => group.leagueKey === input.leagueKey),
      )?.players;
      if (players === undefined) {
        return yield* ProviderResponseInvalid.make({ operation, field: "league.league_key" });
      }
      const rows = EffectArray.map(players, (player) =>
        providerSearchPlayerOf(player, input.season),
      );
      const window = input.window;
      if (window === undefined) {
        return rows;
      }
      const ranks = yield* recentRankIndex(
        context,
        operation,
        cookie,
        input.leagueKey,
        EffectArray.map(rows, (row) => row.providerPlayerKey),
        window,
      );
      return EffectArray.map(rows, (row) => ({
        ...row,
        recentRank: {
          window: providerRecentFormWindow(window),
          rank: ranks.get(row.providerPlayerKey) ?? null,
        },
      }));
    }),
);

export type YahooRecentWindow = Yahoo.players.RecentFormWindow;

export function yahooRecentFormWindowOf(window: RecentFormWindow): YahooRecentWindow | undefined {
  if (window.kind === "last_weeks") {
    return window.weeks === 4 ? { type: "weeks", weeks: 4 } : undefined;
  }
  switch (window.days) {
    case 7:
      return { type: "days", days: 7 };
    case 14:
      return { type: "days", days: 14 };
    case 30:
      return { type: "days", days: 30 };
    default:
      return undefined;
  }
}

function providerRecentFormWindow(window: Yahoo.players.RecentFormWindow): RecentFormWindow {
  return window.type === "days"
    ? { kind: "last_days", days: window.days }
    : { kind: "last_weeks", weeks: window.weeks };
}

export function yahooPlayerSearchCapability(
  settings: Yahoo.YahooLeagueSettings,
): ProviderLeaguePlayerSearch {
  const sorts = yahooCapabilities.playerSearch.sorts;
  const sample = settings.playerRankSample;
  if (sample === undefined) {
    return {
      status: "unverified",
      sorts: EffectArray.filter(sorts, (sort) => sort !== "recent_rank"),
      windows: [],
      detail:
        "This league published no player ranks to sample, so its recent-form windows could not be verified.",
    };
  }
  const windows = EffectArray.map(Yahoo.players.publishedRecentFormWindows(sample), (window) =>
    providerRecentFormWindow(window),
  );
  return {
    status: "published",
    sorts:
      windows.length === 0
        ? EffectArray.filter(sorts, (sort) => sort !== "recent_rank")
        : [...sorts],
    windows,
    detail:
      windows.length === 0
        ? "This league publishes no recent-form player rank, so its pool cannot be ordered by recent form."
        : `This league publishes a recent-form player rank for ${listWindows(windows)}.`,
  };
}

function listWindows(windows: ReadonlyArray<RecentFormWindow>): string {
  const labels = EffectArray.map(windows, (window) => describeStatWindow(window));
  return labels.length === 1
    ? (labels[0] ?? "")
    : `${EffectArray.join(labels.slice(0, -1), ", ")} and ${labels.at(-1) ?? ""}`;
}

function recentRankIndex(
  context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  operation: ProviderOperation,
  cookie: string,
  leagueKey: string,
  playerKeys: ReadonlyArray<string>,
  window: Yahoo.players.RecentFormWindow,
): Effect.Effect<ReadonlyMap<string, number>, ProviderReadFailure> {
  return Effect.gen(function* () {
    const ranks = new Map<string, number>();
    for (let index = 0; index < playerKeys.length; index += maximumDetailPlayers) {
      const details = yield* readPlayerDetailsRawThroughSdk(context, operation, cookie, {
        leagueKey,
        playerKeys: playerKeys.slice(index, index + maximumDetailPlayers),
        fields: ["ranks"],
        ranks: [Yahoo.players.recentFormRankName(window)],
      });
      for (const detail of details) {
        const rank = Yahoo.players.recentFormRankOf(detail.ranks, window);
        if (rank !== null) {
          ranks.set(detail.playerKey, rank);
        }
      }
    }
    return ranks;
  });
}

export const applyNativeActionThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: { readonly teamKey: string; readonly coverage: Yahoo.YahooCoverage },
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: { readonly teamKey: string; readonly coverage: Yahoo.YahooCoverage },
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: { readonly teamKey: string; readonly coverage: Yahoo.YahooCoverage },
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid> =>
    writeThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.lineups.setNative({ teamKey: input.teamKey, coverage: input.coverage }),
      acceptedWrite,
    ),
);

export const applyExplicitAssignmentsThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly teamKey: string;
      readonly coverage: Yahoo.YahooCoverage;
      readonly assignments: ReadonlyArray<Yahoo.YahooLineupAssignment>;
    },
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly teamKey: string;
      readonly coverage: Yahoo.YahooCoverage;
      readonly assignments: ReadonlyArray<Yahoo.YahooLineupAssignment>;
    },
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly teamKey: string;
      readonly coverage: Yahoo.YahooCoverage;
      readonly assignments: ReadonlyArray<Yahoo.YahooLineupAssignment>;
    },
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid> =>
    writeThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.lineups.assign({
        teamKey: input.teamKey,
        coverage: input.coverage,
        assignments: input.assignments,
      }),
      acceptedWrite,
    ),
);

export const applyReserveMoveThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly teamKey: string;
      readonly coverage: Yahoo.YahooCoverage;
      readonly playerKey: string;
      readonly slot: string;
    },
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly teamKey: string;
      readonly coverage: Yahoo.YahooCoverage;
      readonly playerKey: string;
      readonly slot: string;
    },
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly teamKey: string;
      readonly coverage: Yahoo.YahooCoverage;
      readonly playerKey: string;
      readonly slot: string;
    },
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid> =>
    writeThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.lineups.reserve({
        teamKey: input.teamKey,
        coverage: input.coverage,
        playerKey: input.playerKey,
        slot: input.slot,
      }),
      acceptedWrite,
    ),
);

export const applyTransactionThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly teamKey: string;
      readonly add: string | undefined;
      readonly drop: string | undefined;
      readonly faabBid: number | undefined;
    },
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly teamKey: string;
      readonly add: string | undefined;
      readonly drop: string | undefined;
      readonly faabBid: number | undefined;
    },
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly teamKey: string;
      readonly add: string | undefined;
      readonly drop: string | undefined;
      readonly faabBid: number | undefined;
    },
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid> =>
    writeThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.transactions.apply({
        leagueKey: input.leagueKey,
        teamKey: input.teamKey,
        ...(input.add === undefined ? {} : { add: input.add }),
        ...(input.drop === undefined ? {} : { drop: input.drop }),
        ...(input.faabBid === undefined ? {} : { faabBid: input.faabBid }),
      }),
      acceptedWrite,
    ),
);

export const proposeTradeThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly traderTeamKey: string;
      readonly tradeeTeamKey: string;
      readonly send: ReadonlyArray<string>;
      readonly receive: ReadonlyArray<string>;
      readonly sendPicks: ReadonlyArray<number>;
      readonly receivePicks: ReadonlyArray<number>;
      readonly note: string;
    },
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<
    ProviderTradeProposalResult,
    ProviderSessionRejected | ProviderResponseInvalid
  >;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly traderTeamKey: string;
      readonly tradeeTeamKey: string;
      readonly send: ReadonlyArray<string>;
      readonly receive: ReadonlyArray<string>;
      readonly sendPicks: ReadonlyArray<number>;
      readonly receivePicks: ReadonlyArray<number>;
      readonly note: string;
    },
  ): Effect.Effect<ProviderTradeProposalResult, ProviderSessionRejected | ProviderResponseInvalid>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    input: {
      readonly leagueKey: string;
      readonly traderTeamKey: string;
      readonly tradeeTeamKey: string;
      readonly send: ReadonlyArray<string>;
      readonly receive: ReadonlyArray<string>;
      readonly sendPicks: ReadonlyArray<number>;
      readonly receivePicks: ReadonlyArray<number>;
      readonly note: string;
    },
  ): Effect.Effect<
    ProviderTradeProposalResult,
    ProviderSessionRejected | ProviderResponseInvalid
  > =>
    writeThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.trades.propose({
        leagueKey: input.leagueKey,
        traderTeamKey: input.traderTeamKey,
        tradeeTeamKey: input.tradeeTeamKey,
        ...(input.send.length === 0 ? {} : { send: input.send }),
        ...(input.receive.length === 0 ? {} : { receive: input.receive }),
        ...(input.sendPicks.length === 0
          ? {}
          : { sendPicks: EffectArray.map(input.sendPicks, (round) => ({ round })) }),
        ...(input.receivePicks.length === 0
          ? {}
          : { receivePicks: EffectArray.map(input.receivePicks, (round) => ({ round })) }),
        note: input.note,
      }),
      (receipt): { readonly status: "accepted"; readonly transactionKey: string } => ({
        status: "accepted",
        transactionKey: receipt.transactionKey,
      }),
    ),
);

export const withdrawTradeThroughSdk: {
  (
    operation: ProviderOperation,
    cookie: string,
    transactionKey: string,
  ): (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  ) => Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    transactionKey: string,
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid>;
} = dual(
  4,
  (
    context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
    operation: ProviderOperation,
    cookie: string,
    transactionKey: string,
  ): Effect.Effect<ProviderWriteResult, ProviderSessionRejected | ProviderResponseInvalid> =>
    writeThroughSdk(
      context,
      operation,
      cookie,
      Yahoo.trades.withdraw({ transactionKey }),
      acceptedWrite,
    ),
);

function providerSearchPlayerOf(
  player: Yahoo.YahooPlayerSummary,
  season: number,
): ProviderPlayerSearchResult["players"][number] {
  return {
    providerPlayerKey: player.playerKey,
    name: player.name,
    primaryPosition: player.primaryPosition,
    displayPosition: player.displayPosition,
    eligiblePositions: player.eligiblePositions,
    availability: providerAvailabilityOf(player.ownershipType),
    proTeam: player.proTeamAbbreviation,
    ...(player.proTeamKey === undefined ? {} : { proTeamKey: player.proTeamKey }),
    status: searchPlayerStatusOf(player.status),
    percentOwned: player.percentOwned?.value ?? null,
    percentOwnedDelta: player.percentOwned?.delta ?? null,
    percentStarted: player.percentStarted?.value ?? null,
    percentStartedChange: player.percentStarted?.delta ?? null,
    actualRank: searchRankOf(player.ranks, "S", season),
    overallRank: searchRankOf(player.ranks, "OR", season),
    statValue: player.statValue,
    transactionTrend: transactionTrendOf(player.transactionCounts),
  };
}

function searchPlayerStatusOf(status: Yahoo.YahooPlayerStatus | undefined): {
  readonly value: ProviderPlayerStatus;
  readonly code: string | undefined;
  readonly detail: string | undefined;
} {
  const raw = status?.code;
  if (typeof raw === "boolean") {
    return {
      value: raw ? "unknown" : "healthy",
      code: undefined,
      detail: status?.detail,
    };
  }
  const code = raw === undefined || raw.trim().length === 0 ? undefined : raw;
  return { value: yahooPlayerStatus(code), code, detail: status?.detail };
}

function searchRankOf(
  ranks: ReadonlyArray<Yahoo.YahooPlayerRank>,
  type: "OR" | "S",
  season: number,
): number | null {
  for (const rank of ranks) {
    if (rank.type !== type) {
      continue;
    }
    if (type === "S" && rank.season !== season) {
      continue;
    }
    if (rank.value !== null && Number.isInteger(rank.value) && rank.value >= 1) {
      return rank.value;
    }
  }
  return null;
}

function providerPlayerDetailOf(
  player: Yahoo.YahooPlayerDetail,
  query: Yahoo.YahooStatQuery,
): ProviderPlayerDetail {
  return {
    providerPlayerKey: player.playerKey,
    name: player.name,
    primaryPosition: player.primaryPosition,
    displayPosition: player.displayPosition,
    proTeam: player.proTeamAbbreviation,
    ...(player.proTeamKey === undefined ? {} : { proTeamKey: player.proTeamKey }),
    availabilityDetail: player.status?.detail,
    eligiblePositions: player.eligiblePositions,
    rosterStatus: providerAvailabilityOf(player.ownershipType),
    actual:
      player.stats === undefined
        ? undefined
        : {
            basis: statBasisOf(query),
            stats: player.stats.values,
            notAggregated: [],
          },
    projected: undefined,
    ...(player.points === undefined ? {} : { points: player.points }),
    ...(player.projectedPoints === undefined ? {} : { projectedPoints: player.projectedPoints }),
  };
}

function statBasisOf(query: Yahoo.YahooStatQuery): ProviderStatBasis {
  switch (query.type) {
    case "season":
      return { type: "season" };
    case "week":
      return { type: "week", week: query.week };
    case "date":
      return { type: "date_range", start: query.date, end: query.date, days: 1 };
  }
}

function providerAvailabilityOf(
  ownershipType: string | undefined,
): ProviderPlayerDetail["rosterStatus"] {
  switch (ownershipType) {
    case "team":
      return "rostered";
    case "freeagents":
      return "free_agent";
    case "waivers":
      return "waiver";
    case undefined:
      return "unknown";
    default:
      return "unknown";
  }
}

export function providerStandingsOf(standings: Yahoo.YahooStandings): ProviderStandings {
  return {
    providerLeagueKey: standings.leagueKey,
    teams: EffectArray.map(standings.teams, (team): ProviderStanding => ({
      providerTeamKey: team.teamKey,
      name: team.name,
      rank: team.rank ?? null,
      playoffSeed: team.playoffSeed ?? null,
      record: team.record,
      gamesBack: team.gamesBack,
      pointsBack: team.pointsBack,
      points: team.points,
      pointsFor: team.pointsFor,
      pointsAgainst: team.pointsAgainst,
      streak: team.streak,
      acquisitionUsage: {
        seasonMoves: team.acquisitionUsage.seasonMoves,
        weeklyAdds:
          team.acquisitionUsage.weeklyAdds === undefined
            ? undefined
            : {
                used: team.acquisitionUsage.weeklyAdds.used,
                coverage: team.acquisitionUsage.weeklyAdds.coverage,
              },
      },
      categoryTotals: team.categoryTotals,
      categoryPoints: team.categoryPoints,
    })),
  };
}

function providerLeagueTeamOf(team: Yahoo.YahooLeagueTeam): ProviderLeagueTeam {
  return {
    providerTeamKey: team.teamKey,
    providerLeagueKey: team.leagueKey,
    name: team.name,
    acquisitionUsage: {
      seasonMoves: team.numberOfMoves,
      weeklyAdds:
        team.rosterAdds === undefined
          ? undefined
          : { used: team.rosterAdds.value, coverage: team.rosterAdds.coverage },
    },
    ...(team.faabBalance === undefined ? {} : { remainingBudget: team.faabBalance }),
  };
}

function providerRosterOf(teamKey: string, roster: Yahoo.YahooRoster): ProviderRoster {
  return {
    providerTeamKey: teamKey,
    providerLeagueKey: roster.leagueKey,
    coverage: roster.coverage,
    players: EffectArray.map(roster.players, providerRosterPlayerOf),
  };
}

function providerRosterPlayerOf(player: Yahoo.YahooRosterPlayer): ProviderRosterPlayer {
  const opponent = scheduledOpponent(player.opponent);
  return {
    providerPlayerKey: player.playerKey,
    name: player.name,
    displayPosition: player.displayPosition,
    primaryPosition: player.primaryPosition,
    positionType: player.positionType,
    proTeamAbbreviation: player.proTeamAbbreviation,
    ...(player.proTeamKey === undefined ? {} : { proTeamKey: player.proTeamKey }),
    eligiblePositions: player.eligiblePositions,
    slot: rosterSlotOf(player.selectedPosition.position),
    isEditable: player.editable ?? null,
    injuryCode: player.statusCode,
    injuryDetail: player.statusDetail,
    status: yahooPlayerStatus(player.statusCode),
    byeWeek: player.byeWeek ?? null,
    scheduled: opponent !== undefined,
    opponent,
    startingLineup: startingLineupOf(player.startingStatus?.starting),
    undroppable: player.undroppable ?? null,
    transactionTrend: transactionTrendOf(player.transactions),
  };
}

function rosterSlotOf(rawValue: string): ProviderRosterSlot {
  return rawValue === ""
    ? {
        status: "unverified",
        rawValue,
        reason:
          "Your league published an empty lineup slot for this player, so the slot and the position eligibility it would establish are unverified.",
      }
    : { status: "verified", slot: rawValue };
}

export function scheduledOpponent(
  opponent: string | null | undefined,
): PlayerWeekOpponent | undefined {
  const named =
    opponent === undefined || opponent === null || opponent.trim() === "" ? undefined : opponent;
  if (named === undefined || named === "Bye") {
    return undefined;
  }
  return named.startsWith("@")
    ? { opponent: named.slice(1), home: false }
    : { opponent: named, home: true };
}

function startingLineupOf(starting: boolean | undefined): ProviderStartingLineup {
  return starting === undefined
    ? "unconfirmed"
    : starting
      ? "confirmed-starting"
      : "confirmed-not-starting";
}

type TransactionCounts = {
  readonly adds?: number;
  readonly drops?: number;
};

function isReadonlyArray<A>(value: ReadonlyArray<A> | A): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

function transactionTrendOf(
  value: TransactionCounts | ReadonlyArray<TransactionCounts> | undefined,
): ProviderTransactionTrend {
  const counts = isReadonlyArray(value) ? value[0] : value;
  if (counts?.adds === undefined || counts.drops === undefined) {
    return {
      status: "not_published",
      reason: "Your league published no add and drop counts for this player.",
    };
  }
  return {
    status: "published",
    adds: counts.adds,
    drops: counts.drops,
    window: "provider_current_day",
  };
}

function yahooSdkHttpClient(internet: PublicInternet["Service"]): HttpClient.HttpClient {
  return HttpClient.make((request, _url, signal) =>
    Effect.gen(function* () {
      const webRequest = yield* HttpClientRequest.toWeb(request, { signal });
      const response = yield* Effect.scoped(
        Effect.gen(function* () {
          const received = yield* internet.request(webRequest, {
            timeoutMs: yahooReadDeadlineMillis,
            maxResponseBytes: Yahoo.maximumReadLimitBytes,
          });
          const body = yield* Effect.tryPromise({
            try: () => received.arrayBuffer(),
            catch: () => "body_unavailable" as const,
          });
          return new Response(body.byteLength === 0 ? null : body, {
            status: received.status,
            statusText: received.statusText,
            headers: received.headers,
          });
        }),
      );
      return HttpClientResponse.fromWeb(request, response);
    }).pipe(
      Effect.mapError((cause) => {
        if (cause instanceof HttpClientError.HttpClientError) {
          return cause;
        }
        const description =
          cause === "body_unavailable"
            ? "Yahoo response body could not be read"
            : cause._tag === "PublicInternetUnavailable" && cause.reason === "blocked_redirect"
              ? "Yahoo request followed a blocked redirect"
              : "Public internet transport failed for Yahoo request";
        return new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, cause, description }),
        });
      }),
    ),
  );
}

type WriteRefusal = Exclude<ProviderWriteResult, { readonly status: "accepted" }>;

const providerDetailLimit = 300;

const acceptedWrite = (): { readonly status: "accepted" } => ({ status: "accepted" });

function writeThroughSdk<Response, Accepted extends { readonly status: string }>(
  context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  operation: ProviderOperation,
  cookie: string,
  request: Effect.Effect<Response, Yahoo.YahooWriteError, Yahoo.YahooOpContext>,
  accept: (response: Response) => Accepted,
): Effect.Effect<Accepted | WriteRefusal, ProviderSessionRejected | ProviderResponseInvalid> {
  return Effect.gen(function* () {
    const session = yield* Yahoo.makeSession(cookie).pipe(
      Effect.mapError(() => ProviderSessionRejected.make({ operation })),
    );
    return yield* request.pipe(
      Effect.provideContext(Context.add(context, Yahoo.Credentials, Effect.succeed(session))),
      Effect.provideService(Tracer.DisablePropagation, true),
      Effect.map(accept),
      Effect.tap((result) => Effect.annotateCurrentSpan("provider.outcome", result.status)),
      Effect.catch((error) =>
        writeRefusalOf(context, session, operation, error).pipe(
          Effect.tap((refusal) => Effect.annotateCurrentSpan("provider.outcome", refusal.status)),
          Effect.tapError((failure) =>
            Effect.annotateCurrentSpan(
              "provider.outcome",
              failure._tag === "provider.session_rejected" ? "session_rejected" : "invalid_request",
            ),
          ),
        ),
      ),
    );
  });
}

type SessionProbeOutcome = "session_alive" | "session_rejected" | "probe_unavailable";

function probeSession(
  context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  session: Yahoo.YahooSession,
  triggerStatus: number | undefined,
): Effect.Effect<SessionProbeOutcome> {
  return Effect.gen(function* () {
    const result = yield* Yahoo.session
      .validate({})
      .pipe(
        Yahoo.Retry.none,
        Effect.provideContext(Context.add(context, Yahoo.Credentials, Effect.succeed(session))),
        Effect.provideService(Tracer.DisablePropagation, true),
        Effect.result,
      );
    const outcome: SessionProbeOutcome =
      result._tag === "Success"
        ? "session_alive"
        : result.failure._tag === "Unauthorized" || result.failure._tag === "Forbidden"
          ? "session_rejected"
          : "probe_unavailable";
    yield* Effect.annotateCurrentSpan({
      "provider.session_probe.outcome": outcome,
      "provider.session_probe.trigger_status": triggerStatus ?? "not_published",
    });
    return outcome;
  });
}

function runReadThroughSdk<A>(
  context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  operation: ProviderOperation,
  cookie: string,
  request: Effect.Effect<A, Yahoo.YahooReadError, Yahoo.YahooOpContext>,
): Effect.Effect<A, ProviderReadFailure> {
  return Effect.gen(function* () {
    const session = yield* Yahoo.makeSession(cookie).pipe(
      Effect.mapError(() => ProviderSessionRejected.make({ operation })),
    );
    return yield* request.pipe(
      Yahoo.Retry.none,
      Effect.provideContext(Context.add(context, Yahoo.Credentials, Effect.succeed(session))),
      Effect.provideService(Tracer.DisablePropagation, true),
      Effect.catch((error) => confirmReadFailure(context, session, operation, error)),
    );
  });
}

function runAuthReadThroughSdk<A>(
  context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  operation: ProviderOperation,
  cookie: string,
  request: Effect.Effect<A, Yahoo.YahooReadError, Yahoo.YahooOpContext>,
): Effect.Effect<A, ProviderFailure> {
  return Effect.gen(function* () {
    const session = yield* Yahoo.makeSession(cookie).pipe(
      Effect.mapError(() => ProviderSessionRejected.make({ operation })),
    );
    return yield* request.pipe(
      Yahoo.Retry.none,
      Effect.provideContext(Context.add(context, Yahoo.Credentials, Effect.succeed(session))),
      Effect.provideService(Tracer.DisablePropagation, true),
      Effect.catch((error) => confirmAuthFailure(context, session, operation, error)),
    );
  });
}

function confirmAuthFailure(
  context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  session: Yahoo.YahooSession,
  operation: ProviderOperation,
  error: Yahoo.YahooReadError,
): Effect.Effect<never, ProviderFailure> {
  if (error._tag !== "Unauthorized" && error._tag !== "Forbidden") {
    return Effect.fail(providerFailureOf(operation, error));
  }
  return Effect.gen(function* () {
    const outcome = yield* probeSession(context, session, error.status);
    if (outcome === "session_rejected") {
      return yield* ProviderSessionRejected.make({
        operation,
        ...(error.status === undefined ? {} : { status: error.status }),
        ...(error.structured ? { detail: error.message } : {}),
      });
    }
    return yield* ProviderRequestFailed.make({
      operation,
      ...(error.status === undefined ? {} : { status: error.status }),
    });
  });
}

function confirmReadFailure(
  context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  session: Yahoo.YahooSession,
  operation: ProviderOperation,
  error: Yahoo.YahooReadError,
): Effect.Effect<never, ProviderReadFailure> {
  if (error._tag === "YahooCoverageMismatch") {
    return Effect.fail(periodMismatchOf(operation, error));
  }
  return confirmAuthFailure(context, session, operation, error);
}

function writeRefusalOf(
  context: Context.Context<HttpClient.HttpClient | Yahoo.Protocol>,
  session: Yahoo.YahooSession,
  operation: ProviderOperation,
  error: Yahoo.YahooWriteError,
): Effect.Effect<WriteRefusal, ProviderSessionRejected | ProviderResponseInvalid> {
  switch (error._tag) {
    case "ConfigError":
      return ProviderSessionRejected.make({ operation });
    case "Unauthorized":
    case "Forbidden":
      return Effect.gen(function* () {
        yield* Effect.annotateCurrentSpan(
          "provider.refusal.status",
          error.status ?? "not_published",
        );
        const outcome = yield* probeSession(context, session, error.status);
        if (outcome === "session_rejected") {
          return yield* ProviderSessionRejected.make({
            operation,
            ...(error.status === undefined ? {} : { status: error.status }),
            ...(error.structured ? { detail: providerDetail(error.message) } : {}),
          });
        }
        if (outcome === "session_alive" && error._tag === "Forbidden") {
          return {
            status: "rejected" as const,
            reason: "invalid_request" as const,
            httpStatus: error.status ?? 403,
            ...(error.structured ? { detail: providerDetail(error.message) } : {}),
          };
        }
        return {
          status: "not_sent" as const,
          reason: "request_failed" as const,
          ...(error.status === undefined ? {} : { httpStatus: error.status }),
          ...(error.structured ? { detail: providerDetail(error.message) } : {}),
        };
      });
    case "YahooNotSent":
      return Effect.succeed({
        status: "not_sent" as const,
        reason: error.reason,
        ...(error.status === undefined ? {} : { httpStatus: error.status }),
        ...(error.operation === operation ? { detail: providerDetail(error.message) } : {}),
      });
    case "TooManyRequests":
      return Effect.succeed({
        status: "not_sent" as const,
        reason: "request_failed" as const,
        ...(error.status === undefined ? {} : { httpStatus: error.status }),
        detail: providerDetail(error.message),
      });
    case "NotFound":
      return Effect.succeed({
        status: "rejected" as const,
        reason: "not_found" as const,
        httpStatus: error.status ?? 404,
        detail: providerDetail(error.message),
      });
    case "YahooPremiumRequired":
      return Effect.succeed({
        status: "rejected" as const,
        reason: "premium_required" as const,
        ...(error.status === undefined ? {} : { httpStatus: error.status }),
        detail: providerDetail(error.message),
      });
    case "BadRequest":
    case "Conflict":
    case "UnprocessableEntity":
    case "Locked":
    case "YahooHttpError":
      return Effect.succeed({
        status: "rejected" as const,
        reason: "invalid_request" as const,
        ...(error.status === undefined ? {} : { httpStatus: error.status }),
        detail: providerDetail(error.message),
      });
    case "YahooRequestInvalid":
    case "YahooParseError":
    case "YahooCoverageMismatch":
      return ProviderResponseInvalid.make({ operation });
    case "HttpClientError":
    case "GatewayTimeout":
    case "InternalServerError":
    case "BadGateway":
    case "ServiceUnavailable":
    case "YahooWriteUnknown":
      return Effect.succeed({ status: "unknown" as const });
  }
}

function providerDetail(message: string): string {
  return message.replace(/\s+/gu, " ").trim().slice(0, providerDetailLimit);
}

function rosterFailureOf(
  operation: ProviderOperation,
  coverage: ProviderRosterCoverage | undefined,
  failure: ProviderReadFailure,
): ProviderReadFailure {
  if (
    failure._tag !== "provider.request_failed" ||
    failure.status !== 400 ||
    coverage === undefined
  ) {
    return failure;
  }
  return ProviderPeriodMismatch.make({ operation, requested: coverage, covered: null });
}

function providerFailureOf(
  operation: ProviderOperation,
  error: Yahoo.YahooReadError,
): ProviderFailure {
  switch (error._tag) {
    case "ConfigError":
      return ProviderSessionRejected.make({ operation });
    case "Unauthorized":
    case "Forbidden":
      return ProviderSessionRejected.make({
        operation,
        ...(error.status === undefined ? {} : { status: error.status }),
        ...(error.structured ? { detail: error.message } : {}),
      });
    case "YahooRequestInvalid":
    case "YahooParseError":
    case "YahooCoverageMismatch":
      return ProviderResponseInvalid.make({
        operation,
        ...("field" in error && error.field !== undefined ? { field: error.field } : {}),
      });
    case "YahooHttpError":
      return ProviderRequestFailed.make({ operation, status: error.status });
    case "YahooWriteUnknown":
      return ProviderRequestFailed.make({
        operation,
        ...(error.status === undefined ? {} : { status: error.status }),
      });
    case "HttpClientError":
      return ProviderRequestFailed.make({ operation });
    case "GatewayTimeout":
    case "BadRequest":
    case "NotFound":
    case "Conflict":
    case "UnprocessableEntity":
    case "Locked":
    case "TooManyRequests":
    case "InternalServerError":
    case "BadGateway":
    case "ServiceUnavailable":
      return ProviderRequestFailed.make({
        operation,
        ...(error.status === undefined ? {} : { status: error.status }),
      });
  }
}

function periodMismatchOf(
  operation: ProviderOperation,
  error: Yahoo.YahooCoverageMismatch,
): ProviderReadFailure {
  const requested = Schema.decodeUnknownOption(ProviderRosterCoverage)(error.requested);
  if (Option.isNone(requested)) {
    return ProviderResponseInvalid.make({ operation, field: "requested" });
  }
  const covered = Schema.decodeUnknownOption(ProviderRosterCoverage)(error.covered);
  return ProviderPeriodMismatch.make({
    operation,
    requested: requested.value,
    covered: Option.getOrNull(covered),
  });
}
