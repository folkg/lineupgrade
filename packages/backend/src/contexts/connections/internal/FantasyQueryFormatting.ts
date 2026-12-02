import { Array as EffectArray, DateTime, Effect } from "effect";

import type {
  ProviderDraftPick,
  ProviderLeagueSettings,
  ProviderLeagueTeam,
  ProviderRoster,
  ProviderMatchup,
  ProviderStandings,
  ProviderStatValue,
} from "#contexts/connections/Provider.ts";
import type {
  AcquisitionLimits,
  CalendarData,
  DraftPick,
  LeagueData,
  LeagueGroup,
  LeagueRosterData,
  RosterData,
  CategoryRole,
  CategoryValue,
  SearchPlayersData,
  StandingRow,
  StandingDetail,
  SummaryMatchupCategory,
} from "#contexts/connections/QueryResults.ts";
import {
  type QueryPeriod,
  type QueryTeam,
  type StatRef,
  type TeamOwnerNote,
} from "#contexts/connections/QueryValues.ts";

import { fantasyQueryPlayers } from "./FantasyQueryPlayers.ts";
import type { AcquisitionLimitValues, FailureOutcome, ReadOutcome } from "./FantasyQueryPlayers.ts";
import { playerListBudget, queryBudget } from "./QueryBudget.ts";
import type { TeamContext } from "./QueryContext.ts";
import type { OwnedTeam } from "./QueryRepository.ts";
import { QueryTokens } from "./QueryTokens.ts";

const {
  coverage,
  unsupportedCoverage,
  degradedCoverage,
  leagueCoverage,
  leagueFailure,
  emptyPage,
  leagueWeek,
  acquisitionUsageOf,
  configuredCategories,
} = fantasyQueryPlayers;

function statRefFor(
  context: TeamContext,
  tokens: QueryTokens["Service"],
  cache: Map<number, StatRef>,
  statId: number,
): Effect.Effect<StatRef> {
  return Effect.gen(function* () {
    const existing = cache.get(statId);
    if (existing !== undefined) {
      return existing;
    }
    const ref = yield* tokens.statRef({
      leagueKey: context.owned.team.providerLeagueKey,
      statId,
    });
    cache.set(statId, ref);
    return ref;
  });
}

const seasonTotalMissing = "Your league published no season total for this category.";
const rotisseriePointsMissing = "Your league published no rotisserie points for this category.";
const matchupValueMissing = "Your league published no value for this category in the scoring week.";

type LabelledStat = {
  readonly statId: number;
  readonly name: string;
  readonly scoring: CategoryRole;
  readonly value: number | null;
};

type CategoryLabels = ReadonlyMap<
  number,
  { readonly name: string; readonly scoring: CategoryRole }
>;

function categoryLabels(league: ProviderLeagueSettings | undefined): CategoryLabels {
  return new Map(
    EffectArray.map(
      league === undefined ? [] : configuredCategories(league),
      (category): [number, { readonly name: string; readonly scoring: CategoryRole }] => [
        category.statId,
        { name: category.name, scoring: category.scoring },
      ],
    ),
  );
}

function categoryValueRows(
  context: TeamContext,
  tokens: QueryTokens["Service"],
  cache: Map<number, StatRef>,
  stats: ReadonlyArray<LabelledStat>,
  missingDetail: string,
): Effect.Effect<ReadonlyArray<CategoryValue>> {
  return Effect.forEach(
    stats,
    (entry) =>
      statRefFor(context, tokens, cache, entry.statId).pipe(
        Effect.map((stat): CategoryValue => ({
          stat,
          name: entry.name,
          ...(entry.scoring === "informational" ? { scoring: "informational" as const } : {}),
          ...(entry.value === null
            ? { value: null, detail: missingDetail }
            : { value: entry.value }),
        })),
      ),
    { concurrency: 1 },
  );
}

function summaryMatchupCategories(
  context: TeamContext,
  tokens: QueryTokens["Service"],
  cache: Map<number, StatRef>,
  own: ReadonlyArray<ProviderStatValue>,
  opponent: ReadonlyArray<ProviderStatValue>,
  labels: CategoryLabels,
  missingDetail: string,
): Effect.Effect<ReadonlyArray<SummaryMatchupCategory>> {
  const omitted = new Set<number>();
  const ownByStat = new Map(
    EffectArray.map(
      labelledCategories(own, labels, omitted),
      (entry) => [entry.statId, entry] as const,
    ),
  );
  const opponentByStat = new Map(
    EffectArray.map(
      labelledCategories(opponent, labels, omitted),
      (entry) => [entry.statId, entry] as const,
    ),
  );
  const statIds = [...new Set([...ownByStat.keys(), ...opponentByStat.keys()])];
  return Effect.forEach(
    statIds,
    (statId) =>
      Effect.gen(function* () {
        const entry = ownByStat.get(statId) ?? opponentByStat.get(statId);
        if (entry === undefined) {
          throw new Error("A paired matchup category must have at least one labelled side.");
        }
        const ownValue = ownByStat.get(statId)?.value ?? null;
        const opponentValue = opponentByStat.get(statId)?.value ?? null;
        return {
          stat: yield* statRefFor(context, tokens, cache, statId),
          name: entry.name,
          ...(entry.scoring === "informational" ? { scoring: "informational" as const } : {}),
          own: ownValue,
          opponent: opponentValue,
          ...(ownValue === null || opponentValue === null ? { detail: missingDetail } : {}),
        };
      }),
    { concurrency: 1 },
  );
}

function categoryAvailability(
  rows: ReadonlyArray<StandingRow>,
  select: (row: StandingRow) => ReadonlyArray<CategoryValue>,
  detail: string,
): { readonly status: "available" } | { readonly status: "unsupported"; readonly detail: string } {
  return EffectArray.some(rows, (row) =>
    EffectArray.some(select(row), (entry) => entry.value !== null),
  )
    ? { status: "available" }
    : { status: "unsupported", detail };
}

function omittedCategories(count: number): { readonly count: number; readonly detail: string } {
  return {
    count,
    detail:
      count === 0
        ? "Every category your league published has a league scoring definition."
        : `${String(count)} stat ids in the standings have no league scoring definition and are omitted because they cannot be named.`,
  };
}

function standingsData(
  outcome: ReadOutcome<ProviderStandings>,
  rows: ReadonlyArray<StandingRow>,
  omittedCategoryCount: number,
  format: ProviderLeagueSettings["format"],
  presentation: StandingDetail,
  acquisitionLimits: AcquisitionLimits,
): NonNullable<LeagueData["standings"]> {
  if (outcome._tag !== "ok") {
    return {
      status: "unsupported",
      detail: outcome._tag === "failed" ? outcome.failure.message : outcome.detail,
    };
  }
  const detailNote =
    presentation === "compact"
      ? "Every team row carries rank, points, record, and acquisition usage. `standingsDetail: detailed` adds per-category totals and rotisserie points and pages teams. No per-team games-played count is published."
      : "Per-category totals and points are included, so this form pages teams; request `standings` alone for the most rows per page. No per-team games-played count is published.";
  if (presentation === "compact") {
    return {
      status: "available",
      format,
      presentation,
      detailNote,
      acquisitionLimits,
      teams: [...rows],
    };
  }
  return {
    status: "available",
    format,
    presentation,
    detailNote,
    acquisitionLimits,
    categoryTotals: categoryAvailability(
      rows,
      (row) => row.categories ?? [],
      "Your league published no season category totals for this league format.",
    ),
    categoryPoints: categoryAvailability(
      rows,
      (row) => row.categoryPoints ?? [],
      format === "rotisserie"
        ? rotisseriePointsMissing
        : "Your league publishes rotisserie category points only for rotisserie leagues.",
    ),
    omittedCategories: omittedCategories(omittedCategoryCount),
    teams: [...rows],
  };
}

function standingRows(
  context: TeamContext,
  tokens: QueryTokens["Service"],
  standings: ProviderStandings,
  scoring: CategoryLabels | undefined,
  acquisitionLimits: AcquisitionLimitValues | undefined,
): Effect.Effect<{
  readonly rows: ReadonlyArray<StandingRow>;
  readonly omittedCategoryCount: number;
}> {
  return Effect.gen(function* () {
    const refs = yield* tokens.sealCounterpartyRefs({
      userId: context.userId,
      leagueKey: context.owned.team.providerLeagueKey,
      teamKeys: EffectArray.map(standings.teams, (standing) => standing.providerTeamKey),
    });
    const statRefs = new Map<number, StatRef>();
    const omitted = new Set<number>();
    const rows = yield* Effect.forEach(
      EffectArray.zip(standings.teams, refs),
      ([standing, team]) =>
        Effect.gen(function* () {
          return {
            team,
            name: standing.name,
            current: standing.providerTeamKey === context.owned.team.providerTeamKey,
            rank: standing.rank,
            ...(standing.playoffSeed === null ? {} : { playoffSeed: standing.playoffSeed }),
            ...(standing.record === undefined ? {} : { record: standing.record }),
            gamesBack: standing.gamesBack,
            pointsBack: standing.pointsBack,
            points: standing.points,
            pointsFor: standing.pointsFor,
            pointsAgainst: standing.pointsAgainst,
            ...(standing.streak === undefined ? {} : { streak: standing.streak }),
            acquisitionUsage: acquisitionUsageOf(standing.acquisitionUsage, acquisitionLimits),
            ...(scoring === undefined
              ? {}
              : {
                  categories: yield* categoryValueRows(
                    context,
                    tokens,
                    statRefs,
                    labelledCategories(standing.categoryTotals, scoring, omitted),
                    seasonTotalMissing,
                  ),
                  categoryPoints: yield* categoryValueRows(
                    context,
                    tokens,
                    statRefs,
                    labelledCategories(standing.categoryPoints, scoring, omitted),
                    rotisseriePointsMissing,
                  ),
                }),
          };
        }),
      { concurrency: 1 },
    );
    return { rows, omittedCategoryCount: omitted.size };
  });
}

function labelledCategories(
  stats: ReadonlyArray<ProviderStatValue>,
  categories: CategoryLabels,
  omitted: Set<number>,
): ReadonlyArray<LabelledStat> {
  const labelled: Array<LabelledStat> = [];
  const published = new Set<number>();
  for (const entry of stats) {
    const category = categories.get(entry.statId);
    if (category === undefined) {
      omitted.add(entry.statId);
      continue;
    }
    published.add(entry.statId);
    labelled.push({
      statId: entry.statId,
      name: category.name,
      scoring: category.scoring,
      value: entry.value,
    });
  }
  for (const [statId, category] of categories) {
    if (!published.has(statId)) {
      labelled.push({ statId, name: category.name, scoring: category.scoring, value: null });
    }
  }
  return labelled;
}

function draftPickRows(
  context: TeamContext,
  tokens: QueryTokens["Service"],
  picks: ReadonlyArray<ProviderDraftPick>,
  leagueTeams: ReadonlyArray<ProviderLeagueTeam>,
): Effect.Effect<ReadonlyArray<DraftPick>> {
  return Effect.gen(function* () {
    const leagueKey = context.owned.team.providerLeagueKey;
    const teamKeys = [...new Set(EffectArray.map(picks, (pick) => pick.providerTeamKey))];
    const teamRefs = yield* tokens.sealCounterpartyRefs({
      userId: context.userId,
      leagueKey,
      teamKeys,
    });
    const playerRefs = yield* tokens.sealPlayerRefs({
      userId: context.userId,
      leagueKey,
      playerKeys: EffectArray.map(picks, (pick) => pick.providerPlayerKey),
    });
    const teamRefByKey = new Map(
      EffectArray.map(
        teamKeys,
        (key, index) => [key, EffectArray.getUnsafe(teamRefs, index)] as const,
      ),
    );
    const teamNameByKey = new Map(
      EffectArray.map(leagueTeams, (team) => [team.providerTeamKey, team.name]),
    );
    return EffectArray.map(picks, (pick, index) => {
      const team = teamRefByKey.get(pick.providerTeamKey);
      if (team === undefined) {
        throw new Error("Every draft pick team key must seal a counterparty reference.");
      }
      const teamName = teamNameByKey.get(pick.providerTeamKey);
      return {
        round: pick.round,
        pick: pick.pick,
        team,
        ...(teamName === undefined ? {} : { teamName }),
        ...(pick.name === undefined ? {} : { name: pick.name }),
        player: EffectArray.getUnsafe(playerRefs, index),
      };
    });
  });
}

function draftHistoryData(
  outcome: ReadOutcome<ReadonlyArray<ProviderDraftPick>>,
  picks: ReadonlyArray<DraftPick>,
  draftStatus: string | undefined,
): NonNullable<LeagueData["draftHistory"]> {
  if (outcome._tag !== "ok") {
    return {
      status: "unsupported",
      detail: outcome._tag === "failed" ? outcome.failure.message : outcome.detail,
    };
  }
  return {
    status: "available",
    ...(draftStatus === undefined ? {} : { draftStatus }),
    detailNote:
      "These are the picks your league publishes for this league's draft. Each pick carries your league's inline player name where it publishes one, beside the private player reference. This is draft history, not current or future pick ownership: a traded pick appears on the trade transaction that moved it, and a team's tradeable rounds are checked when a trade proposes one.",
    picks: [...picks],
  };
}

function queryTeam(owned: OwnedTeam): QueryTeam {
  const team = owned.team;
  return {
    id: team.id,
    name: team.name,
    provider: team.provider,
    league: team.league,
    sport: team.sport,
    season: team.season,
  };
}

function playerKeysOf(
  rows: ReadonlyArray<{ readonly providerPlayerKey: string }>,
): ReadonlyArray<string> {
  return [...new Set(EffectArray.map(rows, (row) => row.providerPlayerKey))];
}

function calendarWithoutWeekWindow(
  team: QueryTeam,
  fetchedAt: DateTime.Utc,
  outcome: ReadOutcome<ProviderLeagueSettings>,
): CalendarData {
  const failed = outcome._tag === "failed";
  return {
    status: failed ? "failed" : "ok",
    team,
    periods: [],
    ...(outcome._tag === "ok"
      ? {
          week: leagueWeek(outcome.value),
          dates: {
            ...(outcome.value.startDate === undefined ? {} : { start: outcome.value.startDate }),
            ...(outcome.value.endDate === undefined ? {} : { end: outcome.value.endDate }),
          },
        }
      : {}),
    coverage: [
      leagueCoverage(outcome, fetchedAt),
      ...(outcome._tag === "ok"
        ? [
            {
              resource: "calendar",
              status: "unsupported" as const,
              source: "league_settings",
              fetchedAt,
              detail:
                "Your league reported no scoring-week window for this league, so week-scoped periods are unsupported.",
            },
          ]
        : []),
    ],
    failures: leagueFailure(outcome),
    page: emptyPage(),
    budget: queryBudget,
  };
}

function leagueWithoutData(
  team: QueryTeam,
  groups: ReadonlyArray<LeagueGroup>,
  fetchedAt: DateTime.Utc,
  outcome: ReadOutcome<ProviderLeagueSettings>,
): LeagueData {
  return {
    status: outcome._tag === "unsupported" ? "unsupported" : "failed",
    team,
    scoring: [],
    ...(groups.includes("standings")
      ? {
          standings: {
            status: "unsupported" as const,
            detail:
              outcome._tag === "failed"
                ? outcome.failure.message
                : "Your league did not publish league settings, so standings could not be read.",
          },
        }
      : {}),
    ...(groups.includes("draft_history")
      ? {
          draftHistory: {
            status: "unsupported" as const,
            detail:
              outcome._tag === "failed"
                ? outcome.failure.message
                : "Your league did not publish league settings, so draft history could not be read.",
          },
        }
      : {}),
    coverage: [
      leagueCoverage(outcome, fetchedAt),
      ...(groups.includes("standings")
        ? [unsupportedCoverage("standings", "standings", fetchedAt)]
        : []),
      ...(groups.includes("draft_history")
        ? [unsupportedCoverage("draft_history", "draft_results", fetchedAt)]
        : []),
    ],
    failures: leagueFailure(outcome),
    page: emptyPage(),
    budget: queryBudget,
  };
}

function leagueRostersWithoutData(
  team: QueryTeam,
  fetchedAt: DateTime.Utc,
  outcome: FailureOutcome,
): LeagueRosterData {
  return {
    status: outcome._tag === "unsupported" ? "unsupported" : "failed",
    scope: "league",
    team,
    teams: [],
    coverage: [
      outcome._tag === "unsupported"
        ? unsupportedCoverage("roster", "league_rosters", fetchedAt, outcome.detail)
        : degradedCoverage("roster", "league_rosters", fetchedAt, outcome.failure.message),
    ],
    failures: outcome._tag === "failed" ? [outcome.failure] : [],
    page: emptyPage(),
    budget: playerListBudget,
  };
}

function rosterWithoutData(
  team: QueryTeam,
  period: QueryPeriod | undefined,
  fetchedAt: DateTime.Utc,
  outcome: ReadOutcome<ProviderRoster>,
  league: ReadOutcome<ProviderLeagueSettings>,
  ownerNote: TeamOwnerNote | undefined,
): RosterData {
  return {
    status: outcome._tag === "unsupported" ? "unsupported" : "failed",
    scope: "team",
    team,
    ...(period === undefined ? {} : { period }),
    players: [],
    ...(ownerNote === undefined ? {} : { ownerNote }),
    coverage: [
      leagueCoverage(league, fetchedAt),
      outcome._tag === "ok"
        ? coverage("roster", "roster", fetchedAt)
        : unsupportedCoverage("roster", "roster", fetchedAt),
    ],
    failures: [...leagueFailure(league), ...(outcome._tag === "failed" ? [outcome.failure] : [])],
    page: emptyPage(),
    budget: queryBudget,
  };
}

function searchWithoutData(
  team: QueryTeam,
  fetchedAt: DateTime.Utc,
  outcome: ReadOutcome<unknown>,
): SearchPlayersData {
  return {
    status: outcome._tag === "unsupported" ? "unsupported" : "failed",
    team,
    players: [],
    coverage: [
      outcome._tag === "ok"
        ? coverage("players", "player_search", fetchedAt)
        : unsupportedCoverage("players", "player_search", fetchedAt),
    ],
    failures: outcome._tag === "failed" ? [outcome.failure] : [],
    page: emptyPage(),
    budget: queryBudget,
  };
}

function publishedWeekWindow(
  own: ProviderMatchup | undefined,
  matchups: ReadonlyArray<ProviderMatchup> | undefined,
): { readonly start: string; readonly end: string } | undefined {
  for (const matchup of own === undefined ? (matchups ?? []) : [own, ...(matchups ?? [])]) {
    if (matchup.weekStart !== undefined && matchup.weekEnd !== undefined) {
      return { start: matchup.weekStart, end: matchup.weekEnd };
    }
  }
  return undefined;
}

export const fantasyQueryFormatting = {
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
};
