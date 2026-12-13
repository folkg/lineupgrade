import { Array as EffectArray, DateTime, Effect, Layer, Ref } from "effect";
import { Option as EffectOption, Order as EffectOrder } from "effect";
import { Digest } from "effect/crypto";

import type { UserId } from "#contexts/auth/User.ts";
import { Connections } from "#contexts/connections/Connections.ts";
import { fantasyDayLabel } from "#contexts/connections/FantasyDay.ts";
import { FantasyQueries } from "#contexts/connections/FantasyQueries.ts";
import { GameSourceRegistry } from "#contexts/connections/GameSource.ts";
import { ProfessionalCalendar } from "#contexts/connections/ProfessionalCalendar.ts";
import { leagueOffNightDefinition } from "#contexts/connections/ProfessionalGame.ts";
import type {
  ProviderLeagueSettings,
  ProviderPlayerDetail,
  ProviderPlayerStatGroup,
  ProviderPlayerWeekFact,
  PlayerWeekOpponent,
  ProviderReadFailure,
  ProviderRoster,
  RecentFormWindow,
  ProviderMatchup,
  ProviderRemainingGames,
  ProviderRosterPlayer,
  ProviderSchedulePeriod,
  ProviderStatPeriod,
  ProviderTeamScore,
  ProviderTransaction,
  ProviderTransactionTeam,
} from "#contexts/connections/Provider.ts";
import { sessionEvidenceOf } from "#contexts/connections/Provider.ts";
import { ProviderRegistry } from "#contexts/connections/ProviderRegistry.ts";
import type {
  CalendarData,
  GamesWindowInput,
  GetCalendarInput,
  GetLeagueInput,
  GetMatchupsInput,
  GetPlayersInput,
  GetRostersInput,
  GetTransactionsInput,
  LeagueGroup,
  PlayerGroup,
  LeagueRosterData,
  ListTeamsInput,
  MatchupsData,
  PlayersData,
  RosterData,
  RosterResult,
  RosterDetail,
  SearchPlayersData,
  SearchPlayersInput,
  TransactionsData,
  TransactionWindow,
  GetTeamSummaryInput,
  GetLineupOutlookInput,
  LineupOutlookData,
  EvaluateGamesLedgerInput,
  StandingRow,
  SummaryGroup,
  SummarySchedulePlayer,
  SummaryScheduleWeek,
  SummaryIllegalSlot,
  SummaryRosterPlayer,
  SummaryScheduleWindow,
  TeamSummaryData,
} from "#contexts/connections/QueryResults.ts";
import {
  CalendarData as CalendarSchema,
  LeagueData as LeagueSchema,
  ListTeamsData,
  MatchupsData as MatchupsSchema,
  PlayersData as PlayersSchema,
  LeagueRosterData as LeagueRosterSchema,
  RosterData as RosterSchema,
  SearchPlayersData as SearchPlayersSchema,
  TransactionsData as TransactionsSchema,
  TeamSummaryData as TeamSummarySchema,
} from "#contexts/connections/QueryResults.ts";
import {
  type QueryCoverage,
  type QueryFailure,
  type QueryError,
  type QueryPeriod,
  type QueryStatus,
  type CounterpartyRef,
  type PlayerRef,
  type RosterBlocker,
  type RosterFreeablePlace,
  QueryConnectionNotReady,
  QueryPersistenceFailed,
  QuerySelectionInvalid,
  type StatRef,
} from "#contexts/connections/QueryValues.ts";
import { rosterOccupancy, rosterRuleOf } from "#contexts/connections/RosterSlots.ts";
import {
  describeStatWindow,
  nearestStatWindow,
  sameStatWindow,
  statWindowKey,
} from "#contexts/connections/StatWindow.ts";

import { ConnectionCredentialEncryption } from "./ConnectionCredentialEncryption.ts";
import { countGamesForTeam, isLeagueOffNight, leagueGamesByDate } from "./LeagueSchedule.ts";
import {
  buildGamesLedger,
  buildOutlook,
  outlookData,
  readOpenOutlookPlan,
  type OutlookMoveSource,
} from "./LineupOutlook.ts";
import { planReserveMoves } from "./LineupPlanning.ts";
import { uniqueProviderTeamKeys } from "./ProfessionalTeamIdentity.ts";
import { ProviderOpponentFactStale, readProviderOpponent } from "./ProviderOpponentFacts.ts";
import { fitPage, playerListBudget, queryBudget, summaryBudget } from "./QueryBudget.ts";
import { loadTeamContext, ownerNoteOf, providerIdentity } from "./QueryContext.ts";
import type { TeamContext } from "./QueryContext.ts";
import { QueryRepository } from "./QueryRepository.ts";
import type { OwnedTeam } from "./QueryRepository.ts";
import { QueryTokens } from "./QueryTokens.ts";
import { ScheduleObservationRepository } from "./ScheduleObservationRepository.ts";
import {
  categoryPointsSummary,
  categoryTotalsSummary,
  recordSummary,
  standingSummary,
  standingsSummary,
} from "./TeamSummaryRead.ts";
import { TransactionPlanRepository } from "./TransactionPlanRepository.ts";

function sortWithComparator<A>(
  self: ReadonlyArray<A>,
  compare: (left: A, right: A) => number,
): ReadonlyArray<A> {
  return EffectArray.sort(
    self,
    EffectOrder.make<A>((left, right) => {
      const result = compare(left, right);
      return result < 0 ? -1 : result > 0 ? 1 : 0;
    }),
  );
}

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

const defaultLeagueGroups: ReadonlyArray<LeagueGroup> = ["overview", "scoring", "roster_rules"];
const defaultPlayerGroups: ReadonlyArray<PlayerGroup> = ["identity", "availability", "eligibility"];
const transactionReadPageSize = 50;
const transactionReadMaximumPages = 10;
const maximumSeasonDates = 366;
const summaryGroups: ReadonlyArray<SummaryGroup> = [
  "league",
  "standings",
  "categories",
  "matchup",
  "schedule",
  "roster",
];
const defaultSummaryGroups: ReadonlyArray<SummaryGroup> = [
  "league",
  "standings",
  "matchup",
  "roster",
];

import { fantasyQueryFormatting } from "./FantasyQueryFormatting.ts";
import { fantasyQueryPlayers } from "./FantasyQueryPlayers.ts";
import type {
  DraftProvenanceRead,
  FailureOutcome,
  PoolGames,
  ReadOutcome,
  StatRefResolution,
  TransactionIdentity,
} from "./FantasyQueryPlayers.ts";
import { fantasyQuerySchedule } from "./FantasyQuerySchedule.ts";
import type {
  GamesRemainingSource,
  ProfessionalScheduleGames,
  ScheduleWindowResolution,
} from "./FantasyQuerySchedule.ts";

const {
  coverage,
  unsupportedCoverage,
  degradedCoverage,
  leagueCoverage,
  leagueFailure,
  leagueWeek,
  withinPeriodWindow,
  currentPeriod,
  providerRosterPeriod,
  normalizeStatPeriod,
  periodSupportOf,
  statBasisDetail,
  periodKindRefusal,
  leagueOverview,
  waiverBidOf,
  leagueFacts,
  seasonProgressOf,
  acquisitionLimitValues,
  acquisitionLimitsOf,
  scoringCategories,
  configuredCategories,
  rosterRules,
  playerIdentity,
  injuryOf,
  injuryOfDetail,
  rosterPlacePlayers,
  rosterPlacementPlayers,
  rosterPlayer,
  rosterRow,
  startingStatusOf,
  poolWeek,
  rosterWeek,
  counterpartyRef,
  providerOrdered,
  providerPositionCodes,
  limitation,
  comparePlayers,
  periodMismatchDetail,
  dictionaryEntry,
  notPublishedDraft,
  declared,
} = fantasyQueryPlayers;
const {
  statRefFor,
  categoryLabels,
  categoryValueRows,
  summaryMatchupCategories,
  standingsData,
  standingRows,
  labelledCategories,
  draftPickRows,
  draftHistoryData,
  queryTeam,
  playerKeysOf,
  calendarWithoutWeekWindow,
  leagueWithoutData,
  leagueRostersWithoutData,
  rosterWithoutData,
  searchWithoutData,
  publishedWeekWindow,
  matchupValueMissing,
} = fantasyQueryFormatting;
const {
  calendarTeamsFromLeagueGames,
  calendarTeams,
  leagueUnavailableDetail,
  resolveScheduleWindow,
  searchGamesWindow,
  calendarDate,
  calendarDates,
  scheduleWindowDates,
  schedulePeriodDetail,
  outlookResultBytes,
  largestSectionBytes,
  poolGameDays,
  poolGameWeeks,
  gamesWindowKey,
  readProfessionalScheduleGames,
  professionalScheduleSection,
  providerGamesInWindow,
  offNightsUnavailableDetail,
  gamesRemainingState,
  scheduledGames,
  scheduleDateCounts,
  matchupSchedule,
  matchupsUnavailable,
  matchupsWithoutData,
  transactionsWithoutData,
} = fantasyQuerySchedule;

export const FantasyQueriesLive = Layer.effect(
  FantasyQueries,
  Effect.gen(function* () {
    const connections = yield* Connections;
    const repository = yield* QueryRepository;
    const registry = yield* ProviderRegistry;
    const encryption = yield* ConnectionCredentialEncryption;
    const tokens = yield* QueryTokens;
    const scheduleObservations = yield* ScheduleObservationRepository;
    const calendar = yield* ProfessionalCalendar;
    const gameSources = yield* GameSourceRegistry;
    const outlookPlans = yield* TransactionPlanRepository;
    const digest = yield* Digest.Digest;
    const encoder = new TextEncoder();
    const queryFingerprint = (value: string): Effect.Effect<string> =>
      digest.digestHex(Digest.sha256, encoder.encode(value));

    const loadContext = (
      userId: UserId,
      teamId: OwnedTeam["team"]["id"],
    ): Effect.Effect<TeamContext, QueryError> =>
      loadTeamContext(repository, encryption, registry, userId, teamId);

    const failureOutcome = (
      context: TeamContext,
      resource: string,
      error: ProviderReadFailure,
    ): Effect.Effect<FailureOutcome, QueryConnectionNotReady> => {
      switch (error._tag) {
        case "provider.operation_unsupported":
          return Effect.succeed({ _tag: "unsupported", detail: error.reason });
        case "provider.session_rejected":
          return Ref.set(context.sessionRejected, true).pipe(
            Effect.andThen(
              repository.recordSessionRejected(
                context.userId,
                context.owned,
                sessionEvidenceOf(error),
              ),
            ),
            Effect.andThen(
              QueryConnectionNotReady.make({
                team: context.owned.team.id,
                status: "reconnect-required",
              }),
            ),
          );
        case "provider.request_failed":
          return Effect.succeed<FailureOutcome>({
            _tag: "failed",
            failure: {
              code: "provider_unavailable",
              resource,
              message: error.detail ?? "Your league could not be reached.",
            },
          });
        case "provider.response_invalid":
          return Effect.succeed<FailureOutcome>({
            _tag: "failed",
            failure: {
              code: "provider_invalid_response",
              resource,
              message:
                error.field === undefined
                  ? "Your league returned data that could not be verified for this request."
                  : `Your league returned data that could not be verified (field \`${error.field}\`).`,
            },
          });
        case "provider.period_mismatch":
          return Effect.succeed<FailureOutcome>({
            _tag: "failed",
            failure: {
              code: "period_unavailable",
              resource,
              message: periodMismatchDetail(error.requested, error.covered),
            },
          });
        case "provider.period_unsupported":
          return Effect.succeed<FailureOutcome>({
            _tag: "failed",
            failure: {
              code: "period_unsupported",
              resource,
              message: `${error.reason} ${error.remedy}`,
            },
          });
      }
    };

    const staleOutcome = (
      context: TeamContext,
      resource: string,
      error: ProviderOpponentFactStale,
    ): Effect.Effect<ReadOutcome<never>, QueryConnectionNotReady> =>
      Effect.gen(function* () {
        const providerOutcome = yield* failureOutcome(context, resource, error.cause);
        const reason =
          providerOutcome._tag === "unsupported"
            ? providerOutcome.detail
            : providerOutcome.failure.message;
        const previous =
          error.previousObservedAt === undefined
            ? "it has no earlier observation"
            : `its last observation was ${DateTime.formatIso(error.previousObservedAt)}`;
        return {
          _tag: "failed",
          failure: {
            code: "schedule_fact_stale",
            resource,
            message: `Your league opponents for ${EffectArray.join(error.dates, ", ")} are past their maximum age and were not served; ${previous}. The re-read failed: ${reason}`,
          },
        };
      });

    const readOutcome = <A>(
      context: TeamContext,
      resource: string,
      program: Effect.Effect<
        A,
        ProviderReadFailure | ProviderOpponentFactStale | QueryPersistenceFailed
      >,
    ): Effect.Effect<ReadOutcome<A>, QueryConnectionNotReady | QueryPersistenceFailed> =>
      Effect.gen(function* () {
        if (yield* Ref.get(context.sessionRejected)) {
          return yield* QueryConnectionNotReady.make({
            team: context.owned.team.id,
            status: "reconnect-required",
          });
        }
        return yield* Effect.matchEffect(program, {
          onSuccess: (value) =>
            proveSession(context).pipe(Effect.as<ReadOutcome<A>>({ _tag: "ok", value })),
          onFailure: (
            error,
          ): Effect.Effect<ReadOutcome<A>, QueryConnectionNotReady | QueryPersistenceFailed> => {
            if (error._tag === "query.persistence_failed") {
              return Effect.fail(error);
            }
            if (error._tag === "provider_opponent.fact_stale") {
              return staleOutcome(context, resource, error);
            }
            return failureOutcome(context, resource, error);
          },
        });
      });

    const proveSession = (context: TeamContext): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (yield* Ref.getAndSet(context.sessionProven, true)) {
          return;
        }
        yield* repository
          .recordSessionProven(context.userId, context.owned)
          .pipe(
            Effect.catch((error: QueryPersistenceFailed) =>
              Effect.annotateCurrentSpan("query.session_proven_write_failed", error._tag),
            ),
          );
      });

    const readLeague = (
      context: TeamContext,
    ): Effect.Effect<
      ReadOutcome<ProviderLeagueSettings>,
      QueryConnectionNotReady | QueryPersistenceFailed
    > =>
      Effect.gen(function* () {
        const outcome = yield* readOutcome(
          context,
          "league",
          context.provider.readLeague({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
            sport: context.owned.team.sport,
          }),
        );
        if (outcome._tag !== "ok" || outcome.value.season === context.owned.team.season) {
          return outcome;
        }
        return {
          _tag: "failed" as const,
          failure: {
            code: "league_season_mismatch",
            resource: "league",
            message: "Your league season does not match the linked team.",
          },
        };
      });

    const readPoolGamesForWindow = (
      context: TeamContext,
      requested: GamesWindowInput,
      leagueOutcome: ReadOutcome<ProviderLeagueSettings> | undefined,
      playerKeys: ReadonlyArray<string>,
      weekFacts: ReadonlyMap<string, ProviderPlayerWeekFact>,
      weekFactsWeek: number | undefined,
    ): Effect.Effect<
      PoolGames,
      QueryConnectionNotReady | QuerySelectionInvalid | QueryPersistenceFailed
    > =>
      Effect.gen(function* () {
        const hasGameSource = gameSources.sourceFor(context.owned.team.league) !== undefined;
        if ("kind" in requested) {
          if (requested.kind === "current") {
            return hasGameSource
              ? yield* readPoolGames(context, leagueOutcome)
              : yield* readPoolWeekGames(
                  context,
                  leagueOutcome,
                  1,
                  playerKeys,
                  weekFacts,
                  weekFactsWeek,
                );
          }
          if (hasGameSource) {
            return yield* QuerySelectionInvalid.make({
              detail:
                'This league has a dated professional schedule, so ask for games with `{kind: "current"}` or `{start, end}` dates.',
            });
          }
          return yield* readPoolWeekGames(
            context,
            leagueOutcome,
            requested.weeks,
            playerKeys,
            weekFacts,
            weekFactsWeek,
          );
        }
        if (!hasGameSource) {
          return yield* QuerySelectionInvalid.make({
            detail:
              'This league counts games by scoring week, so a date window cannot answer for it. Pass `gamesWindow: {kind: "next_weeks", weeks: 4}` for several weeks, or omit it for this week\'s `week`.',
          });
        }
        const from = calendarDate(requested.start);
        const to = calendarDate(requested.end);
        const dates = from === undefined || to === undefined ? undefined : calendarDates(from, to);
        if (dates === undefined) {
          return {
            status: "unavailable" as const,
            detail:
              "The game window is not a pair of calendar dates in order, so no window bounds the pool's games. Pass `gamesWindow` with `start` on or before `end`.",
          };
        }
        if (dates.length > maximumSeasonDates) {
          return yield* QuerySelectionInvalid.make({
            detail: `The game window covers ${String(dates.length)} dates, and a window cannot exceed one season (${String(maximumSeasonDates)} dates). Ask for a narrower window.`,
          });
        }
        return yield* readPoolGamesOverWindow(context, {
          start: requested.start,
          end: requested.end,
          source: "requested",
        });
      });

    const readPoolWeekGames = (
      context: TeamContext,
      leagueOutcome: ReadOutcome<ProviderLeagueSettings> | undefined,
      requestedWeeks: number,
      playerKeys: ReadonlyArray<string>,
      weekFacts: ReadonlyMap<string, ProviderPlayerWeekFact>,
      weekFactsWeek: number | undefined,
    ): Effect.Effect<
      PoolGames,
      QueryConnectionNotReady | QuerySelectionInvalid | QueryPersistenceFailed
    > =>
      Effect.gen(function* () {
        if (leagueOutcome === undefined || leagueOutcome._tag !== "ok") {
          return {
            status: "unavailable" as const,
            detail:
              "The league settings could not be read, so no scoring week bounds the pool's games.",
          };
        }
        const periodWindow = leagueOutcome.value.periodWindow;
        const current = currentPeriod(periodWindow);
        if (periodWindow === undefined || current === undefined) {
          return {
            status: "unavailable" as const,
            detail: "This league publishes no current scoring week, so a week window has no start.",
          };
        }
        const last = current.week + requestedWeeks - 1;
        if (last > periodWindow.end) {
          const most = periodWindow.end - current.week + 1;
          return yield* QuerySelectionInvalid.make({
            detail: `This league's season ends at week ${String(periodWindow.end)}, and ${String(requestedWeeks)} weeks from week ${String(current.week)} reaches week ${String(last)}. Ask for at most ${String(most)} weeks.`,
          });
        }
        const opponents = new Map<string, Map<number, PlayerWeekOpponent>>();
        const record = (
          providerPlayerKey: string,
          week: number,
          opponent: PlayerWeekOpponent | undefined,
        ): void => {
          if (opponent === undefined) {
            return;
          }
          const byWeek = opponents.get(providerPlayerKey) ?? new Map<number, PlayerWeekOpponent>();
          byWeek.set(week, opponent);
          opponents.set(providerPlayerKey, byWeek);
        };
        const weeks = Array.from({ length: requestedWeeks }, (_, index) => current.week + index);
        if (weekFactsWeek !== undefined && weeks.includes(weekFactsWeek)) {
          for (const providerPlayerKey of playerKeys) {
            const fact = weekFacts.get(providerPlayerKey);
            if (fact?.plays === true) {
              record(providerPlayerKey, weekFactsWeek, fact.opponent);
            }
          }
        }
        for (const week of weeks) {
          if (week === weekFactsWeek) {
            continue;
          }
          const outcome = yield* readOutcome(
            context,
            "player_weeks",
            context.provider.readPlayerWeekOpponents({
              ...providerIdentity(context),
              providerLeagueKey: context.owned.team.providerLeagueKey,
              providerPlayerKeys: playerKeys,
              week: { week },
            }),
          );
          if (outcome._tag === "unsupported") {
            return { status: "unavailable" as const, detail: outcome.detail };
          }
          if (outcome._tag === "failed") {
            return { status: "unavailable" as const, detail: outcome.failure.message };
          }
          for (const fact of outcome.value) {
            if (fact.plays) {
              record(fact.providerPlayerKey, fact.week, fact.opponent);
            }
          }
        }
        return {
          status: "available" as const,
          basis: "week" as const,
          weeks: { first: current.week, last },
          opponents,
          observedAt: yield* DateTime.now,
        };
      });

    const readPoolGamesOverWindow = (
      context: TeamContext,
      window: SummaryScheduleWindow,
    ): Effect.Effect<PoolGames, QueryConnectionNotReady | QueryPersistenceFailed> =>
      Effect.gen(function* () {
        const professionalGames = yield* readProfessionalScheduleGames({
          calendar,
          league: context.owned.team.league,
          from: window.start,
          to: window.end,
        });
        return professionalGames.status === "available"
          ? {
              status: "available" as const,
              basis: "date" as const,
              window,
              games: professionalGames.games,
              observedAt: professionalGames.observedAt,
              unresolvedTeamCount: professionalGames.unresolvedTeamCount,
            }
          : { status: "unavailable" as const, detail: professionalGames.detail };
      });

    const readPoolGames = (
      context: TeamContext,
      leagueOutcome: ReadOutcome<ProviderLeagueSettings> | undefined,
    ): Effect.Effect<PoolGames, QueryConnectionNotReady | QueryPersistenceFailed> =>
      Effect.gen(function* () {
        if (leagueOutcome === undefined || leagueOutcome._tag !== "ok") {
          return {
            status: "unavailable" as const,
            detail:
              "The league settings could not be read, so no scoring window bounds the pool's games.",
          };
        }
        const league = leagueOutcome.value;
        const period = currentPeriod(league.periodWindow);
        let weekDates: { readonly start: string; readonly end: string } | undefined;
        if (period !== undefined) {
          const matchupOutcome = yield* readOutcome(
            context,
            "matchups",
            context.provider.readMatchups({
              ...providerIdentity(context),
              providerLeagueKey: context.owned.team.providerLeagueKey,
              period,
            }),
          );
          if (matchupOutcome._tag === "ok") {
            weekDates = publishedWeekWindow(undefined, matchupOutcome.value);
          }
        }
        const window = searchGamesWindow({ league, period, weekDates });
        if (window === undefined) {
          return {
            status: "unavailable" as const,
            detail:
              "Your league publishes neither a scoring period nor a current date for this league, so no window bounds the pool's games.",
          };
        }
        return yield* readPoolGamesOverWindow(context, window);
      });

    const resolveStatRef = (
      context: TeamContext,
      stat: StatRef,
    ): Effect.Effect<StatRefResolution, QueryError> =>
      Effect.gen(function* () {
        const outcome = yield* readLeague(context);
        if (outcome._tag !== "ok") {
          return {
            _tag: "unavailable" as const,
            detail:
              outcome._tag === "failed"
                ? outcome.failure.message
                : "Your league reported no league scoring categories.",
          };
        }
        const categoryCache = new Map<number, StatRef>();
        const configured = configuredCategories(outcome.value);
        for (const category of EffectArray.filter(
          configured,
          (entry) => entry.scoring === "scoring",
        )) {
          const ref = yield* statRefFor(context, tokens, categoryCache, category.statId);
          if (ref === stat) {
            return { _tag: "resolved" as const, statId: category.statId };
          }
        }
        for (const category of EffectArray.filter(
          configured,
          (entry) => entry.scoring === "informational",
        )) {
          const ref = yield* statRefFor(context, tokens, categoryCache, category.statId);
          if (ref === stat) {
            return { _tag: "informational" as const, name: category.name };
          }
        }
        return { _tag: "unknown" as const };
      });

    const draftProvenance = (
      context: TeamContext,
      fetchedAt: DateTime.Utc,
      playerKeys: ReadonlyArray<string>,
      resource: string,
    ): Effect.Effect<DraftProvenanceRead, QueryConnectionNotReady | QueryPersistenceFailed> =>
      Effect.gen(function* () {
        if (playerKeys.length === 0) {
          return { lookup: () => notPublishedDraft };
        }
        const outcome = yield* readOutcome(
          context,
          "draft_results",
          context.provider.readDraftResults({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
          }),
        );
        if (outcome._tag === "unsupported") {
          return {
            lookup: () => notPublishedDraft,
            coverage: unsupportedCoverage(resource, "draft_results", fetchedAt, outcome.detail),
          };
        }
        if (outcome._tag === "failed") {
          return {
            lookup: () => notPublishedDraft,
            coverage: degradedCoverage(
              resource,
              "draft_results",
              fetchedAt,
              outcome.failure.message,
            ),
            failures: [outcome.failure],
          };
        }
        if (outcome.value.length === 0) {
          return {
            lookup: () => notPublishedDraft,
            coverage: unsupportedCoverage(
              resource,
              "draft_results",
              fetchedAt,
              "Your league published no draft picks, so no player's draft provenance is known.",
            ),
          };
        }
        const teamsOutcome = yield* readOutcome(
          context,
          "league_teams",
          context.provider.readLeagueTeams({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
          }),
        );
        const teamNameByKey = new Map(
          teamsOutcome._tag === "ok"
            ? EffectArray.map(
                teamsOutcome.value,
                (team) => [team.providerTeamKey, team.name] as const,
              )
            : [],
        );
        const teamKeys = [
          ...new Set(EffectArray.map(outcome.value, (pick) => pick.providerTeamKey)),
        ];
        const teamRefs = yield* tokens.sealCounterpartyRefs({
          userId: context.userId,
          leagueKey: context.owned.team.providerLeagueKey,
          teamKeys,
        });
        const teamRefByKey = new Map(
          EffectArray.map(
            teamKeys,
            (key, index) => [key, EffectArray.getUnsafe(teamRefs, index)] as const,
          ),
        );
        const picks = new Map(
          EffectArray.map(outcome.value, (pick) => [pick.providerPlayerKey, pick] as const),
        );
        const draftSeason = context.owned.team.season;
        return {
          lookup: (providerPlayerKey: string) => {
            const pick = picks.get(providerPlayerKey);
            if (pick === undefined) {
              return { status: "undrafted" as const };
            }
            const team = teamRefByKey.get(pick.providerTeamKey);
            if (team === undefined) {
              throw new Error("Every draft pick team key must seal a counterparty reference.");
            }
            const name = teamNameByKey.get(pick.providerTeamKey);
            return {
              status: "drafted" as const,
              draftRound: pick.round,
              overallPick: pick.pick,
              draftedBy: { team, ...(name === undefined ? {} : { name }) },
              draftSeason,
            };
          },
          coverage: coverage(
            resource,
            "draft_results",
            fetchedAt,
            undefined,
            teamsOutcome._tag === "ok"
              ? "Draft provenance comes from one draft-history read and one league-teams read for the whole response, not one read per player."
              : "Draft provenance comes from one draft-history read for the whole response, not one read per player; the league's team names could not be read.",
          ),
          ...(teamsOutcome._tag === "failed" ? { failures: [teamsOutcome.failure] } : {}),
        };
      });

    const transactionIdentityIndex = (
      context: TeamContext,
      fetchedAt: DateTime.Utc,
      coverageEntries: Array<QueryCoverage>,
      unresolvedKeys: ReadonlyArray<string>,
    ): Effect.Effect<
      ReadonlyMap<string, TransactionIdentity>,
      QueryConnectionNotReady | QueryPersistenceFailed
    > =>
      Effect.gen(function* () {
        const wanted = new Set(unresolvedKeys);
        const identities = new Map<string, TransactionIdentity>();
        if (wanted.size === 0) {
          return identities;
        }
        const outcome = yield* readOutcome(
          context,
          "transactions",
          context.provider.readTransactions({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
            providerTeamKey: undefined,
            limit: 50,
          }),
        );
        if (outcome._tag !== "ok") {
          coverageEntries.push(
            outcome._tag === "failed"
              ? degradedCoverage("players", "transactions", fetchedAt, outcome.failure.message)
              : unsupportedCoverage("players", "transactions", fetchedAt),
          );
          return identities;
        }
        for (const transaction of outcome.value) {
          for (const player of transaction.players) {
            if (!wanted.has(player.providerPlayerKey) || identities.has(player.providerPlayerKey)) {
              continue;
            }
            const identity = playerIdentity(player);
            if (identity !== undefined) {
              identities.set(player.providerPlayerKey, {
                identity,
                eligiblePositions: player.eligiblePositions,
              });
            }
          }
        }
        if (identities.size > 0) {
          coverageEntries.push(
            coverage(
              "players",
              "transactions",
              fetchedAt,
              undefined,
              "Identity for players outside the current roster comes from transaction history.",
            ),
          );
        }
        return identities;
      });

    const openOffset = (
      userId: UserId,
      fingerprint: string,
      cursor: string | undefined,
      now: DateTime.Utc,
    ): Effect.Effect<number, QueryError> =>
      cursor === undefined
        ? Effect.succeed(0)
        : tokens.openCursor({ userId, fingerprint, cursor, now });

    const calendarSchedulePeriod = (
      context: TeamContext,
      league: ProviderLeagueSettings,
      period: QueryPeriod,
      failures: QueryFailure[],
    ): Effect.Effect<
      ProviderSchedulePeriod | undefined,
      QueryConnectionNotReady | QueryPersistenceFailed
    > =>
      Effect.gen(function* () {
        if (league.rosterCoverage === "week") {
          return { type: "week" as const, week: period.week };
        }
        const matchupOutcome = yield* readOutcome(
          context,
          "matchups",
          context.provider.readMatchups({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
            period,
          }),
        );
        if (matchupOutcome._tag === "failed") {
          failures.push(matchupOutcome.failure);
        }
        if (matchupOutcome._tag !== "ok") {
          return undefined;
        }
        const dates = publishedWeekWindow(undefined, matchupOutcome.value);
        return dates === undefined ? undefined : { type: "date" as const, ...dates };
      });

    const calendarGames = (
      context: TeamContext,
      league: ProviderLeagueSettings,
      input: GetCalendarInput,
      failures: QueryFailure[],
    ): Effect.Effect<
      NonNullable<CalendarData["games"]>,
      QueryConnectionNotReady | QueryPersistenceFailed
    > =>
      Effect.gen(function* () {
        const period = input.period;
        if (period === undefined) {
          throw new Error("Calendar games are read only for a requested period");
        }
        if (context.provider.readLeagueGames !== undefined) {
          const leagueGames = yield* readOutcome(
            context,
            "league_games",
            context.provider.readLeagueGames({
              ...providerIdentity(context),
              providerLeagueKey: context.owned.team.providerLeagueKey,
              week: { week: period.week },
            }),
          );
          if (leagueGames._tag === "ok" && leagueGames.value.length > 0) {
            return {
              status: "available" as const,
              period,
              observedAt: yield* DateTime.now,
              ...calendarTeamsFromLeagueGames(leagueGames.value, input.proTeams),
            };
          }
          if (leagueGames._tag === "failed") {
            failures.push(leagueGames.failure);
          }
        }
        const schedulePeriod = yield* calendarSchedulePeriod(context, league, period, failures);
        if (schedulePeriod === undefined) {
          return { status: "unsupported" as const, reason: "not_published" as const };
        }
        const outcome = yield* readOutcome(
          context,
          "roster_schedule",
          readProviderOpponent({
            store: scheduleObservations,
            provider: context.provider,
            material: providerIdentity(context),
            teamId: context.owned.team.id,
            sport: context.owned.team.sport,
            providerTeamKey: context.owned.team.providerTeamKey,
            period: schedulePeriod,
          }),
        );
        if (outcome._tag === "failed") {
          failures.push(outcome.failure);
        }
        if (outcome._tag !== "ok") {
          return { status: "unsupported" as const, reason: "unavailable" as const };
        }
        return {
          status: "available" as const,
          period,
          observedAt: outcome.value.observedAt,
          ...calendarTeams(outcome.value.schedule, input.proTeams),
        };
      });

    const listTeams = Effect.fn("FantasyQueries.listTeams")(function* (
      userId: UserId,
      input: ListTeamsInput,
    ) {
      const teams = yield* connections
        .listTeams(userId)
        .pipe(Effect.mapError((cause) => QueryPersistenceFailed.make({ cause })));
      const rows = sortWithComparator(
        EffectArray.map(
          EffectArray.filter(
            teams,
            (team) =>
              (input.sport === undefined || team.sport === input.sport) &&
              (input.season === undefined || team.season === input.season) &&
              (input.connection === undefined || team.connectionId === input.connection),
          ),
          (team) => ({
            team: team.id,
            connection: team.connectionId,
            provider: team.provider,
            league: team.league,
            sport: team.sport,
            season: team.season,
            name: team.name,
            availability: team.availability,
            automation: team.automation,
            lastSeenAt: team.lastSeenAt,
          }),
        ),
        (left, right) =>
          left.league.localeCompare(right.league) ||
          left.name.localeCompare(right.name) ||
          left.team.localeCompare(right.team),
      );
      const fingerprintValue = yield* queryFingerprint(
        EffectArray.join(
          [
            "list_teams",
            `sport=${input.sport ?? ""}`,
            `season=${input.season === undefined ? "" : String(input.season)}`,
            `connection=${input.connection ?? ""}`,
            "order=league,name,id",
          ],
          "|",
        ),
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      return yield* fitPage({
        schema: ListTeamsData,
        rows,
        offset,
        limit: input.limit ?? 50,
        resource: "teams",
        groups: undefined,
        remedy: "Request a smaller limit. Every team row is already compact.",
        build: (pageRows, page) => ({
          status: "ok" as const,
          teams: [...pageRows],
          page,
          budget: queryBudget,
        }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: (row) => row.team,
      });
    });

    const getCalendar = Effect.fn("FantasyQueries.getCalendar")(function* (
      userId: UserId,
      input: GetCalendarInput,
    ) {
      const context = yield* loadContext(userId, input.team);
      const team = queryTeam(context.owned);
      const fetchedAt = yield* DateTime.now;
      const outcome = yield* readLeague(context);
      if (outcome._tag !== "ok") {
        return calendarWithoutWeekWindow(team, fetchedAt, outcome);
      }
      const league = outcome.value;
      const window = league.periodWindow;
      if (window === undefined) {
        return calendarWithoutWeekWindow(team, fetchedAt, outcome);
      }
      if (window.end < window.start) {
        return calendarWithoutWeekWindow(team, fetchedAt, {
          _tag: "failed",
          failure: {
            code: "provider_invalid_response",
            resource: "league",
            message: "Your league period range is invalid.",
          },
        });
      }
      const periods = Array.from({ length: window.end - window.start + 1 }, (_, index) => {
        const week = window.start + index;
        return { week, isCurrent: week === window.current };
      });
      if (input.period !== undefined && withinPeriodWindow(window, input.period) === false) {
        return yield* QuerySelectionInvalid.make({
          detail: "The requested period is outside the linked league's season.",
        });
      }
      const failures: QueryFailure[] = [];
      const games =
        input.period === undefined
          ? undefined
          : yield* calendarGames(context, league, input, failures);
      const fingerprintValue = yield* queryFingerprint(
        EffectArray.join(
          [
            "calendar",
            `team=${input.team}`,
            `period=${input.period === undefined ? "" : String(input.period.week)}`,
            `proTeams=${EffectArray.join([...(input.proTeams ?? [])].sort(), ",")}`,
            "order=week",
          ],
          "|",
        ),
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      const base = {
        status: "ok" as const,
        team,
        week: leagueWeek(league),
        dates: {
          ...(league.startDate === undefined ? {} : { start: league.startDate }),
          ...(league.endDate === undefined ? {} : { end: league.endDate }),
        },
        ...(games === undefined ? {} : { games }),
        coverage: [coverage("league", "league_settings", fetchedAt)],
        failures,
        budget: queryBudget,
      };
      return yield* fitPage({
        schema: CalendarSchema,
        rows: periods,
        offset,
        limit: 30,
        resource: "periods",
        groups: undefined,
        remedy: "Request a smaller limit.",
        build: (pageRows, page) => ({ ...base, periods: [...pageRows], page }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: (row) => `week:${String(row.week)}`,
      });
    });

    const getLeague = Effect.fn("FantasyQueries.getLeague")(function* (
      userId: UserId,
      input: GetLeagueInput,
    ) {
      const context = yield* loadContext(userId, input.team);
      const team = queryTeam(context.owned);
      const groups = [...new Set(input.groups ?? defaultLeagueGroups)];
      if (groups.length === 0) {
        return yield* QuerySelectionInvalid.make({
          detail: "Select at least one league group.",
        });
      }
      const presentation = input.standingsDetail ?? "compact";
      if (input.standingsDetail !== undefined && !groups.includes("standings")) {
        return yield* QuerySelectionInvalid.make({
          detail:
            "`standingsDetail` applies only when the `standings` group is requested. Add `standings` to `groups`, or omit `standingsDetail`.",
        });
      }
      const fetchedAt = yield* DateTime.now;
      const outcome = yield* readLeague(context);
      if (outcome._tag !== "ok") {
        return leagueWithoutData(team, groups, fetchedAt, outcome);
      }
      const league = outcome.value;
      const includeScoring = groups.includes("scoring");
      const scoring = includeScoring ? yield* scoringCategories(context, tokens, league) : [];
      const standingsOutcome = groups.includes("standings")
        ? yield* readOutcome(
            context,
            "standings",
            context.provider.readStandings({
              ...providerIdentity(context),
              providerLeagueKey: context.owned.team.providerLeagueKey,
            }),
          )
        : undefined;
      const categoryLabelsByStat = categoryLabels(league);
      const standingTable =
        standingsOutcome?._tag === "ok"
          ? yield* standingRows(
              context,
              tokens,
              standingsOutcome.value,
              presentation === "compact" ? undefined : categoryLabelsByStat,
              acquisitionLimitValues(league),
            )
          : { rows: [] as ReadonlyArray<StandingRow>, omittedCategoryCount: 0 };
      const standingsRows = standingTable.rows;
      const standingsFormat = league.format;
      const draftOutcome = groups.includes("draft_history")
        ? yield* readOutcome(
            context,
            "draft_results",
            context.provider.readDraftResults({
              ...providerIdentity(context),
              providerLeagueKey: context.owned.team.providerLeagueKey,
            }),
          )
        : undefined;
      const leagueTeamsOutcome =
        draftOutcome?._tag === "ok"
          ? yield* readOutcome(
              context,
              "league_teams",
              context.provider.readLeagueTeams({
                ...providerIdentity(context),
                providerLeagueKey: context.owned.team.providerLeagueKey,
              }),
            )
          : undefined;
      const draftPicks =
        draftOutcome?._tag === "ok"
          ? yield* draftPickRows(
              context,
              tokens,
              draftOutcome.value,
              leagueTeamsOutcome?._tag === "ok" ? leagueTeamsOutcome.value : [],
            )
          : [];
      const draftPaged = groups.includes("draft_history") && draftOutcome?._tag === "ok";
      const standingsPaged = groups.includes("standings") && !draftPaged;
      const pagedResource = draftPaged ? "draft_history" : standingsPaged ? "standings" : "scoring";
      const fingerprintValue = yield* queryFingerprint(
        `league|team=${input.team}|groups=${EffectArray.join([...groups].sort(), ",")}|standings=${standingsPaged ? presentation : "none"}|paged=${pagedResource}|order=${draftPaged ? "draft_pick" : standingsPaged ? "rank" : "stat_id"}`,
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      const failures: QueryFailure[] = [];
      const coverageEntries: QueryCoverage[] = [coverage("league", "league_settings", fetchedAt)];
      if (groups.includes("scoring")) {
        coverageEntries.push(coverage("scoring", "league_settings", fetchedAt));
      }
      if (standingsOutcome !== undefined) {
        coverageEntries.push(
          standingsOutcome._tag === "ok"
            ? coverage("standings", "standings", fetchedAt)
            : standingsOutcome._tag === "unsupported"
              ? unsupportedCoverage("standings", "standings", fetchedAt, standingsOutcome.detail)
              : degradedCoverage(
                  "standings",
                  "standings",
                  fetchedAt,
                  standingsOutcome.failure.message,
                ),
        );
        if (standingsOutcome._tag === "failed") {
          failures.push(standingsOutcome.failure);
        }
      }
      if (draftOutcome !== undefined) {
        coverageEntries.push(
          draftOutcome._tag === "ok"
            ? coverage("draft_history", "draft_results", fetchedAt)
            : draftOutcome._tag === "unsupported"
              ? unsupportedCoverage(
                  "draft_history",
                  "draft_results",
                  fetchedAt,
                  draftOutcome.detail,
                )
              : degradedCoverage(
                  "draft_history",
                  "draft_results",
                  fetchedAt,
                  draftOutcome.failure.message,
                ),
        );
        if (draftOutcome._tag === "failed") {
          failures.push(draftOutcome.failure);
        }
      }
      if (leagueTeamsOutcome !== undefined) {
        coverageEntries.push(
          leagueTeamsOutcome._tag === "ok"
            ? coverage("league_teams", "league_teams", fetchedAt)
            : leagueTeamsOutcome._tag === "unsupported"
              ? unsupportedCoverage(
                  "league_teams",
                  "league_teams",
                  fetchedAt,
                  leagueTeamsOutcome.detail,
                )
              : degradedCoverage(
                  "league_teams",
                  "league_teams",
                  fetchedAt,
                  leagueTeamsOutcome.failure.message,
                ),
        );
        if (leagueTeamsOutcome._tag === "failed") {
          failures.push(leagueTeamsOutcome.failure);
        }
      }
      const base = {
        status: "ok" as const,
        team,
        week: leagueWeek(league),
        ...(groups.includes("overview") ? { overview: leagueOverview(league) } : {}),
        ...(groups.includes("roster_rules") ? { rosterRules: rosterRules(league) } : {}),
        ...(league.playerSearch === undefined
          ? {}
          : {
              playerSearch: {
                status: league.playerSearch.status,
                sorts: [...league.playerSearch.sorts],
                windows: [...league.playerSearch.windows],
                games:
                  gameSources.sourceFor(context.owned.team.league) === undefined
                    ? {
                        status: "scoring_week" as const,
                        detail:
                          'This league counts games by scoring week. Ask `search_players` with `gamesWindow: {kind: "current"}` or `{kind: "next_weeks", weeks: N}`; it refuses a date window.',
                      }
                    : {
                        status: "date_window" as const,
                        detail:
                          'This league has a dated professional schedule. Ask `search_players` with `gamesWindow: {kind: "current"}` or `{start, end}` dates; it refuses a week window.',
                      },
                detail: league.playerSearch.detail,
              },
            }),
        coverage: coverageEntries,
        failures,
        budget: queryBudget,
      };
      if (draftPaged) {
        return yield* fitPage({
          schema: LeagueSchema,
          rows: draftPicks,
          offset,
          limit: input.limit ?? 20,
          resource: "draft_history.picks",
          groups,
          remedy:
            "Request the `draft_history` group without the other groups for the most picks per page.",
          build: (pageRows, page) => ({
            ...base,
            ...(includeScoring ? { scoring } : {}),
            ...(standingsOutcome === undefined
              ? {}
              : {
                  standings: standingsData(
                    standingsOutcome,
                    standingsRows,
                    standingTable.omittedCategoryCount,
                    standingsFormat,
                    presentation,
                    acquisitionLimitsOf(league),
                  ),
                }),
            draftHistory: draftHistoryData(draftOutcome, pageRows, league.draftStatus),
            page,
          }),
          makeNext: (nextOffset) =>
            tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
          recordLabel: (pick) => `${String(pick.round)}.${String(pick.pick)}`,
        });
      }
      if (standingsPaged && standingsOutcome !== undefined) {
        return yield* fitPage({
          schema: LeagueSchema,
          rows: standingsRows,
          offset,
          limit: input.limit ?? 20,
          resource: "standings.teams",
          groups,
          remedy:
            "Request the `standings` group without the other groups or `scoring`, or use `standingsDetail: compact`.",
          build: (pageRows, page) => ({
            ...base,
            ...(includeScoring ? { scoring } : {}),
            ...(draftOutcome === undefined
              ? {}
              : { draftHistory: draftHistoryData(draftOutcome, draftPicks, league.draftStatus) }),
            standings: standingsData(
              standingsOutcome,
              [...pageRows],
              standingTable.omittedCategoryCount,
              standingsFormat,
              presentation,
              acquisitionLimitsOf(league),
            ),
            page,
          }),
          makeNext: (nextOffset) =>
            tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
          recordLabel: (row) => row.team,
        });
      }
      return yield* fitPage({
        schema: LeagueSchema,
        rows: groups.includes("scoring") ? scoring : [],
        offset,
        limit: input.limit ?? scoring.length,
        resource: "scoring",
        groups,
        remedy: "Request the `scoring` group without the other groups, or a smaller limit.",
        build: (pageRows, page) => ({
          ...base,
          ...(standingsOutcome === undefined
            ? {}
            : {
                standings: standingsData(
                  standingsOutcome,
                  standingsRows,
                  standingTable.omittedCategoryCount,
                  standingsFormat,
                  presentation,
                  acquisitionLimitsOf(league),
                ),
              }),
          ...(draftOutcome === undefined
            ? {}
            : { draftHistory: draftHistoryData(draftOutcome, draftPicks, league.draftStatus) }),
          scoring: [...pageRows],
          page,
        }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: (row) => row.stat,
      });
    });

    const getLeagueRosters = (
      userId: UserId,
      context: TeamContext,
      input: GetRostersInput,
    ): Effect.Effect<RosterResult, QueryError> =>
      Effect.gen(function* () {
        const team = queryTeam(context.owned);
        const detail: RosterDetail = input.detail ?? "compact";
        const fetchedAt = yield* DateTime.now;
        if (input.period !== undefined) {
          return yield* QuerySelectionInvalid.make({
            detail:
              'A `scope: "league"` roster read returns your league\'s current coverage for every team. Your league publishes no league-wide roster for a selected week, and Lineupgrade will not read the teams one at a time, so omit `period` or use `scope: "team"` for one linked team\'s exact week.',
          });
        }
        const leagueKey = context.owned.team.providerLeagueKey;
        const outcome = yield* readOutcome(
          context,
          "roster",
          context.provider.readLeagueRosters({
            ...providerIdentity(context),
            providerLeagueKey: leagueKey,
          }),
        );
        if (outcome._tag !== "ok") {
          return leagueRostersWithoutData(team, fetchedAt, outcome);
        }
        const ownedKeys = yield* repository.readLeagueOwnedTeamKeys({
          userId,
          provider: context.owned.connection.provider,
          providerLeagueKey: leagueKey,
        });
        const rosters = outcome.value;
        const teamRefs = yield* tokens.sealCounterpartyRefs({
          userId,
          leagueKey,
          teamKeys: EffectArray.map(rosters, (roster) => roster.providerTeamKey),
        });
        const playerRefs = yield* tokens.sealPlayerRefs({
          userId,
          leagueKey,
          playerKeys: EffectArray.flatMap(rosters, (roster) => {
            const flatMapped1 = EffectArray.map(
              roster.players,
              (player) => player.providerPlayerKey,
            );
            return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
          }),
        });
        const owned = new Set(ownedKeys);
        const batchCoverage = rosters[0]?.coverage;
        if (batchCoverage === undefined) {
          throw new Error("A league roster read returns at least one team roster.");
        }
        const projectedRanks = new Map<string, number | null>();
        const weekFailures: QueryFailure[] = [];
        if (
          batchCoverage.type === "week" &&
          context.provider.capabilities.projections.sports.includes(context.owned.team.sport)
        ) {
          const weekOutcome = yield* readOutcome(
            context,
            "player_weeks",
            context.provider.readPlayerWeeks({
              ...providerIdentity(context),
              providerLeagueKey: leagueKey,
              providerPlayerKeys: EffectArray.flatMap(rosters, (roster) => {
                const flatMapped2 = EffectArray.map(
                  roster.players,
                  (player) => player.providerPlayerKey,
                );
                return arrayValueIsArray(flatMapped2) ? flatMapped2 : [flatMapped2];
              }),
              week: { week: batchCoverage.week },
            }),
          );
          if (weekOutcome._tag === "ok") {
            for (const fact of weekOutcome.value) {
              projectedRanks.set(fact.providerPlayerKey, fact.projectedRank ?? null);
            }
          } else if (weekOutcome._tag === "failed") {
            weekFailures.push(weekOutcome.failure);
          }
        }
        let playerIndex = 0;
        const teams = EffectArray.map(rosters, (roster, index) => ({
          team: EffectArray.getUnsafe(teamRefs, index),
          name: roster.name,
          owned: owned.has(roster.providerTeamKey),
          players: EffectArray.map(roster.players, (player) => {
            const ref = EffectArray.getUnsafe(playerRefs, playerIndex);
            playerIndex += 1;
            return rosterRow(
              player,
              ref,
              detail,
              rosterWeek(player, roster.coverage, projectedRanks.get(player.providerPlayerKey)),
              "not_requested",
            );
          }),
        }));
        const rosterCoverage =
          batchCoverage.type === "week"
            ? coverage("roster", "league_rosters", fetchedAt, { week: batchCoverage.week })
            : coverage(
                "roster",
                "league_rosters",
                fetchedAt,
                undefined,
                `Date-scoped league rosters for ${batchCoverage.date}`,
              );
        const fingerprintValue = yield* queryFingerprint(
          `rosters|scope=league|team=${input.team}|detail=${detail}|order=team_key`,
        );
        const now = yield* DateTime.now;
        const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
        const pageSize = input.limit ?? 50;
        const base: Omit<LeagueRosterData, "teams" | "page"> = {
          status: "ok",
          scope: "league",
          team,
          ...(batchCoverage.type === "week" ? { period: { week: batchCoverage.week } } : {}),
          coverage: [rosterCoverage],
          failures: [],
          budget: playerListBudget,
        };
        return yield* fitPage({
          schema: LeagueRosterSchema,
          rows: teams,
          offset,
          limit: pageSize,
          pageSize,
          total: teams.length,
          budget: playerListBudget,
          resource: "roster.teams",
          groups: [detail],
          remedy:
            "Request fewer teams with `limit`, or use `detail: compact`. A league page keeps every team's roster whole.",
          build: (pageRows, page) => ({ ...base, teams: [...pageRows], page }),
          makeNext: (nextOffset) =>
            tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
          recordLabel: (row) => row.team,
        });
      });

    const getRosters = Effect.fn("FantasyQueries.getRosters")(function* (
      userId: UserId,
      input: GetRostersInput,
    ) {
      const context = yield* loadContext(userId, input.team);
      if ((input.scope ?? "team") === "league") {
        return yield* getLeagueRosters(userId, context, input);
      }
      const team = queryTeam(context.owned);
      const detail: RosterDetail = input.detail ?? "compact";
      const fetchedAt = yield* DateTime.now;
      const leagueOutcome = yield* readLeague(context);
      if (
        input.period !== undefined &&
        leagueOutcome._tag === "ok" &&
        withinPeriodWindow(leagueOutcome.value.periodWindow, input.period) === false
      ) {
        return yield* QuerySelectionInvalid.make({
          detail: "The requested period is outside the linked league's season.",
        });
      }
      const window = leagueOutcome._tag === "ok" ? leagueOutcome.value.periodWindow : undefined;
      const period = input.period ?? currentPeriod(window);
      const readRoster = (
        requested: { readonly week: number } | undefined,
      ): Effect.Effect<
        ReadOutcome<ProviderRoster>,
        QueryConnectionNotReady | QueryPersistenceFailed
      > =>
        readOutcome(
          context,
          "roster",
          context.provider.readRoster({
            ...providerIdentity(context),
            providerTeamKey: context.owned.team.providerTeamKey,
            period: providerRosterPeriod(requested),
          }),
        );
      let rosterOutcome = yield* readRoster(period);
      if (
        rosterOutcome._tag === "failed" &&
        rosterOutcome.failure.code === "period_unavailable" &&
        input.period === undefined
      ) {
        const current = yield* readRoster(undefined);
        if (current._tag === "ok" && current.value.coverage.type === "date") {
          rosterOutcome = current;
        }
      }
      if (rosterOutcome._tag !== "ok") {
        return rosterWithoutData(
          team,
          period,
          fetchedAt,
          rosterOutcome,
          leagueOutcome,
          detail === "full" ? ownerNoteOf(context.owned.team) : undefined,
        );
      }
      const roster = rosterOutcome.value;
      const rosterCoverage =
        roster.coverage.type === "week"
          ? coverage("roster", "roster", fetchedAt, { week: roster.coverage.week })
          : coverage(
              "roster",
              "roster",
              fetchedAt,
              undefined,
              `Date-scoped roster for ${roster.coverage.date}`,
            );
      const periodKey =
        roster.coverage.type === "week"
          ? String(roster.coverage.week)
          : `date:${roster.coverage.date}`;
      const currentWeek = window?.current;
      const weekFailures: QueryFailure[] = [];
      const projectedRanks = new Map<string, number | null>();
      if (
        roster.coverage.type === "week" &&
        roster.coverage.week === currentWeek &&
        context.provider.capabilities.projections.sports.includes(context.owned.team.sport)
      ) {
        const weekOutcome = yield* readOutcome(
          context,
          "player_weeks",
          context.provider.readPlayerWeeks({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
            providerPlayerKeys: EffectArray.map(
              roster.players,
              (player) => player.providerPlayerKey,
            ),
            week: { week: roster.coverage.week },
          }),
        );
        if (weekOutcome._tag === "ok") {
          for (const fact of weekOutcome.value) {
            projectedRanks.set(fact.providerPlayerKey, fact.projectedRank ?? null);
          }
        } else if (weekOutcome._tag === "failed") {
          weekFailures.push(weekOutcome.failure);
        }
      }
      const players = yield* Effect.forEach(
        roster.players,
        (player) =>
          rosterPlayer(
            context,
            tokens,
            player,
            detail,
            rosterWeek(player, roster.coverage, projectedRanks.get(player.providerPlayerKey)),
            startingStatusOf(player.startingLineup),
          ),
        { concurrency: 1 },
      );
      const fingerprintValue = yield* queryFingerprint(
        `rosters|team=${input.team}|period=${periodKey}|detail=${detail}|order=slot,player`,
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      const occupancy =
        leagueOutcome._tag === "ok"
          ? rosterOccupancy({
              rule: rosterRuleOf(
                leagueOutcome.value.rosterConstraints,
                leagueOutcome.value.rosterPositions,
              ),
              players: rosterPlacePlayers(roster.players),
            })
          : undefined;
      const base: Omit<RosterData, "players" | "page"> = {
        status: "ok",
        scope: "team",
        team,
        ...(roster.coverage.type === "week" ? { period: { week: roster.coverage.week } } : {}),
        coverage: [leagueCoverage(leagueOutcome, fetchedAt), rosterCoverage],
        ...(occupancy === undefined
          ? {}
          : { places: occupancy.places, reserve: occupancy.reserve }),
        ...(detail === "full" ? { ownerNote: ownerNoteOf(context.owned.team) } : {}),
        failures: [...leagueFailure(leagueOutcome), ...weekFailures],
        budget: queryBudget,
      };
      return yield* fitPage({
        schema: RosterSchema,
        rows: players,
        offset,
        limit: input.limit ?? 50,
        resource: "roster.players",
        groups: [detail],
        remedy: "Use `detail: compact` or request a smaller limit.",
        build: (pageRows, page) => ({ ...base, players: [...pageRows], page }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: (row) => row.player,
      });
    });

    const searchPlayers = Effect.fn("FantasyQueries.searchPlayers")(function* (
      userId: UserId,
      input: SearchPlayersInput,
    ) {
      const query = input.query?.trim();
      if (query === "") {
        return yield* QuerySelectionInvalid.make({
          detail:
            "The player search query must contain at least one visible character. Omit the query to search the whole available player pool.",
        });
      }
      const context = yield* loadContext(userId, input.team);
      const team = queryTeam(context.owned);
      const fetchedAt = yield* DateTime.now;
      const availability = input.availability ?? "all";
      const detail = input.detail ?? "compact";
      const sort = input.sort ?? "name";
      const requestedWindow: ProviderStatPeriod | undefined =
        input.window === undefined ? undefined : normalizeStatPeriod(input.window);
      const playerSearch = context.provider.capabilities.playerSearch;
      if (!playerSearch.sorts.includes(sort)) {
        return yield* QuerySelectionInvalid.make({
          detail: `Your league does not accept the \`${sort}\` player sort. Choose one of: ${EffectArray.join(playerSearch.sorts, ", ")}.`,
        });
      }
      if (requestedWindow?.kind === "week" && !playerSearch.weeklyOrderingValues) {
        return yield* QuerySelectionInvalid.make({
          detail:
            "Your league's player search publishes no weekly rank or stat value, so a weekly ordering cannot be shown in the rows. Use a season window, or sort by name, position, or ownership.",
        });
      }
      let leagueOutcome: ReadOutcome<ProviderLeagueSettings> | undefined;
      let formWindow: RecentFormWindow | undefined;
      if (sort === "recent_rank") {
        leagueOutcome = yield* readLeague(context);
        if (leagueOutcome._tag !== "ok") {
          return searchWithoutData(team, fetchedAt, leagueOutcome);
        }
        const leagueSearch = leagueOutcome.value.playerSearch;
        if (leagueSearch === undefined || leagueSearch.status === "unverified") {
          return yield* QuerySelectionInvalid.make({
            detail:
              leagueSearch?.detail ??
              "This league's recent-form windows could not be verified, so they cannot order the pool. Order by ownership, a season rank, or a season stat instead.",
          });
        }
        if (!leagueSearch.sorts.includes("recent_rank")) {
          return yield* QuerySelectionInvalid.make({
            detail: `${leagueSearch.detail} Order the pool by ownership, a season rank, or a season stat instead.`,
          });
        }
        if (requestedWindow === undefined) {
          return yield* QuerySelectionInvalid.make({
            detail: `A recent-form ordering needs a window. ${leagueSearch.detail}`,
          });
        }
        if (requestedWindow.kind !== "last_days" && requestedWindow.kind !== "last_weeks") {
          return yield* QuerySelectionInvalid.make({
            detail: `Recent form is ordered over the last N days or weeks, not ${describeStatWindow(requestedWindow)}. ${leagueSearch.detail} The season rank order is \`actual_rank\`.`,
          });
        }
        formWindow = EffectOption.getOrUndefined(
          EffectArray.findFirst(leagueSearch.windows, (window) =>
            sameStatWindow(window, requestedWindow),
          ),
        );
        if (formWindow === undefined) {
          const nearest = nearestStatWindow(requestedWindow, leagueSearch.windows);
          return yield* QuerySelectionInvalid.make({
            detail: `${leagueSearch.detail}${
              nearest === undefined
                ? " Order the pool by ownership, a season rank, or a season stat instead."
                : ` The nearest window is ${describeStatWindow(nearest)}; ask for it.`
            }`,
          });
        }
      } else if (requestedWindow !== undefined && requestedWindow.kind !== "season") {
        const weekly = requestedWindow.kind === "week" && sort === "stat";
        if (!weekly) {
          return yield* QuerySelectionInvalid.make({
            detail:
              sort === "stat"
                ? "A stat ordering reads a season value or a completed scoring week; a recent window orders the pool by recent rank instead."
                : "Recent windows order the pool by recent rank. Use sort `recent_rank` with that window, or omit `window`.",
          });
        }
      }
      if (sort === "stat" && input.stat === undefined) {
        return yield* QuerySelectionInvalid.make({
          detail:
            "A stat sort needs the scoring category reference from `get_league` in `stat`, or choose `actual_rank`, `overall_rank`, `ownership`, `position`, or `name`.",
        });
      }
      if (sort !== "stat" && input.stat !== undefined) {
        return yield* QuerySelectionInvalid.make({
          detail: "The `stat` reference is used only with sort `stat`.",
        });
      }
      const positions = new Set(input.positions ?? []);
      const orderingPositions =
        sort === "recent_rank" ? providerPositionCodes(positions) : undefined;
      let statId: number | undefined;
      if (input.stat !== undefined) {
        const resolved = yield* resolveStatRef(context, input.stat);
        if (resolved._tag === "unavailable") {
          return searchWithoutData(team, fetchedAt, {
            _tag: "failed",
            failure: {
              code: "league_unavailable",
              resource: "players",
              message: resolved.detail,
            },
          });
        }
        if (resolved._tag === "informational") {
          return yield* QuerySelectionInvalid.make({
            detail: `${resolved.name} is informational for this league: your league publishes it but the league does not score it, so it cannot order a scored search. Sort by one of this league's scoring categories, or by name, position, ownership, or your league rank.`,
          });
        }
        if (resolved._tag === "unknown") {
          return yield* QuerySelectionInvalid.make({
            detail:
              "The stat reference is not one of this league's scoring categories. Read `get_league` scoring and use one of those references.",
          });
        }
        statId = resolved.statId;
      }
      const outcome = yield* readOutcome(
        context,
        "players",
        context.provider.searchPlayers({
          ...providerIdentity(context),
          providerLeagueKey: context.owned.team.providerLeagueKey,
          sport: context.owned.team.sport,
          season: context.owned.team.season,
          query,
          availability,
          sort,
          statId,
          statType: requestedWindow?.kind === "week" ? "week" : "season",
          window: formWindow,
          positions: orderingPositions,
          limit: 50,
        }),
      );
      if (outcome._tag !== "ok") {
        return searchWithoutData(team, fetchedAt, outcome);
      }
      leagueOutcome = leagueOutcome ?? (yield* readLeague(context));
      const league = leagueOutcome._tag === "ok" ? leagueOutcome.value : undefined;
      const requestedGamesWindow = input.gamesWindow;
      const filtered = EffectArray.filter(
        outcome.value.players,
        (player) =>
          (availability === "all" || player.availability === availability) &&
          (positions.size === 0 ||
            positions.has(player.primaryPosition) ||
            positions.has(player.displayPosition) ||
            EffectArray.some(player.eligiblePositions, (position) => positions.has(position))),
      );
      const ordered = providerOrdered(context.provider, sort)
        ? filtered
        : sortWithComparator(filtered, (left, right) => comparePlayers(left, right, sort));
      const failures: QueryFailure[] = [];
      const draft =
        detail === "compact"
          ? undefined
          : yield* draftProvenance(
              context,
              fetchedAt,
              EffectArray.map(ordered, (player) => player.providerPlayerKey),
              "players",
            );
      for (const failure of draft?.failures ?? []) {
        failures.push(failure);
      }
      const currentWeek =
        league?.rosterCoverage === "week" ? currentPeriod(league.periodWindow) : undefined;
      const weekFacts = new Map<string, ProviderPlayerWeekFact>();
      let weekFactsWeek: number | undefined;
      if (currentWeek !== undefined) {
        const weekOutcome = yield* readOutcome(
          context,
          "player_weeks",
          context.provider.readPlayerWeeks({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
            providerPlayerKeys: EffectArray.map(ordered, (player) => player.providerPlayerKey),
            week: currentWeek,
          }),
        );
        if (weekOutcome._tag === "ok") {
          weekFactsWeek = currentWeek.week;
          for (const fact of weekOutcome.value) {
            weekFacts.set(fact.providerPlayerKey, fact);
          }
        } else if (weekOutcome._tag === "failed") {
          failures.push(weekOutcome.failure);
        }
      }
      const poolGames =
        requestedGamesWindow === undefined
          ? undefined
          : yield* readPoolGamesForWindow(
              context,
              requestedGamesWindow,
              leagueOutcome,
              EffectArray.map(ordered, (player) => player.providerPlayerKey),
              weekFacts,
              weekFactsWeek,
            );
      const publishesProjections = context.provider.capabilities.projections.sports.includes(
        context.owned.team.sport,
      );
      const missingProTeamKeys = EffectArray.flatMap(ordered, (player) => {
        const flatMapped3 =
          player.proTeamKey === undefined && player.proTeam !== undefined ? [player.proTeam] : [];
        return arrayValueIsArray(flatMapped3) ? flatMapped3 : [flatMapped3];
      });
      const proTeamIdentities =
        missingProTeamKeys.length === 0
          ? []
          : yield* scheduleObservations.readProviderTeamIdentities({
              sport: context.owned.team.sport,
              identifiers: missingProTeamKeys,
            });
      const proTeamKeyByAbbreviation = uniqueProviderTeamKeys(proTeamIdentities);
      const poolProTeamKey = (player: (typeof ordered)[number]): string | undefined =>
        player.proTeamKey ??
        (player.proTeam === undefined ? undefined : proTeamKeyByAbbreviation.get(player.proTeam));
      const refs = yield* tokens.sealPlayerRefs({
        userId,
        leagueKey: context.owned.team.providerLeagueKey,
        playerKeys: EffectArray.map(ordered, (player) => player.providerPlayerKey),
      });
      const players = EffectArray.map(EffectArray.zip(ordered, refs), ([player, playerRef]) => {
        const proTeamKey = poolProTeamKey(player);
        const week = weekFacts.get(player.providerPlayerKey);
        return {
          player: playerRef,
          providerPlayerId: player.providerPlayerKey,
          name: player.name,
          ...(draft === undefined ? {} : { draft: draft.lookup(player.providerPlayerKey) }),
          primaryPosition: player.primaryPosition,
          displayPosition: player.displayPosition,
          proTeam: player.proTeam ?? null,
          ...(poolGames?.status !== "available"
            ? {}
            : poolGames.basis === "date"
              ? { gameDays: poolGameDays(poolGames, proTeamKey) }
              : { gameWeeks: poolGameWeeks(poolGames, player.providerPlayerKey) }),
          ...(week === undefined
            ? {}
            : {
                week: poolWeek(
                  week,
                  publishesProjections ? (week.projectedRank ?? null) : undefined,
                ),
              }),
          eligiblePositions: player.eligiblePositions,
          availability: player.availability,
          status: {
            value: player.status.value,
            ...(detail === "compact" || player.status.code === undefined
              ? {}
              : { code: player.status.code }),
            ...(detail === "compact" || player.status.detail === undefined
              ? {}
              : { detail: player.status.detail }),
            ...(detail === "compact" ? {} : { observedAt: fetchedAt }),
          },
          percentOwned: player.percentOwned,
          percentOwnedDelta: player.percentOwnedDelta,
          percentStarted: player.percentStarted,
          percentStartedChange: player.percentStartedChange,
          actualRank: player.actualRank,
          overallRank: player.overallRank,
          ...(sort === "recent_rank" && player.recentRank !== undefined
            ? { recentRank: player.recentRank }
            : {}),
          ...(detail === "compact" ? {} : { transactionTrend: player.transactionTrend }),
          ...(sort === "stat" ? { statValue: player.statValue } : {}),
        };
      });
      const fingerprintValue = yield* queryFingerprint(
        EffectArray.join(
          [
            "search_players",
            `team=${input.team}`,
            `query=${query ?? ""}`,
            `positions=${EffectArray.join([...positions].sort(), ",")}`,
            `availability=${availability}`,
            `sort=${sort}`,
            `stat=${input.stat ?? ""}`,
            `window=${requestedWindow === undefined ? "season" : statWindowKey(requestedWindow)}`,
            `gamesWindow=${gamesWindowKey(requestedGamesWindow)}`,
            "order=provider",
          ],
          "|",
        ),
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      const base: Omit<SearchPlayersData, "players" | "page"> = {
        status: "ok",
        team,
        coverage: [
          coverage("players", "player_search", fetchedAt),
          ...(draft?.coverage === undefined ? [] : [draft.coverage]),
          ...(poolGames?.status === "available"
            ? [
                coverage(
                  "players",
                  poolGames.basis === "date" ? "professional_games" : "provider_opponent",
                  poolGames.observedAt,
                  undefined,
                  poolGames.basis === "date"
                    ? "Game days in the requested window, from the league's professional games."
                    : "Game weeks in the requested window, from the league's own opponent facts.",
                ),
              ]
            : []),
        ],
        ...(poolGames === undefined
          ? {}
          : {
              gamesWindow:
                poolGames.status !== "available"
                  ? { status: "unsupported", detail: poolGames.detail }
                  : poolGames.basis === "date"
                    ? {
                        status: "available",
                        basis: "date",
                        window: poolGames.window,
                        observedAt: poolGames.observedAt,
                      }
                    : {
                        status: "available",
                        basis: "week",
                        weeks: poolGames.weeks,
                        observedAt: poolGames.observedAt,
                      },
            }),
        failures,
        budget: queryBudget,
      };
      return yield* fitPage({
        schema: SearchPlayersSchema,
        rows: players,
        offset,
        limit: input.limit ?? 25,
        resource: "players",
        groups: undefined,
        remedy: "Narrow the query, positions, or availability, or request a smaller limit.",
        build: (pageRows, page) => ({ ...base, players: [...pageRows], page }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: (row) => row.player,
      });
    });

    const getPlayers = Effect.fn("FantasyQueries.getPlayers")(function* (
      userId: UserId,
      input: GetPlayersInput,
    ) {
      const requested = input.players;
      if (requested === undefined) {
        return yield* QuerySelectionInvalid.make({
          detail:
            "`get_players` needs explicit player references. To browse a league's pool, use `search_players` with the team, availability, and sort; then pass the references it returns here.",
        });
      }
      const context = yield* loadContext(userId, input.team);
      const team = queryTeam(context.owned);
      const groups = [...new Set(input.groups ?? defaultPlayerGroups)];
      if (groups.length === 0) {
        return yield* QuerySelectionInvalid.make({
          detail: "Select at least one player group.",
        });
      }
      const fetchedAt = yield* DateTime.now;
      const leagueKey = context.owned.team.providerLeagueKey;
      const opened = yield* tokens.openPlayerRefs({ userId, leagueKey, refs: requested });
      const resolved = EffectArray.map(
        EffectArray.zip(requested, opened),
        ([ref, providerPlayerKey]) => ({
          ref,
          providerPlayerKey,
        }),
      );
      const valid = EffectArray.filter(
        resolved,
        (
          row,
        ): row is {
          readonly ref: (typeof requested)[number];
          readonly providerPlayerKey: string;
        } => row.providerPlayerKey !== undefined,
      );
      const failures: QueryFailure[] = EffectArray.flatMap(resolved, (row, index) => {
        const flatMapped4 =
          row.providerPlayerKey === undefined
            ? [
                {
                  code: "invalid_player_reference",
                  resource: row.ref,
                  message: `The player reference at input position ${String(index + 1)} is invalid for this team and owner.`,
                },
              ]
            : [];
        return arrayValueIsArray(flatMapped4) ? flatMapped4 : [flatMapped4];
      });
      const coverageEntries: QueryCoverage[] = [];
      const draft = yield* draftProvenance(
        context,
        fetchedAt,
        groups.includes("identity") ? playerKeysOf(valid) : [],
        "players",
      );
      if (draft.coverage !== undefined) {
        coverageEntries.push(draft.coverage);
      }
      for (const failure of draft.failures ?? []) {
        failures.push(failure);
      }
      let league: ProviderLeagueSettings | undefined;
      let leagueOutcome: ReadOutcome<ProviderLeagueSettings> | undefined;
      if (
        groups.includes("scoring_context") ||
        groups.includes("actual_stats") ||
        groups.includes("projections") ||
        groups.includes("schedule")
      ) {
        leagueOutcome = yield* readLeague(context);
        if (leagueOutcome._tag === "ok") {
          league = leagueOutcome.value;
          coverageEntries.push(coverage("scoring", "league_settings", fetchedAt));
        } else {
          coverageEntries.push(
            leagueOutcome._tag === "failed"
              ? degradedCoverage(
                  "scoring",
                  "league_settings",
                  fetchedAt,
                  leagueOutcome.failure.message,
                )
              : unsupportedCoverage("scoring", "league_settings", fetchedAt),
          );
          if (leagueOutcome._tag === "failed") {
            failures.push(leagueOutcome.failure);
          }
        }
      }
      const rosterPeriod =
        league?.rosterCoverage === "week" ? currentPeriod(league.periodWindow) : undefined;
      let rosterOutcome = yield* readOutcome(
        context,
        "roster",
        context.provider.readRoster({
          ...providerIdentity(context),
          providerTeamKey: context.owned.team.providerTeamKey,
          period: providerRosterPeriod(rosterPeriod),
        }),
      );
      if (
        rosterOutcome._tag === "failed" &&
        rosterOutcome.failure.code === "period_unavailable" &&
        rosterPeriod !== undefined
      ) {
        rosterOutcome = yield* readOutcome(
          context,
          "roster",
          context.provider.readRoster({
            ...providerIdentity(context),
            providerTeamKey: context.owned.team.providerTeamKey,
            period: undefined,
          }),
        );
      }
      let roster: ProviderRoster | undefined;
      if (rosterOutcome._tag === "ok") {
        roster = rosterOutcome.value;
        coverageEntries.push(
          roster.coverage.type === "week"
            ? coverage("roster", "roster", fetchedAt, { week: roster.coverage.week })
            : coverage(
                "roster",
                "roster",
                fetchedAt,
                undefined,
                `Date-scoped roster for ${roster.coverage.date}`,
              ),
        );
      } else {
        coverageEntries.push(unsupportedCoverage("roster", "roster", fetchedAt));
        if (rosterOutcome._tag === "failed") {
          failures.push(rosterOutcome.failure);
        }
      }
      const rosterByKey = new Map(
        optionalArrayValue(roster?.players ?? [], (value) =>
          EffectArray.map(value, (player) => [player.providerPlayerKey, player]),
        ),
      );
      const requestedPeriod = normalizeStatPeriod(input.period);
      const includesActualStats = groups.includes("actual_stats");
      const validKeys = playerKeysOf(valid);
      const detailKeys = includesActualStats
        ? validKeys
        : groups.includes("identity") ||
            groups.includes("eligibility") ||
            groups.includes("availability") ||
            groups.includes("schedule")
          ? EffectArray.filter(validKeys, (key) => !rosterByKey.has(key))
          : [];
      const readDetails = (
        providerPlayerKeys: ReadonlyArray<string>,
      ): Effect.Effect<
        ReadOutcome<ReadonlyArray<ProviderPlayerDetail>>,
        QueryConnectionNotReady | QueryPersistenceFailed
      > =>
        readOutcome(
          context,
          "players",
          context.provider.readPlayerDetails({
            ...providerIdentity(context),
            providerLeagueKey: leagueKey,
            providerPlayerKeys,
            sport: context.owned.team.sport,
            period: requestedPeriod,
            currentPeriod: league?.periodWindow?.current,
            seasonStart: league?.startDate,
            seasonEnd: league?.endDate,
          }),
        );
      let details: ReadonlyArray<ProviderPlayerDetail> = [];
      const unverifiedPlayers = new Set<string>();
      let detailsUnsupported: string | undefined;
      if (includesActualStats || detailKeys.length > 0) {
        const detailsOutcome = yield* readDetails(detailKeys);
        if (detailsOutcome._tag === "ok") {
          details = detailsOutcome.value;
          const basis = includesActualStats
            ? EffectOption.getOrUndefined(
                EffectArray.findFirst(details, (player) => player.actual !== undefined),
              )?.actual?.basis
            : undefined;
          coverageEntries.push(
            coverage(
              "players",
              "player_details",
              fetchedAt,
              undefined,
              basis === undefined ? undefined : statBasisDetail(basis),
            ),
          );
        } else if (
          detailsOutcome._tag === "failed" &&
          detailsOutcome.failure.code === "provider_invalid_response"
        ) {
          const isolated = yield* Effect.forEach(
            detailKeys,
            (providerPlayerKey) =>
              readDetails([providerPlayerKey]).pipe(
                Effect.map((outcome) => ({ providerPlayerKey, outcome })),
              ),
            { concurrency: 1 },
          );
          details = EffectArray.flatMap(isolated, ({ outcome }) => {
            const flatMapped5 = outcome._tag === "ok" ? [...outcome.value] : [];
            return arrayValueIsArray(flatMapped5) ? flatMapped5 : [flatMapped5];
          });
          for (const { providerPlayerKey, outcome } of isolated) {
            if (outcome._tag !== "ok") {
              unverifiedPlayers.add(providerPlayerKey);
            }
          }
          coverageEntries.push(
            degradedCoverage(
              "players",
              "player_details",
              fetchedAt,
              detailsOutcome.failure.message,
            ),
          );
        } else {
          if (
            includesActualStats &&
            detailsOutcome._tag === "failed" &&
            detailsOutcome.failure.code === "period_unsupported"
          ) {
            return yield* QuerySelectionInvalid.make({
              detail: `${periodKindRefusal(requestedPeriod)} ${detailsOutcome.failure.message}`,
            });
          }
          if (includesActualStats) {
            detailsUnsupported =
              detailsOutcome._tag === "unsupported"
                ? detailsOutcome.detail
                : detailsOutcome.failure.message;
          }
          coverageEntries.push(
            detailsOutcome._tag === "unsupported"
              ? unsupportedCoverage("players", "player_details", fetchedAt)
              : degradedCoverage(
                  "players",
                  "player_details",
                  fetchedAt,
                  detailsOutcome.failure.message,
                ),
          );
          if (
            detailsOutcome._tag === "failed" &&
            detailsOutcome.failure.code !== "period_unavailable"
          ) {
            failures.push(detailsOutcome.failure);
          }
        }
      }
      const detailsByKey = new Map(
        EffectArray.map(details, (player) => [player.providerPlayerKey, player]),
      );
      const gameLogs = new Map<string, NonNullable<PlayersData["players"][number]["gameLog"]>>();
      if (groups.includes("game_log") && valid.length > 0) {
        const readGameLogs = context.provider.readPlayerGameLogs;
        if (readGameLogs === undefined) {
          failures.push({
            code: "player_game_log_unavailable",
            resource: "players",
            message: "This provider does not publish player game logs.",
          });
        } else {
          const referenceByKey = new Map(
            EffectArray.map(valid, (row) => [row.providerPlayerKey, row.ref] as const),
          );
          const logsOutcome = yield* readOutcome(
            context,
            "player_game_log",
            readGameLogs({
              ...providerIdentity(context),
              providerLeagueKey: leagueKey,
              providerPlayerKeys: validKeys,
              sport: context.owned.team.sport,
              season: league?.season ?? context.owned.team.season,
            }),
          );
          if (logsOutcome._tag === "ok") {
            for (const entry of logsOutcome.value) {
              if (entry.status === "ok") {
                gameLogs.set(entry.providerPlayerKey, entry.gameLog);
              } else {
                const entryOutcome = yield* failureOutcome(
                  context,
                  "player_game_log",
                  entry.failure,
                );
                failures.push(
                  entryOutcome._tag === "failed"
                    ? entryOutcome.failure
                    : {
                        code: "player_game_log_unavailable",
                        resource: referenceByKey.get(entry.providerPlayerKey) ?? "players",
                        message: entryOutcome.detail,
                      },
                );
              }
            }
          } else {
            failures.push(
              logsOutcome._tag === "failed"
                ? logsOutcome.failure
                : {
                    code: "player_game_log_unavailable",
                    resource: "players",
                    message: logsOutcome.detail,
                  },
            );
          }
          if (gameLogs.size > 0) {
            coverageEntries.push(coverage("players", "player_game_log", fetchedAt));
          }
        }
      }
      const currentWeek =
        league?.rosterCoverage === "week" ? currentPeriod(league.periodWindow) : undefined;
      const scheduleWeekFacts = new Map<string, ProviderPlayerWeekFact>();
      let scheduleWeekFactsWeek: number | undefined;
      if (groups.includes("schedule") && currentWeek !== undefined) {
        const weekOutcome = yield* readOutcome(
          context,
          "player_weeks",
          context.provider.readPlayerWeeks({
            ...providerIdentity(context),
            providerLeagueKey: leagueKey,
            providerPlayerKeys: validKeys,
            week: currentWeek,
          }),
        );
        if (weekOutcome._tag === "ok") {
          scheduleWeekFactsWeek = currentWeek.week;
          for (const fact of weekOutcome.value) {
            scheduleWeekFacts.set(fact.providerPlayerKey, fact);
          }
        } else if (weekOutcome._tag === "failed") {
          failures.push(weekOutcome.failure);
        }
      }
      const poolGames =
        groups.includes("schedule") && leagueOutcome !== undefined
          ? yield* readPoolGamesForWindow(
              context,
              input.gamesWindow ?? { kind: "current" },
              leagueOutcome,
              validKeys,
              scheduleWeekFacts,
              scheduleWeekFactsWeek,
            )
          : undefined;
      const missingProTeamKeys = EffectArray.flatMap(validKeys, (key) => {
        const rosterPlayer = rosterByKey.get(key);
        const abbreviation =
          rosterPlayer?.proTeamAbbreviation ?? detailsByKey.get(key)?.proTeam ?? undefined;
        return rosterPlayer?.proTeamKey === undefined && abbreviation !== undefined
          ? [abbreviation]
          : [];
      });
      const proTeamIdentities =
        missingProTeamKeys.length === 0
          ? []
          : yield* scheduleObservations.readProviderTeamIdentities({
              sport: context.owned.team.sport,
              identifiers: missingProTeamKeys,
            });
      const proTeamKeyByAbbreviation = uniqueProviderTeamKeys(proTeamIdentities);
      const proTeamKeyOf = (key: string): string | undefined => {
        const rosterPlayer = rosterByKey.get(key);
        const abbreviation =
          rosterPlayer?.proTeamAbbreviation ?? detailsByKey.get(key)?.proTeam ?? undefined;
        return (
          rosterPlayer?.proTeamKey ??
          detailsByKey.get(key)?.proTeamKey ??
          (abbreviation === undefined ? undefined : proTeamKeyByAbbreviation.get(abbreviation))
        );
      };
      const transactionIdentities = yield* transactionIdentityIndex(
        context,
        fetchedAt,
        coverageEntries,
        EffectArray.filter(
          validKeys,
          (key) =>
            playerIdentity(rosterByKey.get(key)) === undefined &&
            playerIdentity(detailsByKey.get(key)) === undefined,
        ),
      );
      const statRefs = new Map<number, StatRef>();
      const dictionaryStatIds = new Set<number>();
      const statRefFor = (statId: number): Effect.Effect<StatRef> =>
        Effect.gen(function* () {
          const existing = statRefs.get(statId);
          if (existing !== undefined) {
            return existing;
          }
          const ref = yield* tokens.statRef({ leagueKey, statId });
          statRefs.set(statId, ref);
          return ref;
        });
      const statValues = (
        stats: ProviderPlayerStatGroup["stats"],
      ): Effect.Effect<ReadonlyArray<{ readonly stat: StatRef; readonly value: number | null }>> =>
        Effect.forEach(
          stats,
          (stat) =>
            statRefFor(stat.statId).pipe(Effect.map((ref) => ({ stat: ref, value: stat.value }))),
          { concurrency: 1 },
        );
      const statGroup = (
        group: ProviderPlayerStatGroup,
      ): Effect.Effect<NonNullable<PlayersData["players"][number]["actualStats"]>> =>
        Effect.gen(function* () {
          const notAggregated = yield* Effect.forEach(
            group.notAggregated,
            (omitted) =>
              statRefFor(omitted.statId).pipe(
                Effect.map((stat) => ({ stat, detail: omitted.detail })),
              ),
            { concurrency: 1 },
          );
          return {
            status: "available" as const,
            basis: group.basis.type,
            ...(group.basis.type === "week" ? { period: { week: group.basis.week } } : {}),
            ...(group.basis.type === "date_range"
              ? {
                  range: {
                    start: group.basis.start,
                    end: group.basis.end,
                    days: group.basis.days,
                  },
                  aggregation: {
                    method: "daily_sum" as const,
                    detail: `Summed from ${String(group.basis.days)} daily reads; categories in \`notAggregated\` are not summed.`,
                  },
                }
              : {}),
            stats: yield* statValues(group.stats),
            notAggregated,
          };
        });
      const scoringFor = (
        player: ProviderRosterPlayer | undefined,
      ): Effect.Effect<NonNullable<PlayersData["players"][number]["scoringContext"]>> =>
        Effect.gen(function* () {
          if (league === undefined) {
            return {
              status: "unsupported" as const,
              detail: "League scoring context is not available for this request.",
            };
          }
          const positionType = player?.positionType;
          const relevant = EffectArray.filter(
            configuredCategories(league),
            (category) =>
              category.scoring === "scoring" &&
              (positionType === undefined ||
                category.positionTypes.length === 0 ||
                category.positionTypes.includes(positionType)),
          );
          const refs = yield* Effect.forEach(
            relevant,
            (category) =>
              statRefFor(category.statId).pipe(
                Effect.map((ref) => {
                  dictionaryStatIds.add(category.statId);
                  return ref;
                }),
              ),
            { concurrency: 1 },
          );
          return { status: "available" as const, categories: refs };
        });
      const projectionsSupported = context.provider.capabilities.projections.sports.includes(
        context.owned.team.sport,
      );
      const projectionWeek =
        league?.rosterCoverage === "week" ? league.periodWindow?.current : undefined;
      const weekFacts = new Map<string, ProviderPlayerWeekFact>();
      let projectionUnavailable = false;
      if (
        groups.includes("projections") &&
        projectionsSupported &&
        projectionWeek !== undefined &&
        validKeys.length > 0
      ) {
        if (scheduleWeekFactsWeek === projectionWeek) {
          for (const [key, fact] of scheduleWeekFacts) {
            weekFacts.set(key, fact);
          }
        } else {
          const weekOutcome = yield* readOutcome(
            context,
            "player_weeks",
            context.provider.readPlayerWeeks({
              ...providerIdentity(context),
              providerLeagueKey: leagueKey,
              providerPlayerKeys: validKeys,
              week: { week: projectionWeek },
            }),
          );
          if (weekOutcome._tag === "ok") {
            for (const fact of weekOutcome.value) {
              weekFacts.set(fact.providerPlayerKey, fact);
            }
          } else {
            projectionUnavailable = true;
            if (weekOutcome._tag === "failed") {
              failures.push(weekOutcome.failure);
            }
          }
        }
      }
      const playerRows = yield* Effect.forEach(
        valid,
        (row) =>
          Effect.gen(function* () {
            const rosterPlayer = rosterByKey.get(row.providerPlayerKey);
            const detail = detailsByKey.get(row.providerPlayerKey);
            const unverified = unverifiedPlayers.has(row.providerPlayerKey);
            const transactionIdentity = transactionIdentities.get(row.providerPlayerKey);
            const identity =
              playerIdentity(rosterPlayer) ??
              playerIdentity(detail) ??
              transactionIdentity?.identity;
            const eligiblePositions =
              rosterPlayer !== undefined
                ? rosterPlayer.eligiblePositions
                : (detail?.eligiblePositions ?? transactionIdentity?.eligiblePositions);
            const eligibility = eligiblePositions === undefined ? undefined : { eligiblePositions };
            const availability = !groups.includes("availability")
              ? undefined
              : rosterPlayer !== undefined
                ? { rosterStatus: "rostered" as const, injury: injuryOf(rosterPlayer) }
                : detail === undefined
                  ? undefined
                  : { rosterStatus: detail.rosterStatus, injury: injuryOfDetail(detail) };
            if (groups.includes("availability") && availability === undefined && !unverified) {
              failures.push({
                code: "player_availability_unavailable",
                resource: row.ref,
                message:
                  "Your league returned no roster or selected-player status for this player.",
              });
            }
            const actualStats =
              !groups.includes("actual_stats") || unverified
                ? undefined
                : detailsUnsupported !== undefined
                  ? { status: "unsupported" as const, detail: detailsUnsupported }
                  : detail?.actual === undefined
                    ? {
                        status: "unsupported" as const,
                        detail: "Your league reported no actual statistics for this player.",
                      }
                    : yield* statGroup(detail.actual);
            const projections = !groups.includes("projections")
              ? undefined
              : projectionsSupported && projectionWeek !== undefined && !projectionUnavailable
                ? {
                    status: "available" as const,
                    basis: "week" as const,
                    period: { week: projectionWeek },
                    rank: weekFacts.get(row.providerPlayerKey)?.projectedRank ?? null,
                  }
                : { status: "unsupported" as const, reason: "not_published" as const };
            const scoringContext = !groups.includes("scoring_context")
              ? undefined
              : yield* scoringFor(rosterPlayer);
            if (actualStats?.status === "available") {
              for (const stat of [
                ...(detail?.actual?.stats ?? []),
                ...(detail?.actual?.notAggregated ?? []),
              ]) {
                dictionaryStatIds.add(stat.statId);
              }
            }
            if (unverified) {
              failures.push({
                code: "player_details_unavailable",
                resource: row.ref,
                message:
                  "Your league's data for this player could not be verified. Ask again for this player alone.",
              });
            } else if (identity === undefined) {
              failures.push({
                code: "player_identity_unavailable",
                resource: row.ref,
                message: "Your league did not return identity data for this player.",
              });
            }
            return {
              player: row.ref,
              providerPlayerId: row.providerPlayerKey,
              ...(identity === undefined
                ? {}
                : { identity: { ...identity, draft: draft.lookup(row.providerPlayerKey) } }),
              ...(eligibility === undefined ? {} : { eligibility }),
              ...(availability === undefined ? {} : { availability }),
              ...(actualStats === undefined ? {} : { actualStats }),
              ...(projections === undefined ? {} : { projections }),
              ...(scoringContext === undefined ? {} : { scoringContext }),
              ...(gameLogs.get(row.providerPlayerKey) === undefined
                ? {}
                : { gameLog: gameLogs.get(row.providerPlayerKey) }),
              ...(poolGames?.status !== "available"
                ? {}
                : poolGames.basis === "date"
                  ? { gameDays: poolGameDays(poolGames, proTeamKeyOf(row.providerPlayerKey)) }
                  : { gameWeeks: poolGameWeeks(poolGames, row.providerPlayerKey) }),
            };
          }),
        { concurrency: 1 },
      );
      const definitions = yield* Effect.forEach(
        [...dictionaryStatIds].sort((left, right) => left - right),
        (statId) =>
          statRefFor(statId).pipe(Effect.map((ref) => dictionaryEntry(statId, ref, league))),
        { concurrency: 1 },
      );
      const hasData =
        (poolGames?.status === "available" && valid.length > 0) ||
        EffectArray.some(
          playerRows,
          (row) =>
            row.identity !== undefined ||
            row.actualStats?.status === "available" ||
            row.scoringContext?.status === "available" ||
            row.gameLog !== undefined,
        );
      if (unverifiedPlayers.size > 0 && !hasData) {
        return yield* QuerySelectionInvalid.make({
          detail:
            "Your league's data for every requested player could not be verified. Ask again for one player per call.",
        });
      }
      const status: QueryStatus = valid.length === 0 ? "failed" : hasData ? "ok" : "unsupported";
      const fingerprintValue = yield* queryFingerprint(
        EffectArray.join(
          [
            "players",
            `team=${input.team}`,
            `period=${statWindowKey(requestedPeriod)}`,
            `groups=${EffectArray.join([...groups].sort(), ",")}`,
            `gamesWindow=${gamesWindowKey(input.gamesWindow)}`,
            `players=${EffectArray.join(requested, ",")}`,
            "order=request",
          ],
          "|",
        ),
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      if (poolGames?.status === "available") {
        coverageEntries.push(
          coverage(
            "players",
            poolGames.basis === "date" ? "professional_games" : "provider_opponent",
            poolGames.observedAt,
            undefined,
            poolGames.basis === "date"
              ? "Game days in the requested window, from the league's professional games."
              : "Game weeks in the requested window, from the league's own opponent facts.",
          ),
        );
      }
      const base: Omit<PlayersData, "players" | "page"> = {
        status,
        team,
        period: requestedPeriod,
        periodSupport: periodSupportOf(context, context.owned.team.sport),
        dictionary: definitions,
        ...(poolGames === undefined
          ? {}
          : {
              gamesWindow:
                poolGames.status !== "available"
                  ? { status: "unsupported" as const, detail: poolGames.detail }
                  : poolGames.basis === "date"
                    ? {
                        status: "available" as const,
                        basis: "date" as const,
                        window: poolGames.window,
                        observedAt: poolGames.observedAt,
                      }
                    : {
                        status: "available" as const,
                        basis: "week" as const,
                        weeks: poolGames.weeks,
                        observedAt: poolGames.observedAt,
                      },
            }),
        coverage: coverageEntries,
        failures,
        budget: queryBudget,
      };
      return yield* fitPage({
        schema: PlayersSchema,
        rows: playerRows,
        offset,
        limit: input.limit ?? requested.length,
        resource: "players",
        groups,
        remedy: "Select fewer player groups or fewer player references.",
        build: (pageRows, page) => ({ ...base, players: [...pageRows], page }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: (row) => row.player,
        budget: playerListBudget,
      });
    });

    const getMatchups = Effect.fn("FantasyQueries.getMatchups")(function* (
      userId: UserId,
      input: GetMatchupsInput,
    ) {
      const context = yield* loadContext(userId, input.team);
      const team = queryTeam(context.owned);
      const fetchedAt = yield* DateTime.now;
      const leagueOutcome = yield* readLeague(context);
      if (
        leagueOutcome._tag === "ok" &&
        withinPeriodWindow(leagueOutcome.value.periodWindow, input.period) === false
      ) {
        return yield* QuerySelectionInvalid.make({
          detail: "The requested period is outside the linked league's season.",
        });
      }
      if (leagueOutcome._tag === "ok" && leagueOutcome.value.periodWindow === undefined) {
        return matchupsUnavailable(
          team,
          input.period,
          fetchedAt,
          leagueOutcome,
          "This league format publishes no scoring-week matchups.",
        );
      }
      const outcome = yield* readOutcome(
        context,
        "matchups",
        context.provider.readMatchups({
          ...providerIdentity(context),
          providerLeagueKey: context.owned.team.providerLeagueKey,
          period: input.period,
        }),
      );
      if (outcome._tag !== "ok") {
        return matchupsWithoutData(team, input.period, fetchedAt, outcome);
      }
      const statRefs = new Map<number, StatRef>();
      const categoryLabelsByStat = categoryLabels(
        leagueOutcome._tag === "ok" ? leagueOutcome.value : undefined,
      );
      const matchups = yield* Effect.forEach(
        outcome.value,
        (matchup) =>
          Effect.gen(function* () {
            const home = yield* counterpartyRef(context, tokens, matchup.home.providerTeamKey);
            const away = yield* counterpartyRef(context, tokens, matchup.away.providerTeamKey);
            const categoryWinners = yield* Effect.forEach(
              matchup.categoryWinners,
              (winner) =>
                Effect.gen(function* () {
                  const winnerRef =
                    winner.winnerProviderTeamKey === undefined
                      ? undefined
                      : yield* counterpartyRef(context, tokens, winner.winnerProviderTeamKey);
                  return {
                    stat: yield* statRefFor(context, tokens, statRefs, winner.statId),
                    ...(winnerRef === undefined ? {} : { winner: winnerRef }),
                    tied: winner.isTied,
                  };
                }),
              { concurrency: 1 },
            );
            return {
              period: matchup.period,
              home: {
                team: home,
                name: matchup.home.name,
                points: matchup.home.points,
                projectedPoints: matchup.home.projectedPoints,
                winProbability: matchup.home.winProbability,
                ...(matchup.home.remainingGames === undefined
                  ? {}
                  : { remainingGames: matchup.home.remainingGames }),
                ...(matchup.home.categoryTotals.length === 0
                  ? {}
                  : {
                      categories: yield* categoryValueRows(
                        context,
                        tokens,
                        statRefs,
                        labelledCategories(
                          matchup.home.categoryTotals,
                          categoryLabelsByStat,
                          new Set(),
                        ),
                        matchupValueMissing,
                      ),
                    }),
              },
              away: {
                team: away,
                name: matchup.away.name,
                points: matchup.away.points,
                projectedPoints: matchup.away.projectedPoints,
                winProbability: matchup.away.winProbability,
                ...(matchup.away.remainingGames === undefined
                  ? {}
                  : { remainingGames: matchup.away.remainingGames }),
                ...(matchup.away.categoryTotals.length === 0
                  ? {}
                  : {
                      categories: yield* categoryValueRows(
                        context,
                        tokens,
                        statRefs,
                        labelledCategories(
                          matchup.away.categoryTotals,
                          categoryLabelsByStat,
                          new Set(),
                        ),
                        matchupValueMissing,
                      ),
                    }),
              },
              ...(matchup.status === undefined ? {} : { status: matchup.status }),
              ...(matchup.isPlayoffs === undefined ? {} : { isPlayoffs: matchup.isPlayoffs }),
              ...(matchup.isConsolation === undefined
                ? {}
                : { isConsolation: matchup.isConsolation }),
              ...(matchup.isTied === undefined ? {} : { isTied: matchup.isTied }),
              ...(matchup.weekStart === undefined ? {} : { weekStart: matchup.weekStart }),
              ...(matchup.weekEnd === undefined ? {} : { weekEnd: matchup.weekEnd }),
              ...(categoryWinners.length === 0 ? {} : { categoryWinners }),
            };
          }),
        { concurrency: 1 },
      );
      const fingerprintValue = yield* queryFingerprint(
        `matchups|team=${input.team}|period=${String(input.period.week)}|order=provider`,
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      const base: Omit<MatchupsData, "matchups" | "page"> = {
        status: "ok",
        team,
        period: input.period,
        schedule: matchupSchedule(context.provider, outcome.value),
        coverage: [
          leagueCoverage(leagueOutcome, fetchedAt),
          coverage("matchups", "matchups", fetchedAt, input.period),
        ],
        failures: leagueFailure(leagueOutcome),
        budget: queryBudget,
      };
      return yield* fitPage({
        schema: MatchupsSchema,
        rows: matchups,
        offset,
        limit: input.limit ?? 25,
        resource: "matchups",
        groups: undefined,
        remedy: "Request a smaller limit.",
        build: (pageRows, page) => ({ ...base, matchups: [...pageRows], page }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: (row) => row.home.team,
      });
    });

    const getTransactions = Effect.fn("FantasyQueries.getTransactions")(function* (
      userId: UserId,
      input: GetTransactionsInput,
    ) {
      const since = input.since === undefined ? undefined : DateTime.formatIso(input.since);
      const until = input.until === undefined ? undefined : DateTime.formatIso(input.until);
      if (since !== undefined && until !== undefined && since > until) {
        return yield* QuerySelectionInvalid.make({
          detail: "`since` must not be later than `until`.",
        });
      }
      const context = yield* loadContext(userId, input.team);
      const team = queryTeam(context.owned);
      const fetchedAt = yield* DateTime.now;
      const scope = input.scope ?? "league";
      const bounded = since !== undefined || until !== undefined;
      const fetchedTransactions: ProviderTransaction[] = [];
      let pageOffset = 0;
      let pageCount = 0;
      let windowTruncated = false;
      let pageFailure: FailureOutcome | undefined;
      for (;;) {
        const outcome = yield* readOutcome(
          context,
          "transactions",
          context.provider.readTransactions({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
            providerTeamKey: scope === "team" ? context.owned.team.providerTeamKey : undefined,
            limit: transactionReadPageSize,
            offset: pageOffset,
          }),
        );
        if (outcome._tag !== "ok") {
          if (fetchedTransactions.length === 0) {
            return transactionsWithoutData(team, fetchedAt, outcome);
          }
          pageFailure = outcome;
          windowTruncated = true;
          break;
        }
        const page = outcome.value;
        for (const transaction of page) {
          fetchedTransactions.push(transaction);
        }
        pageCount += 1;
        const oldest = fetchedTransactions.at(-1)?.occurredAt;
        const reachedBound =
          oldest !== undefined &&
          (since !== undefined ? oldest <= since : until !== undefined ? oldest <= until : false);
        const fullPage = page.length === transactionReadPageSize;
        if (!bounded) {
          windowTruncated = fullPage;
          break;
        }
        if (!fullPage || reachedBound) {
          break;
        }
        if (pageCount >= transactionReadMaximumPages) {
          windowTruncated = true;
          break;
        }
        pageOffset += page.length;
      }
      const filtered = EffectArray.filter(
        fetchedTransactions,
        (transaction) =>
          (since === undefined || transaction.occurredAt >= since) &&
          (until === undefined || transaction.occurredAt <= until),
      );
      const window: TransactionWindow = {
        fetched: fetchedTransactions.length,
        truncated: windowTruncated,
        ...(fetchedTransactions[0] === undefined
          ? {}
          : { latest: fetchedTransactions[0].occurredAt }),
        ...(fetchedTransactions.at(-1) === undefined
          ? {}
          : { earliest: fetchedTransactions.at(-1)?.occurredAt }),
      };
      const beforeHistory =
        since !== undefined && window.earliest !== undefined && since < window.earliest;
      const coverageEntries = [
        windowTruncated
          ? degradedCoverage(
              "transactions",
              "transactions",
              fetchedAt,
              "The bounded transaction read reached its history limit before the requested range began; older moves are not included.",
            )
          : beforeHistory
            ? degradedCoverage(
                "transactions",
                "transactions",
                fetchedAt,
                `Your league publishes no transaction older than ${String(window.earliest)}, so the requested range is not complete.`,
              )
            : coverage("transactions", "transactions", fetchedAt),
        ...(pageFailure === undefined
          ? []
          : [
              pageFailure._tag === "failed"
                ? degradedCoverage(
                    "transactions",
                    "transactions",
                    fetchedAt,
                    pageFailure.failure.message,
                  )
                : unsupportedCoverage("transactions", "transactions", fetchedAt),
            ]),
      ];
      const windowFailure: QueryFailure | undefined = windowTruncated
        ? {
            code: "transaction_window_truncated",
            resource: "transactions",
            message:
              "Your league has more transaction history than this bounded read fetches, so this date range may omit older moves.",
          }
        : beforeHistory
          ? {
              code: "transaction_history_starts_after_range",
              resource: "transactions",
              message: `Your league publishes no transaction older than ${String(window.earliest)}, so this range starts before the available history.`,
            }
          : undefined;
      const failures: QueryFailure[] = [
        ...(pageFailure?._tag === "failed" ? [pageFailure.failure] : []),
        ...(windowFailure === undefined ? [] : [windowFailure]),
      ];
      const leagueKey = context.owned.team.providerLeagueKey;
      const teamKeys = [
        ...new Set(
          EffectArray.flatMap(filtered, (transaction) => {
            const flatMapped6 = [
              ...EffectArray.map(
                transaction.teams,
                (transactionTeam) => transactionTeam.providerTeamKey,
              ),
              ...EffectArray.flatMap(transaction.players, (player) => {
                const flatMapped1 = EffectArray.flatMap(
                  [player.movement.from, player.movement.to],
                  (movementTeam) => {
                    const flatMapped1 =
                      movementTeam === undefined ? [] : [movementTeam.providerTeamKey];
                    return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
                  },
                );
                return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
              }),
              ...EffectArray.flatMap(transaction.picks, (pick) => {
                const flatMapped2 = EffectArray.flatMap(
                  [pick.from, pick.to, pick.original],
                  (pickTeam) => {
                    const flatMapped2 = pickTeam === undefined ? [] : [pickTeam.providerTeamKey];
                    return arrayValueIsArray(flatMapped2) ? flatMapped2 : [flatMapped2];
                  },
                );
                return arrayValueIsArray(flatMapped2) ? flatMapped2 : [flatMapped2];
              }),
              ...optionalArrayValue(transaction.parties?.entries ?? [], (value) =>
                EffectArray.map(value, (party) => party.team.providerTeamKey),
              ),
            ];
            return arrayValueIsArray(flatMapped6) ? flatMapped6 : [flatMapped6];
          }),
        ),
      ];
      const playerKeys = EffectArray.flatMap(filtered, (transaction) => {
        const flatMapped7 = EffectArray.map(
          transaction.players,
          (player) => player.providerPlayerKey,
        );
        return arrayValueIsArray(flatMapped7) ? flatMapped7 : [flatMapped7];
      });
      const teamRefs = yield* tokens.sealCounterpartyRefs({ userId, leagueKey, teamKeys });
      const playerRefs = yield* tokens.sealPlayerRefs({ userId, leagueKey, playerKeys });
      const teamRefByKey = new Map(
        EffectArray.map(
          teamKeys,
          (key, index) => [key, EffectArray.getUnsafe(teamRefs, index)] as const,
        ),
      );
      const teamRef = (providerTeamKey: string): CounterpartyRef => {
        const ref = teamRefByKey.get(providerTeamKey);
        if (ref === undefined) {
          throw new Error("Every transaction team key must seal a counterparty reference.");
        }
        return ref;
      };
      const transactionTeamView = (
        transactionTeam: ProviderTransactionTeam,
      ): { team: CounterpartyRef; name?: string } => ({
        team: teamRef(transactionTeam.providerTeamKey),
        ...(transactionTeam.name === undefined ? {} : { name: transactionTeam.name }),
      });
      let playerOffset = 0;
      const transactions = EffectArray.map(filtered, (transaction) => {
        const players = EffectArray.map(
          EffectArray.zip(
            transaction.players,
            playerRefs.slice(playerOffset, playerOffset + transaction.players.length),
          ),
          ([player, ref]) => ({
            player: ref,
            movement: {
              kind: player.movement.kind,
              from:
                player.movement.from === undefined
                  ? null
                  : transactionTeamView(player.movement.from),
              to: player.movement.to === undefined ? null : transactionTeamView(player.movement.to),
            },
            ...(player.name === undefined ? {} : { name: player.name }),
            ...(player.primaryPosition === undefined
              ? {}
              : { primaryPosition: player.primaryPosition }),
            ...(player.displayPosition === undefined
              ? {}
              : { displayPosition: player.displayPosition }),
            ...(player.eligiblePositions === undefined
              ? {}
              : { eligiblePositions: [...player.eligiblePositions] }),
            ...(player.proTeam === undefined ? {} : { proTeam: player.proTeam }),
          }),
        );
        playerOffset += transaction.players.length;
        return {
          occurredAt: transaction.occurredAt,
          type: transaction.type,
          ...(transaction.status === undefined ? {} : { status: transaction.status }),
          completeness:
            transaction.incomplete === undefined
              ? { status: "complete" as const }
              : {
                  status: "incomplete" as const,
                  code: transaction.incomplete.code,
                  detail: transaction.incomplete.detail,
                },
          ...(transaction.parties === undefined
            ? {}
            : {
                parties: {
                  source: transaction.parties.source,
                  entries: EffectArray.map(transaction.parties.entries, (party) => ({
                    role: party.role,
                    ...transactionTeamView(party.team),
                  })),
                },
              }),
          teams: EffectArray.map(transaction.teams, transactionTeamView),
          picks: EffectArray.map(transaction.picks, (pick) => ({
            round: pick.round,
            from: pick.from === undefined ? null : transactionTeamView(pick.from),
            to: pick.to === undefined ? null : transactionTeamView(pick.to),
            original: pick.original === undefined ? null : transactionTeamView(pick.original),
          })),
          players,
        };
      });
      const fingerprintValue = yield* queryFingerprint(
        `transactions|team=${input.team}|scope=${scope}|since=${since ?? ""}|until=${until ?? ""}|order=provider`,
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      const base: Omit<TransactionsData, "transactions" | "page"> = {
        status: "ok",
        team,
        window,
        coverage: coverageEntries,
        failures,
        budget: queryBudget,
      };
      return yield* fitPage({
        schema: TransactionsSchema,
        rows: transactions,
        offset,
        limit: input.limit ?? 25,
        resource: "transactions",
        groups: undefined,
        remedy: "Narrow the `since`/`until` range or set `scope` to `team`, then request again.",
        build: (pageRows, page) => ({ ...base, transactions: [...pageRows], page }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: (row) => row.occurredAt,
      });
    });

    const getTeamSummary = Effect.fn("FantasyQueries.getTeamSummary")(function* (
      userId: UserId,
      input: GetTeamSummaryInput,
    ) {
      const context = yield* loadContext(userId, input.team);
      const team = queryTeam(context.owned);
      const agentNotes = yield* repository.recentAgentNotes(userId, input.team);
      const fetchedAt = yield* DateTime.now;
      const groups = [...new Set(input.groups ?? defaultSummaryGroups)];
      if (groups.length === 0) {
        return yield* QuerySelectionInvalid.make({
          detail:
            "Select at least one summary group: league, standings, categories, matchup, schedule, or roster.",
        });
      }
      const includes = (group: SummaryGroup): boolean => groups.includes(group);
      if (input.window !== undefined && input.days !== undefined) {
        return yield* QuerySelectionInvalid.make({
          detail: "Pass `window` or `days` for the schedule, not both.",
        });
      }
      const requestedDates =
        input.window === undefined
          ? undefined
          : scheduleWindowDates(input.window.start, input.window.end);
      if (input.window !== undefined && requestedDates === undefined) {
        return yield* QuerySelectionInvalid.make({
          detail:
            "`window` needs real `YYYY-MM-DD` dates in order, with `start` on or before `end`.",
        });
      }
      const coverageEntries: QueryCoverage[] = [];
      const failures: QueryFailure[] = [];
      const statRefs = new Map<number, StatRef>();

      const leagueOutcome = yield* readLeague(context);
      const league = leagueOutcome._tag === "ok" ? leagueOutcome.value : undefined;
      const leagueSection: TeamSummaryData["league"] = !includes("league")
        ? undefined
        : leagueOutcome._tag === "ok"
          ? {
              status: "available",
              ...leagueFacts(leagueOutcome.value),
              gamesCaps: {
                gamesPlayed: declared(leagueOutcome.value.maxGamesPlayed),
                inningsPitched: declared(leagueOutcome.value.maxInningsPitched),
              },
              transactionTiming: {
                ...(leagueOutcome.value.weeklyDeadline === undefined
                  ? {}
                  : { weeklyDeadline: leagueOutcome.value.weeklyDeadline }),
                ...(leagueOutcome.value.rosterChange === undefined
                  ? {}
                  : { rosterChange: leagueOutcome.value.rosterChange.rule }),
                ...(leagueOutcome.value.waiverDays === undefined
                  ? {}
                  : { waiverDays: leagueOutcome.value.waiverDays }),
              },
            }
          : leagueOutcome._tag === "unsupported"
            ? { status: "unsupported", detail: leagueOutcome.detail }
            : { status: "degraded", detail: leagueOutcome.failure.message };
      coverageEntries.push(
        leagueOutcome._tag === "ok"
          ? coverage("league", "league_settings", fetchedAt)
          : leagueOutcome._tag === "unsupported"
            ? unsupportedCoverage("league", "league_settings", fetchedAt, leagueOutcome.detail)
            : degradedCoverage(
                "league",
                "league_settings",
                fetchedAt,
                leagueOutcome.failure.message,
              ),
      );
      if (leagueOutcome._tag === "failed") {
        failures.push(leagueOutcome.failure);
      }

      const waiverBidOutcome =
        league?.usesFaab === true
          ? yield* readOutcome(
              context,
              "league_teams",
              context.provider.readLeagueTeams({
                ...providerIdentity(context),
                providerLeagueKey: context.owned.team.providerLeagueKey,
              }),
            )
          : undefined;
      const waiverBid: TeamSummaryData["waiverBid"] =
        league === undefined
          ? undefined
          : league.usesFaab === true
            ? waiverBidOf(waiverBidOutcome, context.owned.team.providerTeamKey)
            : { kind: "bidless" };
      if (waiverBidOutcome !== undefined) {
        coverageEntries.push(
          waiverBidOutcome._tag === "ok"
            ? coverage("waiver_bid", "league_teams", fetchedAt)
            : waiverBidOutcome._tag === "unsupported"
              ? unsupportedCoverage(
                  "waiver_bid",
                  "league_teams",
                  fetchedAt,
                  waiverBidOutcome.detail,
                )
              : degradedCoverage(
                  "waiver_bid",
                  "league_teams",
                  fetchedAt,
                  waiverBidOutcome.failure.message,
                ),
        );
        if (waiverBidOutcome._tag === "failed") {
          failures.push(waiverBidOutcome.failure);
        }
      }

      const standingsNeeded = includes("standings") || includes("categories");
      const standingsOutcome = standingsNeeded
        ? yield* readOutcome(
            context,
            "standings",
            context.provider.readStandings({
              ...providerIdentity(context),
              providerLeagueKey: context.owned.team.providerLeagueKey,
            }),
          )
        : undefined;
      const categoryLabelsByStat = categoryLabels(league);
      const standingTable =
        standingsOutcome?._tag === "ok"
          ? yield* standingRows(
              context,
              tokens,
              standingsOutcome.value,
              league === undefined ? undefined : categoryLabelsByStat,
              acquisitionLimitValues(league),
            )
          : { rows: [] as ReadonlyArray<StandingRow>, omittedCategoryCount: 0 };
      const rows = standingTable.rows;
      const current = EffectOption.getOrUndefined(
        EffectArray.findFirst(rows, (row) => row.current),
      );
      if (standingsOutcome !== undefined) {
        coverageEntries.push(
          standingsOutcome._tag === "ok"
            ? coverage("standings", "standings", fetchedAt)
            : standingsOutcome._tag === "unsupported"
              ? unsupportedCoverage("standings", "standings", fetchedAt, standingsOutcome.detail)
              : degradedCoverage(
                  "standings",
                  "standings",
                  fetchedAt,
                  standingsOutcome.failure.message,
                ),
        );
        if (standingsOutcome._tag === "failed") {
          failures.push(standingsOutcome.failure);
        }
      }
      const standingsDetail =
        standingsOutcome === undefined
          ? "The standings group was not requested."
          : standingsOutcome._tag === "ok"
            ? "Your league standings did not include this team."
            : standingsOutcome._tag === "failed"
              ? standingsOutcome.failure.message
              : standingsOutcome.detail;
      const standingSection = standingSummary({
        included: includes("standings"),
        current,
        detail: standingsDetail,
      });
      const recordSection = recordSummary({
        included: includes("standings"),
        current,
        detail: standingsDetail,
      });
      const categoryTotals = categoryTotalsSummary({
        included: includes("categories"),
        current,
        league,
        detail: standingsDetail,
        omittedCount: standingTable.omittedCategoryCount,
      });
      const categoryPoints = categoryPointsSummary({
        included: includes("categories"),
        current,
        rows,
        league,
        detail: standingsDetail,
        omittedCount: standingTable.omittedCategoryCount,
      });
      const standingsSection = standingsSummary({
        included: includes("standings"),
        outcome: standingsOutcome?._tag,
        rows,
        league,
        detail: standingsDetail,
      });
      const hasGamesCap = (league?.maxGamesPlayed ?? 0) > 0 || (league?.maxInningsPitched ?? 0) > 0;
      const gamesOutcome =
        includes("standings") && hasGamesCap
          ? yield* readOutcome(
              context,
              "games_played",
              context.provider.readGamesPlayed({
                ...providerIdentity(context),
                providerLeagueKey: context.owned.team.providerLeagueKey,
                providerTeamKey: context.owned.team.providerTeamKey,
              }),
            )
          : undefined;
      if (gamesOutcome !== undefined) {
        coverageEntries.push(
          gamesOutcome._tag === "ok"
            ? coverage("games_played", "games_played", fetchedAt)
            : gamesOutcome._tag === "unsupported"
              ? unsupportedCoverage("games_played", "games_played", fetchedAt, gamesOutcome.detail)
              : degradedCoverage(
                  "games_played",
                  "games_played",
                  fetchedAt,
                  gamesOutcome.failure.message,
                ),
        );
        if (gamesOutcome._tag === "failed") {
          failures.push(gamesOutcome.failure);
        }
      }
      const gamesPlayedUsage: NonNullable<
        Extract<TeamSummaryData["acquisitionUsage"], { status: "available" }>
      >["gamesPlayedUsage"] =
        gamesOutcome?._tag === "ok" &&
        (gamesOutcome.value.games.length > 0 || gamesOutcome.value.innings !== undefined)
          ? {
              status: "available",
              games: [...gamesOutcome.value.games],
              ...(gamesOutcome.value.innings === undefined
                ? {}
                : { innings: gamesOutcome.value.innings }),
            }
          : {
              status: "not_published",
              detail:
                gamesOutcome?._tag === "failed"
                  ? gamesOutcome.failure.message
                  : gamesOutcome?._tag === "unsupported"
                    ? gamesOutcome.detail
                    : limitation(context.provider, "per_team_games_played"),
            };
      const acquisitionUsageSection: TeamSummaryData["acquisitionUsage"] = !includes("standings")
        ? undefined
        : current === undefined || standingsOutcome?._tag !== "ok"
          ? { status: "unsupported", detail: standingsDetail }
          : league === undefined
            ? {
                status: "unsupported",
                detail:
                  "The league settings could not be read, so the acquisition limits and any remaining count cannot be verified.",
              }
            : {
                status: "available",
                limits: acquisitionLimitsOf(league),
                usage: current.acquisitionUsage,
                gamesPlayedUsage,
              };

      const window = league?.periodWindow;
      const period = currentPeriod(window);
      const hasProfessionalGameSource =
        gameSources.sourceFor(context.owned.team.league) !== undefined;
      const readRoster = (
        requested: QueryPeriod | undefined,
      ): Effect.Effect<
        ReadOutcome<ProviderRoster>,
        QueryConnectionNotReady | QueryPersistenceFailed
      > =>
        readOutcome(
          context,
          "roster",
          context.provider.readRoster({
            ...providerIdentity(context),
            providerTeamKey: context.owned.team.providerTeamKey,
            period: providerRosterPeriod(requested),
          }),
        );
      let rosterOutcome: ReadOutcome<ProviderRoster> | undefined;
      if (includes("roster") || (includes("schedule") && hasProfessionalGameSource)) {
        rosterOutcome = yield* readRoster(period);
        if (
          rosterOutcome._tag === "failed" &&
          rosterOutcome.failure.code === "period_unavailable"
        ) {
          rosterOutcome = yield* readRoster(undefined);
        }
        if (rosterOutcome._tag === "ok") {
          coverageEntries.push(
            rosterOutcome.value.coverage.type === "week"
              ? coverage("roster", "roster", fetchedAt, {
                  week: rosterOutcome.value.coverage.week,
                })
              : coverage(
                  "roster",
                  "roster",
                  fetchedAt,
                  undefined,
                  `Date-scoped roster for ${rosterOutcome.value.coverage.date}`,
                ),
          );
        } else {
          coverageEntries.push(
            rosterOutcome._tag === "unsupported"
              ? unsupportedCoverage("roster", "roster", fetchedAt, rosterOutcome.detail)
              : degradedCoverage("roster", "roster", fetchedAt, rosterOutcome.failure.message),
          );
          if (rosterOutcome._tag === "failed") {
            failures.push(rosterOutcome.failure);
          }
        }
      }
      const rosterPlayers = rosterOutcome?._tag === "ok" ? rosterOutcome.value.players : [];
      const draft = yield* draftProvenance(
        context,
        fetchedAt,
        includes("roster")
          ? EffectArray.map(rosterPlayers, (player) => player.providerPlayerKey)
          : [],
        "roster",
      );
      if (draft.coverage !== undefined) {
        coverageEntries.push(draft.coverage);
      }
      for (const failure of draft.failures ?? []) {
        failures.push(failure);
      }
      const rosterRefs = yield* tokens.sealPlayerRefs({
        userId,
        leagueKey: context.owned.team.providerLeagueKey,
        playerKeys: EffectArray.map(rosterPlayers, (player) => player.providerPlayerKey),
      });
      const rosterCoverage =
        rosterOutcome?._tag === "ok" ? rosterOutcome.value.coverage : undefined;
      const rosterPeriod =
        includes("roster") && rosterCoverage?.type === "week"
          ? { week: rosterCoverage.week }
          : undefined;
      const rosterProjectionByKey = new Map<string, number>();
      if (
        includes("roster") &&
        rosterPeriod !== undefined &&
        period !== undefined &&
        rosterPeriod.week === period.week &&
        context.provider.capabilities.projections.sports.includes(context.owned.team.sport)
      ) {
        const weekOutcome = yield* readOutcome(
          context,
          "player_weeks",
          context.provider.readPlayerWeeks({
            ...providerIdentity(context),
            providerLeagueKey: context.owned.team.providerLeagueKey,
            providerPlayerKeys: EffectArray.map(
              rosterPlayers,
              (player) => player.providerPlayerKey,
            ),
            week: rosterPeriod,
          }),
        );
        if (weekOutcome._tag === "ok") {
          for (const fact of weekOutcome.value) {
            if (fact.projectedRank !== undefined) {
              rosterProjectionByKey.set(fact.providerPlayerKey, fact.projectedRank);
            }
          }
        }
      }
      const rosterRowByKey = new Map<string, SummaryRosterPlayer>();
      for (const [player, ref] of EffectArray.zip(rosterPlayers, rosterRefs)) {
        const week =
          rosterCoverage === undefined
            ? undefined
            : rosterWeek(
                player,
                rosterCoverage,
                rosterProjectionByKey.get(player.providerPlayerKey),
              );
        rosterRowByKey.set(player.providerPlayerKey, {
          player: ref,
          providerPlayerId: player.providerPlayerKey,
          name: player.name,
          draft: draft.lookup(player.providerPlayerKey),
          slot: player.slot,
          primaryPosition: player.primaryPosition,
          eligiblePositions: player.eligiblePositions,
          proTeam: player.proTeamAbbreviation ?? null,
          ...(week === undefined ? {} : { week }),
          injury: {
            reported: player.injuryCode !== undefined || player.injuryDetail !== undefined,
            ...(player.injuryCode === undefined ? {} : { code: player.injuryCode }),
          },
          startingStatus: startingStatusOf(player.startingLineup),
        });
      }

      const matchupOutcome =
        (!includes("matchup") && !includes("schedule")) || period === undefined
          ? undefined
          : yield* readOutcome(
              context,
              "matchups",
              context.provider.readMatchups({
                ...providerIdentity(context),
                providerLeagueKey: context.owned.team.providerLeagueKey,
                providerTeamKey: context.owned.team.providerTeamKey,
                period,
              }),
            );
      const findOwnMatchup = (
        entries: ReadonlyArray<ProviderMatchup> | undefined,
      ): ProviderMatchup | undefined =>
        optionalArrayValue(entries, (value) =>
          EffectOption.getOrUndefined(
            EffectArray.findFirst(
              value,
              (entry) =>
                entry.home.providerTeamKey === context.owned.team.providerTeamKey ||
                entry.away.providerTeamKey === context.owned.team.providerTeamKey,
            ),
          ),
        );
      const ownSide = (matchup: ProviderMatchup): ProviderTeamScore =>
        matchup.home.providerTeamKey === context.owned.team.providerTeamKey
          ? matchup.home
          : matchup.away;
      const opponentSide = (matchup: ProviderMatchup): ProviderTeamScore =>
        matchup.home.providerTeamKey === context.owned.team.providerTeamKey
          ? matchup.away
          : matchup.home;
      const currentMatchup =
        matchupOutcome?._tag === "ok" ? findOwnMatchup(matchupOutcome.value) : undefined;
      let matchupSection: TeamSummaryData["matchup"];
      if (!includes("matchup")) {
        matchupSection = undefined;
      } else if (period === undefined) {
        matchupSection = {
          status: "unsupported",
          detail:
            league === undefined
              ? "The league's current scoring week could not be read."
              : "This league format publishes no scoring-week matchups.",
        };
      } else if (matchupOutcome === undefined || matchupOutcome._tag !== "ok") {
        matchupSection = {
          status: "unsupported",
          detail:
            matchupOutcome === undefined
              ? "The current matchup was not read."
              : matchupOutcome._tag === "failed"
                ? matchupOutcome.failure.message
                : matchupOutcome.detail,
        };
        if (matchupOutcome?._tag === "failed") {
          failures.push(matchupOutcome.failure);
        }
      } else if (currentMatchup === undefined) {
        matchupSection = {
          status: "unsupported",
          detail: "Your league returned no matchup for this team in the current week.",
        };
      } else {
        const own = ownSide(currentMatchup);
        const opponent = opponentSide(currentMatchup);
        const opponentRef = yield* counterpartyRef(context, tokens, opponent.providerTeamKey);
        let playerScores =
          own.playerScores !== undefined && own.playerScores.length > 0
            ? EffectArray.map(own.playerScores, (entry) => ({
                providerPlayerId: entry.providerPlayerKey,
                rosterPosition: entry.rosterPosition,
                points: entry.points,
                projectedPoints: entry.projectedPoints,
                ...(entry.minutesRemaining === undefined
                  ? {}
                  : { minutesRemaining: entry.minutesRemaining }),
              }))
            : undefined;
        if (
          playerScores === undefined &&
          includes("roster") &&
          rosterPlayers.length > 0 &&
          (own.projectedPoints !== null || own.points !== null)
        ) {
          const detailRead = yield* context.provider
            .readPlayerDetails({
              ...providerIdentity(context),
              providerLeagueKey: context.owned.team.providerLeagueKey,
              providerPlayerKeys: EffectArray.map(
                rosterPlayers,
                (player) => player.providerPlayerKey,
              ),
              sport: context.owned.team.sport,
              period: { kind: "week", week: currentMatchup.period.week },
              currentPeriod: currentMatchup.period.week,
              seasonStart: league?.startDate,
              seasonEnd: league?.endDate,
            })
            .pipe(Effect.option);
          if (EffectOption.isSome(detailRead) && detailRead.value.length > 0) {
            const slotByKey = new Map(
              EffectArray.map(rosterPlayers, (player) => [
                player.providerPlayerKey,
                player.slot.status === "verified" ? player.slot.slot : player.primaryPosition,
              ]),
            );
            const fallback = EffectArray.flatMap(detailRead.value, (detail) => {
              if (detail.points === undefined && detail.projectedPoints === undefined) {
                return [];
              }
              return [
                {
                  providerPlayerId: detail.providerPlayerKey,
                  rosterPosition:
                    slotByKey.get(detail.providerPlayerKey) ?? detail.primaryPosition ?? "BN",
                  points: detail.points ?? null,
                  projectedPoints: detail.projectedPoints ?? null,
                },
              ];
            });
            if (fallback.length > 0) {
              playerScores = fallback;
            }
          }
        }
        matchupSection = {
          status: "available",
          period: currentMatchup.period,
          opponent: { team: opponentRef, name: opponent.name },
          points: own.points,
          opponentPoints: opponent.points,
          projectedPoints: own.projectedPoints,
          opponentProjectedPoints: opponent.projectedPoints,
          ...(own.winProbability === null ? {} : { winProbability: own.winProbability }),
          ...(own.remainingGames === undefined ? {} : { remainingGames: own.remainingGames }),
          ...(opponent.remainingGames === undefined
            ? {}
            : { opponentRemainingGames: opponent.remainingGames }),
          ...(includes("categories") &&
          (own.categoryTotals.length > 0 || opponent.categoryTotals.length > 0)
            ? {
                categories: yield* summaryMatchupCategories(
                  context,
                  tokens,
                  statRefs,
                  own.categoryTotals,
                  opponent.categoryTotals,
                  categoryLabelsByStat,
                  matchupValueMissing,
                ),
              }
            : {}),
          ...(playerScores !== undefined && playerScores.length > 0 ? { playerScores } : {}),
          ...(currentMatchup.status === undefined ? {} : { statusLabel: currentMatchup.status }),
          ...(currentMatchup.isPlayoffs === undefined
            ? {}
            : { isPlayoffs: currentMatchup.isPlayoffs }),
        };
      }
      if (matchupSection !== undefined) {
        coverageEntries.push(
          matchupSection.status === "available"
            ? coverage("matchups", "matchups", fetchedAt, period)
            : unsupportedCoverage("matchups", "matchups", fetchedAt, matchupSection.detail),
        );
      }

      const windowDates = publishedWeekWindow(
        currentMatchup,
        matchupOutcome?._tag === "ok" ? matchupOutcome.value : undefined,
      );
      const scheduleWindowResolution: ScheduleWindowResolution = !includes("schedule")
        ? { status: "unavailable", detail: "The schedule group was not requested." }
        : league === undefined
          ? { status: "unavailable", detail: leagueUnavailableDetail(leagueOutcome) }
          : resolveScheduleWindow({
              league,
              period,
              requestedDates,
              days: input.days,
              weekDates: windowDates,
              hasProfessionalGameSource,
            });
      const schedulePeriod =
        scheduleWindowResolution.status === "resolved"
          ? scheduleWindowResolution.period
          : undefined;
      const scheduleWindow =
        scheduleWindowResolution.status === "resolved"
          ? scheduleWindowResolution.window
          : undefined;
      const requestedScheduleDates =
        scheduleWindow === undefined
          ? undefined
          : scheduleWindowDates(scheduleWindow.start, scheduleWindow.end);
      const providerDateBound = context.provider.capabilities.scheduleRead.maximumDates;
      const providerScheduleBoundDetail =
        !hasProfessionalGameSource &&
        requestedScheduleDates !== undefined &&
        requestedScheduleDates.length > providerDateBound
          ? `One read of this league's roster schedule covers at most ${String(providerDateBound)} dates, and this window covers ${String(requestedScheduleDates.length)}. Ask for a narrower window or use \`days\`.`
          : undefined;
      const scheduleOutcome =
        !includes("schedule") ||
        schedulePeriod === undefined ||
        hasProfessionalGameSource ||
        providerScheduleBoundDetail !== undefined
          ? undefined
          : yield* readOutcome(
              context,
              "schedule",
              readProviderOpponent({
                store: scheduleObservations,
                provider: context.provider,
                material: providerIdentity(context),
                teamId: context.owned.team.id,
                sport: context.owned.team.sport,
                providerTeamKey: context.owned.team.providerTeamKey,
                period: schedulePeriod,
              }),
            );
      const gamesRemainingSources = new Set<GamesRemainingSource>();
      const schedulePlayerByKey = new Map<string, SummarySchedulePlayer>();
      let scheduleSection: TeamSummaryData["schedule"];
      if (!includes("schedule")) {
        scheduleSection = undefined;
      } else if (scheduleWindowResolution.status === "unavailable") {
        scheduleSection = {
          status: "unsupported",
          detail: scheduleWindowResolution.detail,
        };
      } else if (providerScheduleBoundDetail !== undefined) {
        scheduleSection = { status: "unsupported", detail: providerScheduleBoundDetail };
      } else if (hasProfessionalGameSource) {
        const professional = yield* professionalScheduleSection({
          calendar,
          league: context.owned.team.league,
          sport: context.owned.team.sport,
          rosterPlayers,
          rosterRefs,
          rosterRowByKey,
          window: scheduleWindow,
          period,
          store: scheduleObservations,
        });
        scheduleSection = professional.section;
        for (const [providerPlayerKey, row] of professional.players) {
          schedulePlayerByKey.set(providerPlayerKey, row);
        }
        if (professional.section.status === "available") {
          coverageEntries.push(
            coverage(
              "schedule",
              "professional_games",
              professional.section.observedAt,
              undefined,
              "Games and opponents from the league's professional schedule.",
            ),
          );
        }
      } else if (schedulePeriod === undefined || scheduleOutcome === undefined) {
        scheduleSection = {
          status: "unsupported",
          detail: "Your league did not return a schedule for this window.",
        };
      } else if (scheduleOutcome._tag !== "ok") {
        scheduleSection = {
          status: "unsupported",
          detail:
            scheduleOutcome._tag === "failed"
              ? scheduleOutcome.failure.message
              : scheduleOutcome.detail,
        };
        if (scheduleOutcome._tag === "failed") {
          failures.push(scheduleOutcome.failure);
        }
      } else {
        const schedule = scheduleOutcome.value.schedule;
        const professionalWindow = scheduleWindow ?? windowDates;
        const professionalGames: ProfessionalScheduleGames =
          professionalWindow === undefined
            ? {
                status: "unavailable" as const,
                detail:
                  "Your league publishes no date window for this schedule, so the league's games cannot be placed on its dates.",
              }
            : yield* readProfessionalScheduleGames({
                calendar,
                league: context.owned.team.league,
                from: professionalWindow.start,
                to: professionalWindow.end,
              });
        const scheduleDates =
          scheduleWindow === undefined ? undefined : scheduleDateCounts(schedule);
        const leagueByDate =
          professionalGames.status === "available"
            ? leagueGamesByDate(professionalGames.games)
            : undefined;
        const offNightByDate = new Map<string, boolean>();
        if (
          leagueByDate !== undefined &&
          professionalGames.status === "available" &&
          scheduleDates !== undefined
        ) {
          for (const entry of scheduleDates) {
            offNightByDate.set(
              entry.date,
              isLeagueOffNight({
                teamsPlaying: leagueByDate.get(entry.date)?.teamsPlaying ?? 0,
                teamCount: professionalGames.teamCount,
              }),
            );
          }
        }
        let providerFallbackForMissingGame = 0;
        const scheduleRefs = yield* tokens.sealPlayerRefs({
          userId,
          leagueKey: context.owned.team.providerLeagueKey,
          playerKeys: EffectArray.map(schedule.players, (player) => player.providerPlayerKey),
        });
        for (const [player, sealedRef] of EffectArray.zip(schedule.players, scheduleRefs)) {
          const rosterRow = rosterRowByKey.get(player.providerPlayerKey);
          const providerGames = providerGamesInWindow(player.games, scheduleWindow);
          const professionalCount =
            professionalGames.status === "available" && player.proTeamKey !== undefined
              ? countGamesForTeam(professionalGames.games, player.proTeamKey)
              : undefined;
          const gamesRemaining: SummarySchedulePlayer["gamesRemaining"] =
            professionalCount === undefined
              ? {
                  status: "available",
                  count: providerGames.length,
                  source: "provider_opponent",
                }
              : professionalCount > 0
                ? {
                    status: "available",
                    count: professionalCount,
                    source: "professional_games",
                  }
                : providerGames.length > 0
                  ? {
                      status: "available",
                      count: providerGames.length,
                      source: "provider_opponent",
                    }
                  : {
                      status: "available",
                      count: 0,
                      source: "professional_games",
                    };
          gamesRemainingSources.add(gamesRemaining.source);
          if (
            professionalCount !== undefined &&
            professionalCount === 0 &&
            providerGames.length > 0
          ) {
            providerFallbackForMissingGame += 1;
          }
          schedulePlayerByKey.set(player.providerPlayerKey, {
            player: rosterRow?.player ?? sealedRef,
            providerPlayerId: player.providerPlayerKey,
            name: rosterRow?.name ?? player.name,
            proTeam: rosterRow?.proTeam ?? player.proTeamAbbreviation ?? null,
            status: providerGames.length === 0 ? "no_games" : "scheduled",
            gameCount: providerGames.length,
            games: scheduledGames(providerGames, offNightByDate),
            gamesRemaining,
          });
        }
        scheduleSection = {
          status: "available",
          coverage: scheduleWindowResolution.coverage,
          ...(period === undefined ? {} : { period }),
          ...(scheduleWindow === undefined ? {} : { window: scheduleWindow }),
          observedAt: scheduleOutcome.value.observedAt,
          ...(scheduleDates === undefined
            ? {}
            : {
                dates: EffectArray.map(scheduleDates, (entry) => {
                  const league = leagueByDate?.get(entry.date);
                  const offNight = offNightByDate.get(entry.date);
                  return {
                    date: entry.date,
                    rosterGames: entry.rosterGames,
                    ...(offNight === undefined
                      ? {}
                      : {
                          leagueGames: league?.games ?? 0,
                          teamsPlaying: league?.teamsPlaying ?? 0,
                          offNight,
                        }),
                  };
                }),
              }),
          offNights:
            offNightByDate.size > 0
              ? {
                  status: "available",
                  definition: leagueOffNightDefinition,
                  sport: "hockey",
                }
              : {
                  status: "unsupported",
                  detail: offNightsUnavailableDetail({
                    professionalGames,
                    scheduleWindow,
                    coverage: scheduleWindowResolution.coverage,
                  }),
                },
          gamesRemaining: gamesRemainingState({
            sources: gamesRemainingSources,
            professionalGames,
            window:
              professionalWindow === undefined
                ? undefined
                : (scheduleWindow ?? {
                    start: professionalWindow.start,
                    end: professionalWindow.end,
                    source: "period",
                  }),
            providerObservedAt: scheduleOutcome.value.observedAt,
            providerFallbackForMissingGame,
          }),
          players: [],
          detail: schedulePeriodDetail({
            coverage: scheduleWindowResolution.coverage,
            period,
            window: scheduleWindow,
            dates: schedule.dates,
            maximumDates: context.provider.capabilities.scheduleRead.maximumDates,
          }),
        };
        coverageEntries.push(
          scheduleWindow === undefined
            ? coverage("schedule", "roster_schedule", fetchedAt, period)
            : coverage(
                "schedule",
                "roster_schedule",
                fetchedAt,
                undefined,
                `Dated roster reads for ${EffectArray.join(schedule.dates, ", ")}`,
              ),
        );
        if (professionalGames.status === "available") {
          coverageEntries.push(
            coverage(
              "schedule",
              "professional_games",
              professionalGames.observedAt,
              undefined,
              "Games remaining and off nights counted from the league's professional games.",
            ),
          );
        }
      }
      if (scheduleSection?.status === "unsupported") {
        coverageEntries.push(
          unsupportedCoverage(
            "schedule",
            hasProfessionalGameSource ? "professional_games" : "roster_schedule",
            fetchedAt,
            scheduleSection.detail,
          ),
        );
      }

      const scheduleWeek = (
        period: QueryPeriod,
        current: boolean,
        remaining: ProviderRemainingGames,
      ): typeof SummaryScheduleWeek.Type => ({
        period,
        current,
        completed: remaining.completed,
        live: remaining.live,
        remaining: remaining.remaining,
      });
      const currentRemaining =
        currentMatchup === undefined ? undefined : ownSide(currentMatchup).remainingGames;
      let remainingGamesSection: TeamSummaryData["remainingPlayerGames"];
      if (!includes("matchup")) {
        remainingGamesSection = undefined;
      } else if (period === undefined) {
        remainingGamesSection = {
          status: "unsupported",
          detail: "This league format publishes no scoring-week schedule.",
        };
      } else if (currentRemaining === undefined) {
        remainingGamesSection = {
          status: "unsupported",
          detail: limitation(context.provider, "team_remaining_games"),
        };
      } else {
        const nextPeriod =
          league?.periodWindow === undefined || period.week >= league.periodWindow.end
            ? undefined
            : { week: period.week + 1 };
        const nextOutcome =
          nextPeriod === undefined
            ? undefined
            : yield* readOutcome(
                context,
                "matchups",
                context.provider.readMatchups({
                  ...providerIdentity(context),
                  providerLeagueKey: context.owned.team.providerLeagueKey,
                  period: nextPeriod,
                }),
              );
        const nextMatchup =
          nextOutcome?._tag === "ok" ? findOwnMatchup(nextOutcome.value) : undefined;
        const nextRemaining =
          nextMatchup === undefined ? undefined : ownSide(nextMatchup).remainingGames;
        const nextWeek =
          nextPeriod !== undefined && nextRemaining !== undefined
            ? [scheduleWeek(nextPeriod, false, nextRemaining)]
            : [];
        remainingGamesSection = {
          status: "available",
          unit: "fantasy_team_player_games",
          weeks: [scheduleWeek(period, true, currentRemaining), ...nextWeek],
          ...(nextPeriod === undefined
            ? { detail: "This is the final scoring week of the season." }
            : nextWeek.length === 0
              ? { detail: "Your league did not publish remaining games for the next week." }
              : {}),
        };
      }
      if (remainingGamesSection !== undefined) {
        coverageEntries.push(
          remainingGamesSection.status === "available"
            ? coverage("remaining_player_games", "matchups", fetchedAt, period)
            : unsupportedCoverage(
                "remaining_player_games",
                "matchups",
                fetchedAt,
                remainingGamesSection.detail,
              ),
        );
      }

      const available =
        (includes("league") && leagueOutcome._tag === "ok") ||
        (standingsNeeded && standingsOutcome?._tag === "ok") ||
        (includes("roster") && rosterOutcome?._tag === "ok") ||
        (includes("schedule") && scheduleSection?.status === "available") ||
        (includes("matchup") && matchupSection?.status === "available");
      const status: QueryStatus = available ? "ok" : failures.length > 0 ? "failed" : "unsupported";
      const fingerprintValue = yield* queryFingerprint(
        EffectArray.join(
          [
            "team_summary",
            `team=${input.team}`,
            `groups=${EffectArray.join([...groups].sort(), ",")}`,
            `period=${rosterPeriod === undefined ? "date" : String(rosterPeriod.week)}`,
            `window=${input.window === undefined ? "period" : `${input.window.start}..${input.window.end}`}`,
            `days=${input.days === undefined ? "default" : String(input.days)}`,
            "order=slot,player,rank",
          ],
          "|",
        ),
      );
      const now = yield* DateTime.now;
      const offset = yield* openOffset(userId, fingerprintValue, input.cursor, now);
      const rosterSummary =
        !includes("roster") || rosterOutcome?._tag !== "ok" || league === undefined
          ? undefined
          : rosterOccupancy({
              rule: rosterRuleOf(league.rosterConstraints, league.rosterPositions),
              players: rosterPlacePlayers(rosterPlayers),
            });
      const freeable =
        !includes("roster") || rosterOutcome?._tag !== "ok" || league === undefined
          ? []
          : planReserveMoves({
              rule: rosterRuleOf(league.rosterConstraints, league.rosterPositions),
              players: rosterPlacementPlayers(rosterPlayers),
            });
      const illegalSlots: ReadonlyArray<SummaryIllegalSlot> = optionalArrayValue(
        rosterSummary?.illegal ?? [],
        (value) =>
          EffectArray.flatMap(value, (occupant) => {
            const row = rosterRowByKey.get(occupant.key);
            return row === undefined
              ? []
              : [
                  {
                    player: row.player,
                    name: occupant.name,
                    slot: occupant.slot,
                    eligiblePositions: occupant.positions,
                    detail: occupant.detail,
                  },
                ];
          }),
      );
      const canFree: ReadonlyArray<RosterFreeablePlace> = EffectArray.flatMap(freeable, (move) => {
        const row = rosterRowByKey.get(move.playerKey);
        return row === undefined
          ? []
          : [
              {
                player: row.player,
                name: move.playerName,
                list: move.toSlot,
                place: move.fromSlot,
              },
            ];
      });
      const illegal: ReadonlyArray<RosterBlocker> = optionalArrayValue(
        rosterSummary?.illegal ?? [],
        (value) =>
          EffectArray.flatMap(value, (blocker) => {
            const row = rosterRowByKey.get(blocker.key);
            return row === undefined
              ? []
              : [
                  {
                    player: row.player,
                    name: blocker.name,
                    slot: blocker.slot,
                    fact: blocker.fact,
                    cure: blocker.cure,
                  },
                ];
          }),
      );
      const possibleAdds =
        rosterSummary === undefined
          ? undefined
          : rosterSummary.places.free +
            EffectArray.reduce(rosterSummary.reserve, 0, (total, list) => total + list.free);
      const seasonProgress = seasonProgressOf(league);
      const base: Omit<TeamSummaryData, "roster" | "page" | "schedule"> = {
        status,
        team,
        ...(rosterPeriod === undefined ? {} : { period: rosterPeriod }),
        ...(seasonProgress === undefined ? {} : { seasonProgress }),
        ...(leagueSection === undefined ? {} : { league: leagueSection }),
        ...(standingSection === undefined ? {} : { standing: standingSection }),
        ...(recordSection === undefined ? {} : { record: recordSection }),
        ...(categoryTotals === undefined ? {} : { categoryTotals }),
        ...(categoryPoints === undefined ? {} : { categoryPoints }),
        ...(standingsSection === undefined ? {} : { standings: standingsSection }),
        ...(acquisitionUsageSection === undefined
          ? {}
          : { acquisitionUsage: acquisitionUsageSection }),
        ...(matchupSection === undefined ? {} : { matchup: matchupSection }),
        ...(remainingGamesSection === undefined
          ? {}
          : { remainingPlayerGames: remainingGamesSection }),
        ...(waiverBid === undefined ? {} : { waiverBid }),
        ...(includes("roster")
          ? {
              illegalSlots,
              ...(rosterSummary === undefined || possibleAdds === undefined
                ? {}
                : {
                    places: rosterSummary.places,
                    reserve: rosterSummary.reserve,
                    addsPossible: possibleAdds,
                    canFree,
                    addsWithFixes: possibleAdds + canFree.length,
                    illegal,
                  }),
            }
          : {}),
        ownerNote: ownerNoteOf(context.owned.team),
        agentNotes,
        coverage: coverageEntries,
        failures,
        budget: summaryBudget,
      };
      const playerRows: ReadonlyArray<{
        readonly roster: SummaryRosterPlayer | undefined;
        readonly schedule: SummarySchedulePlayer | undefined;
      }> = [
        ...EffectArray.map(rosterPlayers, (player) => ({
          roster: rosterRowByKey.get(player.providerPlayerKey),
          schedule: schedulePlayerByKey.get(player.providerPlayerKey),
        })),
        ...EffectArray.map(
          EffectArray.filter(
            [...schedulePlayerByKey],
            ([providerPlayerKey]) => !rosterRowByKey.has(providerPlayerKey),
          ),
          ([, row]) => ({ roster: undefined, schedule: row }),
        ),
      ];
      const sectionCandidates: Array<readonly [string, unknown]> = EffectArray.filter(
        Object.entries(base),
        ([name]) =>
          name !== "status" &&
          name !== "team" &&
          name !== "coverage" &&
          name !== "failures" &&
          name !== "budget",
      );
      if (includes("roster")) {
        sectionCandidates.push(["roster", playerRows[0]?.roster]);
      }
      if (scheduleSection !== undefined) {
        sectionCandidates.push(["schedule", scheduleSection]);
      }
      const largestSection = largestSectionBytes(sectionCandidates);
      return yield* fitPage({
        schema: TeamSummarySchema,
        rows: playerRows,
        offset,
        limit: input.limit ?? 50,
        budget: summaryBudget,
        ...(includes("roster")
          ? {
              resource: "team_summary.roster",
              groups: summaryGroups,
              remedy: `Request fewer summary groups so the selected sections and one roster page fit, or drop \`roster\` entirely and page it with \`get_rosters\`. ${largestSection} The roster pages with the returned cursor, and the available groups are league, standings, categories, matchup, schedule, and roster.`,
            }
          : {
              resource: "team_summary",
              groups: summaryGroups,
              remedy: `No roster page was requested, so the selected sections alone exceed the result budget. ${largestSection} Request fewer groups (currently ${EffectArray.join(groups, ", ")}); available groups are league, standings, categories, matchup, schedule, and roster.`,
            }),
        build: (pageRows, page) => ({
          ...base,
          ...(includes("roster")
            ? {
                roster: EffectArray.flatMap(pageRows, (row) => {
                  const flatMapped8 = row.roster === undefined ? [] : [row.roster];
                  return arrayValueIsArray(flatMapped8) ? flatMapped8 : [flatMapped8];
                }),
              }
            : {}),
          ...(scheduleSection === undefined
            ? {}
            : {
                schedule:
                  scheduleSection.status === "available"
                    ? {
                        ...scheduleSection,
                        players: EffectArray.flatMap(pageRows, (row) => {
                          const flatMapped9 = row.schedule === undefined ? [] : [row.schedule];
                          return arrayValueIsArray(flatMapped9) ? flatMapped9 : [flatMapped9];
                        }),
                      }
                    : scheduleSection,
              }),
          page,
        }),
        makeNext: (nextOffset) =>
          tokens.sealCursor({ userId, fingerprint: fingerprintValue, offset: nextOffset, now }),
        recordLabel: () => undefined,
      });
    });

    const getLineupOutlook = Effect.fn("FantasyQueries.getLineupOutlook")(function* (
      userId: UserId,
      input: GetLineupOutlookInput,
    ) {
      const context = yield* loadContext(userId, input.team);
      const now = yield* DateTime.now;
      const today = fantasyDayLabel(now, context.provider.capabilities.fantasyDay);
      if (input.window !== undefined && input.days !== undefined) {
        return yield* QuerySelectionInvalid.make({ detail: "Pass `window` or `days`, not both." });
      }
      const requested =
        input.window === undefined
          ? undefined
          : scheduleWindowDates(input.window.start, input.window.end);
      if (input.window !== undefined && requested === undefined) {
        return yield* QuerySelectionInvalid.make({
          detail: "`window` needs real dates in order, with `start` on or before `end`.",
        });
      }
      if (requested !== undefined && requested.length > maximumSeasonDates) {
        return {
          status: "narrowing_required" as const,
          resource: "lineup_outlook",
          groups: ["periods", "players"],
          detail: "Ask for a window of at most 366 days. No day has been removed from this result.",
          budget: queryBudget,
        };
      }
      const coverageEntries: QueryCoverage[] = [];
      const failures: QueryFailure[] = [];
      const leagueOutcome = yield* readLeague(context);
      const league = leagueOutcome._tag === "ok" ? leagueOutcome.value : undefined;
      coverageEntries.push(
        leagueOutcome._tag === "ok"
          ? coverage("league", "league_settings", now)
          : unsupportedCoverage(
              "league",
              "league_settings",
              now,
              leagueOutcome._tag === "failed"
                ? leagueOutcome.failure.message
                : leagueOutcome.detail,
            ),
      );
      if (leagueOutcome._tag === "failed") {
        failures.push(leagueOutcome.failure);
      }
      const week = currentPeriod(league?.periodWindow);
      const matchupOutcome =
        week === undefined || input.window !== undefined || input.days !== undefined
          ? undefined
          : yield* readOutcome(
              context,
              "matchups",
              context.provider.readMatchups({
                ...providerIdentity(context),
                providerLeagueKey: context.owned.team.providerLeagueKey,
                period: week,
              }),
            );
      if (matchupOutcome?._tag === "failed") {
        failures.push(matchupOutcome.failure);
      }
      const matchupWindow =
        matchupOutcome?._tag === "ok"
          ? publishedWeekWindow(undefined, matchupOutcome.value)
          : undefined;
      const periodDates =
        matchupWindow === undefined
          ? undefined
          : scheduleWindowDates(matchupWindow.start, matchupWindow.end);
      const dates =
        requested ??
        (input.days === undefined ? periodDates : undefined) ??
        scheduleWindowDates(
          today,
          DateTime.formatIsoDate(
            DateTime.add(DateTime.makeUnsafe(`${today}T00:00:00.000Z`), {
              days: (input.days ?? 7) - 1,
            }),
          ),
        );
      if (dates === undefined) {
        throw new Error("The fantasy day could not be made into a calendar window.");
      }
      const window = {
        start: dates[0] ?? today,
        end: dates.at(-1) ?? today,
        source:
          input.window !== undefined || input.days !== undefined
            ? ("requested" as const)
            : periodDates === undefined
              ? ("today" as const)
              : ("period" as const),
      };
      const weekly = league?.rosterCoverage === "week";
      const basis = weekly ? ("week" as const) : ("date" as const);
      const unsupported = (detail: string): LineupOutlookData => {
        coverageEntries.push(unsupportedCoverage("outlook", "lineup_fit", now, detail));
        return {
          status: "unsupported" as const,
          team: input.team,
          basis,
          window,
          generatedAt: now,
          periods: [],
          players: [],
          windowTotals: {
            openSlotPeriods: 0,
            periodsWithOpenSlot: 0,
            rosterGames: 0,
            unknownPlayers: 0,
          },
          moves: { applied: [], unapplied: [] },
          coverage: coverageEntries,
          failures,
          budget: queryBudget,
        } satisfies LineupOutlookData;
      };
      if (league === undefined) {
        return unsupported("League settings are not available, so starting places are unknown.");
      }
      if (weekly && (input.days !== undefined || input.window !== undefined)) {
        return unsupported(
          "This league locks its lineup once per scoring week. Omit `window` and `days` to read that week.",
        );
      }
      if (weekly && week === undefined) {
        return unsupported("The current scoring week is not published.");
      }
      if (weekly && periodDates === undefined) {
        return unsupported(
          "The scoring week's start and end dates are not published, so its window cannot be verified.",
        );
      }
      const rosterOutcome = yield* readOutcome(
        context,
        "roster",
        context.provider.readRoster({
          ...providerIdentity(context),
          providerTeamKey: context.owned.team.providerTeamKey,
          period: weekly ? providerRosterPeriod(week) : undefined,
        }),
      );
      if (rosterOutcome._tag !== "ok") {
        const detail =
          rosterOutcome._tag === "failed" ? rosterOutcome.failure.message : rosterOutcome.detail;
        if (rosterOutcome._tag === "failed") {
          failures.push(rosterOutcome.failure);
        }
        return unsupported(`The roster could not be read: ${detail}`);
      }
      coverageEntries.push(coverage("roster", "roster", now, week));
      const periods = weekly
        ? [{ week: week?.week, start: window.start, end: window.end }]
        : EffectArray.map(dates, (date) => ({ date, start: date, end: date }));
      const professional =
        gameSources.sourceFor(context.owned.team.league) === undefined || weekly
          ? undefined
          : yield* readProfessionalScheduleGames({
              calendar,
              league: context.owned.team.league,
              from: window.start,
              to: window.end,
            });
      const providerBound = context.provider.capabilities.scheduleRead.maximumDates;
      const providerOutcome =
        weekly || professional?.status === "available" || dates.length > providerBound
          ? undefined
          : yield* readOutcome(
              context,
              "schedule",
              readProviderOpponent({
                store: scheduleObservations,
                provider: context.provider,
                material: providerIdentity(context),
                teamId: context.owned.team.id,
                sport: context.owned.team.sport,
                providerTeamKey: context.owned.team.providerTeamKey,
                period: { type: "date", start: window.start, end: window.end },
              }),
            );
      if (professional?.status === "available") {
        coverageEntries.push(
          coverage(
            "schedule",
            "professional_games",
            professional.observedAt,
            undefined,
            "Games and opponents from the league's professional schedule.",
          ),
        );
      }
      if (providerOutcome?._tag === "ok") {
        coverageEntries.push(
          coverage("schedule", "roster_schedule", providerOutcome.value.observedAt),
        );
      }
      if (providerOutcome?._tag === "failed") {
        failures.push(providerOutcome.failure);
      }
      if (!weekly && professional?.status !== "available" && providerOutcome?._tag !== "ok") {
        return unsupported(
          dates.length > providerBound
            ? `One schedule read covers at most ${String(providerBound)} dates. Ask for a narrower window.`
            : (professional?.detail ??
                (providerOutcome?._tag === "failed"
                  ? providerOutcome.failure.message
                  : "The schedule could not be read.")),
        );
      }
      const openMoves = yield* readOpenOutlookPlan({
        repository: outlookPlans,
        userId,
        team: input.team,
      }).pipe(Effect.mapError((cause) => QueryPersistenceFailed.make({ cause })));
      coverageEntries.push(coverage("moves", "transaction_plan", now));
      const abbreviations = [
        ...new Set([
          ...EffectArray.flatMap(rosterOutcome.value.players, (player) =>
            player.proTeamAbbreviation === undefined ? [] : [player.proTeamAbbreviation],
          ),
          ...EffectArray.flatMap(openMoves, (move) =>
            EffectArray.flatMap(move.adds, (player) =>
              player.proTeam === undefined ? [] : [player.proTeam],
            ),
          ),
        ]),
      ];
      const identities =
        professional?.status === "available" && abbreviations.length > 0
          ? yield* scheduleObservations.readProviderTeamIdentities({
              sport: context.owned.team.sport,
              identifiers: abbreviations,
            })
          : [];
      const projected = buildOutlook({
        league,
        roster: rosterOutcome.value,
        periods,
        moves: openMoves,
        teamKeysByAbbreviation: uniqueProviderTeamKeys(identities),
        ...(professional?.status === "available" ? { professionalGames: professional.games } : {}),
        ...(providerOutcome?._tag === "ok"
          ? { providerSchedule: providerOutcome.value.schedule }
          : {}),
      });
      const keys = [
        ...new Set([
          ...EffectArray.map(rosterOutcome.value.players, (player) => player.providerPlayerKey),
          ...EffectArray.flatMap(openMoves, (move) => [
            ...EffectArray.map(move.adds, (player) => player.key),
            ...EffectArray.map(move.fallbacks, (player) => player.key),
            ...EffectArray.map(move.drops, (player) => player.key),
          ]),
        ]),
      ];
      const sealed = yield* tokens.sealPlayerRefs({
        userId,
        leagueKey: context.owned.team.providerLeagueKey,
        playerKeys: keys,
      });
      const references = new Map<string, PlayerRef>(
        EffectArray.map(keys, (key, index) => {
          const ref = sealed[index];
          if (ref === undefined) {
            throw new Error("An outlook player has no owner-scoped reference.");
          }
          return [key, ref] as const;
        }),
      );
      const result = outlookData({
        team: input.team,
        basis,
        window,
        generatedAt: now,
        projected,
        moves: openMoves,
        playerRefs: references,
        coverage: coverageEntries,
        failures,
        budget: queryBudget,
      });
      const bytes = outlookResultBytes(result);
      return bytes <= queryBudget.hardLimitBytes
        ? result
        : {
            status: "narrowing_required" as const,
            resource: "lineup_outlook",
            groups: ["periods", "players", "moves"],
            detail:
              "This complete outlook exceeds the result budget. Ask for a narrower `window` or fewer `days`; no day is omitted.",
            budget: queryBudget,
          };
    });

    const evaluateGamesLedger = Effect.fn("FantasyQueries.evaluateGamesLedger")(function* (
      userId: UserId,
      input: EvaluateGamesLedgerInput,
    ) {
      const now = yield* DateTime.now;
      const context = yield* loadContext(userId, input.team);
      const leagueOutcome = yield* readOutcome(
        context,
        "league",
        context.provider.readLeague({
          ...providerIdentity(context),
          providerLeagueKey: context.owned.team.providerLeagueKey,
          sport: context.owned.team.sport,
        }),
      );
      const league = leagueOutcome._tag === "ok" ? leagueOutcome.value : undefined;
      if (league === undefined) {
        return {
          status: "unavailable" as const,
          detail: "League settings are not available, so starting places are unknown.",
        };
      }
      const today = fantasyDayLabel(now, context.provider.capabilities.fantasyDay);
      const weekly = league.rosterCoverage === "week";
      const start = input.start ?? today;
      const dayCount = Math.max(1, Math.min(14, input.days ?? 7));
      const dates = scheduleWindowDates(
        start,
        DateTime.formatIsoDate(
          DateTime.add(DateTime.makeUnsafe(`${start}T00:00:00.000Z`), { days: dayCount - 1 }),
        ),
      );
      if (dates === undefined || dates.length === 0) {
        return {
          status: "unavailable" as const,
          detail: "The evaluation window could not be formed from the requested dates.",
        };
      }
      const window = { start: dates[0] ?? start, end: dates.at(-1) ?? start };
      const week = currentPeriod(league.periodWindow);
      const rosterOutcome = yield* readOutcome(
        context,
        "roster",
        context.provider.readRoster({
          ...providerIdentity(context),
          providerTeamKey: context.owned.team.providerTeamKey,
          period: weekly ? providerRosterPeriod(week) : undefined,
        }),
      );
      if (rosterOutcome._tag !== "ok") {
        return {
          status: "unavailable" as const,
          detail: "The roster could not be read for games-ledger projection.",
        };
      }
      const periods = weekly
        ? [{ week: week?.week, start: window.start, end: window.end }]
        : EffectArray.map(dates, (date) => ({ date, start: date, end: date }));
      const professional =
        gameSources.sourceFor(context.owned.team.league) === undefined || weekly
          ? undefined
          : yield* readProfessionalScheduleGames({
              calendar,
              league: context.owned.team.league,
              from: window.start,
              to: window.end,
            });
      const providerBound = context.provider.capabilities.scheduleRead.maximumDates;
      const providerOutcome =
        weekly || professional?.status === "available" || dates.length > providerBound
          ? undefined
          : yield* readOutcome(
              context,
              "schedule",
              readProviderOpponent({
                store: scheduleObservations,
                provider: context.provider,
                material: providerIdentity(context),
                teamId: context.owned.team.id,
                sport: context.owned.team.sport,
                providerTeamKey: context.owned.team.providerTeamKey,
                period: { type: "date", start: window.start, end: window.end },
              }),
            );
      if (!weekly && professional?.status !== "available" && providerOutcome?._tag !== "ok") {
        return {
          status: "unavailable" as const,
          detail: professional?.detail ?? "The schedule could not be read for this window.",
        };
      }
      const openMoves = yield* readOpenOutlookPlan({
        repository: outlookPlans,
        userId,
        team: input.team,
      }).pipe(Effect.mapError((cause) => QueryPersistenceFailed.make({ cause })));

      const addedPlayerKeys = [
        ...new Set(
          EffectArray.flatMap(input.moves, (move) =>
            EffectArray.map(move.adds, (player) => player.key),
          ),
        ),
      ];
      const addedDetailsOutcome =
        addedPlayerKeys.length > 0
          ? yield* readOutcome(
              context,
              "players",
              context.provider.readPlayerDetails({
                ...providerIdentity(context),
                providerLeagueKey: context.owned.team.providerLeagueKey,
                providerPlayerKeys: addedPlayerKeys,
                sport: context.owned.team.sport,
                period: { kind: "season" },
                currentPeriod: league.periodWindow?.current,
                seasonStart: league.startDate,
                seasonEnd: league.endDate,
              }),
            )
          : undefined;
      const detailByKey = new Map(
        addedDetailsOutcome?._tag === "ok"
          ? EffectArray.map(
              addedDetailsOutcome.value,
              (detail) => [detail.providerPlayerKey, detail] as const,
            )
          : [],
      );

      const hypotheticalMoves: ReadonlyArray<OutlookMoveSource> = EffectArray.map(
        input.moves,
        (move, index) => ({
          id: `hypothetical-${String(index)}`,
          kind: move.kind,
          ...(move.effectiveDate === undefined ? {} : { effectiveDate: move.effectiveDate }),
          runDay: move.runDay,
          adds: EffectArray.map(move.adds, (player) => {
            const detail = detailByKey.get(player.key);
            const proTeam = detail?.proTeam ?? player.proTeam;
            const position = detail?.primaryPosition ?? player.position;
            const positions = detail?.eligiblePositions;
            return {
              key: player.key,
              name: detail?.name ?? player.name,
              ...(proTeam === undefined ? {} : { proTeam }),
              ...(position === undefined ? {} : { position }),
              ...(positions === undefined ? {} : { positions }),
            };
          }),
          fallbacks: [],
          drops: move.drops,
          ...(move.slotMove === undefined ? {} : { slotMove: move.slotMove }),
          ...(move.placement === undefined ? {} : { placement: move.placement }),
          validation: { status: "current" as const },
          decision: "saved" as const,
        }),
      );

      const abbreviations = [
        ...new Set([
          ...EffectArray.flatMap(rosterOutcome.value.players, (player) =>
            player.proTeamAbbreviation === undefined ? [] : [player.proTeamAbbreviation],
          ),
          ...EffectArray.flatMap([...openMoves, ...hypotheticalMoves], (move) =>
            EffectArray.flatMap(move.adds, (player) =>
              player.proTeam === undefined ? [] : [player.proTeam],
            ),
          ),
        ]),
      ];
      const identities =
        professional?.status === "available" && abbreviations.length > 0
          ? yield* scheduleObservations.readProviderTeamIdentities({
              sport: context.owned.team.sport,
              identifiers: abbreviations,
            })
          : [];
      const teamKeysByAbbreviation = uniqueProviderTeamKeys(identities);
      const shared = {
        league,
        roster: rosterOutcome.value,
        periods,
        teamKeysByAbbreviation,
        ...(professional?.status === "available" ? { professionalGames: professional.games } : {}),
        ...(providerOutcome?._tag === "ok"
          ? { providerSchedule: providerOutcome.value.schedule }
          : {}),
      };
      const before = buildOutlook({ ...shared, moves: openMoves });
      const after = buildOutlook({ ...shared, moves: [...openMoves, ...hypotheticalMoves] });

      return buildGamesLedger({
        window,
        before,
        after,
        addedKeys: new Set(addedPlayerKeys),
        droppedKeys: new Set(
          EffectArray.flatMap(input.moves, (move) =>
            EffectArray.map(move.drops, (player) => player.key),
          ),
        ),
      });
    });

    return FantasyQueries.of({
      getLineupOutlook,
      evaluateGamesLedger,
      listTeams,
      getCalendar,
      getLeague,
      getRosters,
      searchPlayers,
      getPlayers,
      getMatchups,
      getTransactions,
      getTeamSummary,
    });
  }),
).pipe(Layer.provide(Digest.layerWebCrypto));
