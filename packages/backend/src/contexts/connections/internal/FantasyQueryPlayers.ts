import { Array as EffectArray, DateTime, Effect } from "effect";
import { Option as EffectOption } from "effect";

import type { FantasySport } from "#contexts/connections/FantasyTeam.ts";
import type { ProfessionalGame } from "#contexts/connections/ProfessionalGame.ts";
import type {
  ProviderAcquisitionUsage,
  ProviderLeagueSettings,
  ProviderLeagueTeam,
  ProviderPeriodWindow,
  ProviderPlayerDetail,
  ProviderPlayerWeekFact,
  PlayerWeekOpponent,
  ProviderRosterCoverage,
  ProviderRosterPlayer,
  ProviderStartingLineup,
  ProviderStatBasis,
  ProviderStatPeriod,
} from "#contexts/connections/Provider.ts";
import type { ProviderLimitationSubject } from "#contexts/connections/Provider.ts";
import type {
  AcquisitionLimits,
  AcquisitionUsage,
  LeagueData,
  PlayersData,
  PlayerDraft,
  RosterPlayer as RosterPlayerView,
  RosterDetail,
  PlayerWeek,
  CategoryRole,
  SearchPlayersInput,
  SummaryScheduleWindow,
  TeamSummaryData,
} from "#contexts/connections/QueryResults.ts";
import {
  type QueryCoverage,
  type QueryFailure,
  type QueryPage,
  type QueryPeriod,
  type CounterpartyRef,
  type PlayerRef,
  type StartingStatus,
  type StatWindow,
  type StatRef,
  type WaiverBid,
} from "#contexts/connections/QueryValues.ts";
import { rosterPlayerInjured } from "#contexts/connections/RosterSlots.ts";
import type { RosterPlayerPlace } from "#contexts/connections/RosterSlots.ts";

import type { RosterPlacementPlayer } from "./LineupPlanning.ts";
import type { TeamContext } from "./QueryContext.ts";
import { QueryTokens } from "./QueryTokens.ts";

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

export type ReadOutcome<A> =
  | { readonly _tag: "ok"; readonly value: A }
  | { readonly _tag: "unsupported"; readonly detail: string }
  | { readonly _tag: "failed"; readonly failure: QueryFailure };

export type FailureOutcome = Extract<
  ReadOutcome<never>,
  { readonly _tag: "unsupported" | "failed" }
>;

export type PoolGames =
  | {
      readonly status: "available";
      readonly basis: "date";
      readonly window: SummaryScheduleWindow;
      readonly games: ReadonlyArray<ProfessionalGame>;
      readonly observedAt: DateTime.Utc;
      readonly unresolvedTeamCount: number;
    }
  | {
      readonly status: "available";
      readonly basis: "week";
      readonly weeks: { readonly first: number; readonly last: number };
      readonly opponents: ReadonlyMap<string, ReadonlyMap<number, PlayerWeekOpponent>>;
      readonly observedAt: DateTime.Utc;
    }
  | { readonly status: "unavailable"; readonly detail: string };

function coverage(
  resource: string,
  source: string,
  fetchedAt: DateTime.Utc,
  period?: QueryPeriod,
  detail?: string,
): QueryCoverage {
  return {
    resource,
    status: "available",
    source,
    fetchedAt,
    ...(period === undefined ? {} : { period }),
    ...(detail === undefined ? {} : { detail }),
  };
}

function unsupportedCoverage(
  resource: string,
  source: string,
  fetchedAt: DateTime.Utc,
  detail?: string,
): QueryCoverage {
  return {
    resource,
    status: "unsupported",
    source,
    fetchedAt,
    ...(detail === undefined ? {} : { detail }),
  };
}

function degradedCoverage(
  resource: string,
  source: string,
  fetchedAt: DateTime.Utc,
  detail: string,
): QueryCoverage {
  return { resource, status: "degraded", source, fetchedAt, detail };
}

function leagueCoverage(
  outcome: ReadOutcome<ProviderLeagueSettings>,
  fetchedAt: DateTime.Utc,
): QueryCoverage {
  switch (outcome._tag) {
    case "ok":
      return coverage("league", "league_settings", fetchedAt);
    case "unsupported":
      return unsupportedCoverage("league", "league_settings", fetchedAt);
    case "failed":
      return degradedCoverage("league", "league_settings", fetchedAt, outcome.failure.message);
  }
}

function leagueFailure(outcome: ReadOutcome<ProviderLeagueSettings>): QueryFailure[] {
  return outcome._tag === "failed" ? [outcome.failure] : [];
}

function emptyPage(): QueryPage {
  return { returned: 0, complete: true, remaining: 0 };
}

function leagueWeek(league: ProviderLeagueSettings): NonNullable<LeagueData["week"]> {
  return league.periodWindow === undefined
    ? { status: "unsupported", reason: "not_published" }
    : {
        status: "available",
        current: league.periodWindow.current,
        start: league.periodWindow.start,
        end: league.periodWindow.end,
      };
}

function withinPeriodWindow(
  window: ProviderPeriodWindow | undefined,
  period: QueryPeriod,
): boolean | undefined {
  return window === undefined
    ? undefined
    : period.week >= window.start && period.week <= window.end;
}

function currentPeriod(window: ProviderPeriodWindow | undefined): QueryPeriod | undefined {
  return window !== undefined && window.current >= window.start && window.current <= window.end
    ? { week: window.current }
    : undefined;
}

function providerRosterPeriod(period: QueryPeriod | undefined): ProviderRosterCoverage | undefined {
  return period === undefined ? undefined : { type: "week", week: period.week };
}

function normalizeStatPeriod(period: StatWindow | undefined): ProviderStatPeriod {
  switch (period?.kind) {
    case undefined:
    case "week":
      return period === undefined ? { kind: "season" } : { kind: "week", week: period.week };
    case "season":
    case "last_days":
    case "last_weeks":
    case "range":
      return period;
  }
}

function periodSupportOf(context: TeamContext, sport: FantasySport): PlayersData["periodSupport"] {
  const support = context.provider.capabilities.statPeriods[sport];
  return {
    sport,
    kinds: support.kinds,
    maximumWindowDays: support.maximumWindowDays,
    detail: support.detail,
  };
}

function statBasisDetail(basis: ProviderStatBasis): string {
  switch (basis.type) {
    case "week":
      return `Actual statistics use the week basis for week ${String(basis.week)}.`;
    case "season":
      return "Actual statistics use the season basis.";
    case "date_range":
      return `Actual statistics use the date_range basis: ${String(basis.days)} daily reads summed from ${basis.start} to ${basis.end}.`;
  }
}

function periodKindRefusal(period: ProviderStatPeriod): string {
  return `Your league cannot serve the requested \`period\` for kind \`${period.kind}\`.`;
}

function leagueOverview(league: ProviderLeagueSettings): NonNullable<LeagueData["overview"]> {
  return { ...leagueFacts(league), transactionRules: leagueTransactionRules(league) };
}

function waiverBidOf(
  outcome: ReadOutcome<ReadonlyArray<ProviderLeagueTeam>> | undefined,
  providerTeamKey: string,
): WaiverBid | undefined {
  if (outcome?._tag !== "ok") {
    return undefined;
  }
  const balance = EffectOption.getOrUndefined(
    EffectArray.findFirst(outcome.value, (team) => team.providerTeamKey === providerTeamKey),
  )?.remainingBudget;
  return balance === undefined ? { kind: "bidless" } : { kind: "published", balance };
}

function leagueFacts(
  league: ProviderLeagueSettings,
): Omit<NonNullable<LeagueData["overview"]>, "transactionRules"> {
  return {
    name: league.name,
    teamCount: league.teamCount,
    scoringType: league.scoringType,
    ...(league.scoringLabel === undefined ? {} : { scoringLabel: league.scoringLabel }),
    ...(league.startDate === undefined ? {} : { startDate: league.startDate }),
    ...(league.endDate === undefined ? {} : { endDate: league.endDate }),
  };
}

function seasonProgressOf(
  league: ProviderLeagueSettings | undefined,
): TeamSummaryData["seasonProgress"] {
  if (league === undefined) {
    return undefined;
  }
  const window = league.periodWindow;
  const progress = {
    ...(window === undefined
      ? {}
      : {
          currentPeriod: window.current,
          firstPeriod: window.start,
          lastPeriod: window.end,
          periodCount: window.end - window.start + 1,
        }),
    ...(league.startDate === undefined ? {} : { startDate: league.startDate }),
    ...(league.endDate === undefined ? {} : { endDate: league.endDate }),
  };
  return Object.keys(progress).length === 0 ? undefined : progress;
}

function leagueTransactionRules(
  league: ProviderLeagueSettings,
): NonNullable<LeagueData["overview"]>["transactionRules"] {
  return {
    waiver: {
      type: declared(league.waiverType),
      rule: declared(league.waiverRule),
      usesFaab: declared(league.usesFaab),
    },
    timing: {
      weeklyDeadline: declared(league.weeklyDeadline),
      rosterChange:
        league.rosterChange === undefined
          ? {
              status: "not_published",
              detail:
                "The league's published settings do not establish whether a roster move takes effect the same day, the next day, or at the league's weekly lock, so no rule is stated.",
            }
          : {
              status: "published",
              value: league.rosterChange.rule,
              source: [...league.rosterChange.source],
              detail: league.rosterChange.detail,
            },
      waiverDays: declared(league.waiverDays),
    },
    acquisitionLimits: {
      weekly: declared(league.maxWeeklyAcquisitions),
      season: declared(league.maxSeasonAcquisitions),
    },
    trades: {
      endDate: declared(league.tradeEndDate),
      ratification: declared(league.tradeRatification),
      objectionDays: declared(league.tradeObjectionDays),
      draftPicks: declared(league.tradeDraftPicks),
    },
    gamesCaps: {
      gamesPlayed: declared(league.maxGamesPlayed),
      inningsPitched: declared(league.maxInningsPitched),
    },
    detailNote:
      "Every rule is either published with the league's declared value or `not_set`. `not_set` means the league declares no such rule, never zero and never a per-team count; a cap that does not apply to the league's sport, such as innings in football, is also `not_set`. `timing.weeklyDeadline` keeps your league's raw value, including an empty string, and `timing.rosterChange` decodes it into a league rule with its source fields and raw values. Each team's acquisition usage is published with its standings row beside these limits.",
  };
}

function declared<T>(
  value: T | undefined,
): { readonly status: "published"; readonly value: T } | { readonly status: "not_set" } {
  return value === undefined ? { status: "not_set" } : { status: "published", value };
}

export type AcquisitionLimitValues = {
  readonly weekly: number | undefined;
  readonly season: number | undefined;
};

function acquisitionLimitValues(
  league: ProviderLeagueSettings | undefined,
): AcquisitionLimitValues | undefined {
  return league === undefined
    ? undefined
    : { weekly: league.maxWeeklyAcquisitions, season: league.maxSeasonAcquisitions };
}

function acquisitionLimitsOf(league: ProviderLeagueSettings): AcquisitionLimits {
  return {
    weekly: declared(league.maxWeeklyAcquisitions),
    season: declared(league.maxSeasonAcquisitions),
  };
}

function acquisitionUsageOf(
  usage: ProviderAcquisitionUsage,
  limits: AcquisitionLimitValues | undefined,
): AcquisitionUsage {
  const { seasonMoves, weeklyAdds } = usage;
  if (seasonMoves === undefined || weeklyAdds === undefined) {
    return { status: "not_published", detail: missingAcquisitionUsage(seasonMoves, weeklyAdds) };
  }
  return {
    status: "published",
    seasonMovesUsed: seasonMoves,
    weeklyAddsUsed: weeklyAdds.used,
    coverage:
      weeklyAdds.coverage.type === "week"
        ? { week: weeklyAdds.coverage.week }
        : { date: weeklyAdds.coverage.date },
    ...(limits?.season === undefined
      ? {}
      : { seasonMovesRemaining: Math.max(0, limits.season - seasonMoves) }),
    ...(limits?.weekly === undefined
      ? {}
      : { weeklyAddsRemaining: Math.max(0, limits.weekly - weeklyAdds.used) }),
  };
}

function missingAcquisitionUsage(
  seasonMoves: number | undefined,
  weeklyAdds: ProviderAcquisitionUsage["weeklyAdds"],
): string {
  if (seasonMoves === undefined && weeklyAdds === undefined) {
    return "Your league published neither a season move count nor a weekly adds count for this team.";
  }
  return seasonMoves === undefined
    ? "Your league published no season move count for this team."
    : "Your league published no weekly adds count for this team.";
}

function scoringCategories(
  context: TeamContext,
  tokens: QueryTokens["Service"],
  league: ProviderLeagueSettings,
): Effect.Effect<ReadonlyArray<NonNullable<LeagueData["scoring"]>[number]>> {
  return Effect.gen(function* () {
    const modifiers = new Map(
      EffectArray.map(league.statModifiers, (modifier) => [modifier.statId, modifier.points]),
    );
    const result: Array<NonNullable<LeagueData["scoring"]>[number]> = [];
    for (const category of configuredCategories(league)) {
      result.push({
        stat: yield* tokens.statRef({
          leagueKey: context.owned.team.providerLeagueKey,
          statId: category.statId,
        }),
        name: category.name,
        abbreviation: category.abbreviation,
        group: category.group,
        scoring: category.scoring,
        ...(category.detail === undefined ? {} : { detail: category.detail }),
        positionTypes: category.positionTypes,
        points: modifiers.get(category.statId) ?? null,
      });
    }
    return result;
  });
}

type ConfiguredCategory = {
  readonly statId: number;
  readonly name: string;
  readonly abbreviation: string;
  readonly group: string;
  readonly scoring: CategoryRole;
  readonly detail: string | undefined;
  readonly positionTypes: ReadonlyArray<string>;
};

function configuredCategories(league: ProviderLeagueSettings): ReadonlyArray<ConfiguredCategory> {
  return EffectArray.map(league.statCategories, (category): ConfiguredCategory => {
    const informational = category.displayOnly
      ? "Your league marks this stat display-only for this league, so it appears for information and does not score."
      : category.enabled
        ? undefined
        : "Your league marks this stat not enabled for this league, so it appears for information and does not score.";
    return {
      statId: category.statId,
      name: category.name,
      abbreviation: category.abbreviation,
      group: category.group,
      scoring: informational === undefined ? "scoring" : "informational",
      detail: informational,
      positionTypes: category.positionTypes,
    };
  });
}

function rosterRules(league: ProviderLeagueSettings): NonNullable<LeagueData["rosterRules"]> {
  const positions = EffectArray.map(league.rosterPositions, (position) => ({
    position: position.position,
    kind: position.kind === "starting" ? ("starter" as const) : position.kind,
    count: position.count,
  }));
  return {
    positions,
    starterCount: EffectArray.reduce(
      EffectArray.filter(positions, (position) => position.kind === "starter"),
      0,
      (total, position) => total + position.count,
    ),
    benchCount: EffectArray.reduce(
      EffectArray.filter(positions, (position) => position.kind === "bench"),
      0,
      (total, position) => total + position.count,
    ),
    reserveCount: EffectArray.reduce(
      EffectArray.filter(positions, (position) => position.kind === "reserve"),
      0,
      (total, position) => total + position.count,
    ),
  };
}

type PlayerIdentityView = {
  readonly name: string;
  readonly displayPosition: string;
  readonly primaryPosition?: string;
  readonly proTeam?: string;
};

export type DraftProvenanceRead = {
  readonly lookup: (providerPlayerKey: string) => PlayerDraft;
  readonly coverage?: QueryCoverage;
  readonly failures?: ReadonlyArray<QueryFailure>;
};

const notPublishedDraft: PlayerDraft = { status: "not_published" };

export type TransactionIdentity = {
  readonly identity: PlayerIdentityView;
  readonly eligiblePositions: ReadonlyArray<string> | undefined;
};

function playerIdentity(
  source:
    | {
        readonly name?: string | undefined;
        readonly primaryPosition?: string | undefined;
        readonly displayPosition?: string | undefined;
        readonly proTeam?: string | undefined;
        readonly proTeamAbbreviation?: string | undefined;
      }
    | undefined,
): PlayerIdentityView | undefined {
  if (source?.name === undefined || source.displayPosition === undefined) {
    return undefined;
  }
  const proTeam = source.proTeam ?? source.proTeamAbbreviation;
  return {
    name: source.name,
    displayPosition: source.displayPosition,
    ...(source.primaryPosition === undefined ? {} : { primaryPosition: source.primaryPosition }),
    ...(proTeam === undefined ? {} : { proTeam }),
  };
}

function injuryOf(player: ProviderRosterPlayer): {
  reported: boolean;
  code?: string;
  detail?: string;
} {
  return {
    reported: player.injuryCode !== undefined || player.injuryDetail !== undefined,
    ...(player.injuryCode === undefined ? {} : { code: player.injuryCode }),
    ...(player.injuryDetail === undefined ? {} : { detail: player.injuryDetail }),
  };
}

function injuryOfDetail(detail: ProviderPlayerDetail): {
  reported: boolean;
  detail?: string;
} {
  return {
    reported: detail.availabilityDetail !== undefined,
    ...(detail.availabilityDetail === undefined ? {} : { detail: detail.availabilityDetail }),
  };
}

function rosterPlacePlayers(
  players: ReadonlyArray<ProviderRosterPlayer>,
): ReadonlyArray<RosterPlayerPlace> {
  return EffectArray.map(players, (player) => ({
    key: player.providerPlayerKey,
    name: player.name,
    slot: player.slot.status === "verified" ? player.slot.slot : undefined,
    positions: player.eligiblePositions,
    injured: rosterPlayerInjured(player),
  }));
}

function rosterPlacementPlayers(
  players: ReadonlyArray<ProviderRosterPlayer>,
): ReadonlyArray<RosterPlacementPlayer> {
  return EffectArray.map(players, (player) => ({
    key: player.providerPlayerKey,
    name: player.name,
    slot: player.slot.status === "verified" ? player.slot.slot : undefined,
    positions: player.eligiblePositions,
    injured: rosterPlayerInjured(player),
    editable: player.isEditable === true,
  }));
}

function rosterPlayer(
  context: TeamContext,
  tokens: QueryTokens["Service"],
  player: ProviderRosterPlayer,
  detail: RosterDetail,
  week: PlayerWeek | undefined,
  startingStatus: StartingStatus,
): Effect.Effect<RosterPlayerView> {
  return tokens
    .sealPlayerRef({
      userId: context.userId,
      leagueKey: context.owned.team.providerLeagueKey,
      playerKey: player.providerPlayerKey,
    })
    .pipe(Effect.map((ref) => rosterRow(player, ref, detail, week, startingStatus)));
}

function rosterRow(
  player: ProviderRosterPlayer,
  ref: PlayerRef,
  detail: RosterDetail,
  week: PlayerWeek | undefined,
  startingStatus: StartingStatus,
): RosterPlayerView {
  return {
    player: ref,
    providerPlayerId: player.providerPlayerKey,
    name: player.name,
    slot: player.slot,
    primaryPosition: player.primaryPosition,
    displayPosition: player.displayPosition,
    proTeam: player.proTeamAbbreviation ?? null,
    eligiblePositions: player.eligiblePositions,
    editable: player.isEditable,
    injury: injuryOf(player),
    startingStatus,
    ...(week === undefined ? {} : { week }),
    transactionTrend: player.transactionTrend,
    ...(detail === "full" ? { undroppable: player.undroppable } : {}),
  };
}

function startingStatusOf(status: ProviderStartingLineup): StartingStatus {
  switch (status) {
    case "confirmed-starting":
      return "confirmed_starting";
    case "confirmed-not-starting":
      return "confirmed_not_starting";
    case "unconfirmed":
      return "unconfirmed";
  }
}

function poolWeek(
  fact: ProviderPlayerWeekFact,
  projectedRank: number | null | undefined,
): PlayerWeek {
  return playerWeek({
    week: fact.week,
    plays: fact.plays,
    opponent: fact.opponent?.opponent,
    home: fact.opponent?.home,
    byeWeek: undefined,
    projectedRank,
  });
}

function rosterWeek(
  player: ProviderRosterPlayer,
  coverage: ProviderRosterCoverage,
  projectedRank: number | null | undefined,
): PlayerWeek | undefined {
  if (coverage.type !== "week") {
    return undefined;
  }
  return playerWeek({
    week: coverage.week,
    plays: player.scheduled,
    opponent: player.opponent?.opponent,
    home: player.opponent?.home,
    byeWeek: player.byeWeek ?? undefined,
    projectedRank,
  });
}

function playerWeek(source: {
  readonly week: number;
  readonly plays: boolean;
  readonly opponent: string | undefined;
  readonly home: boolean | undefined;
  readonly byeWeek: number | undefined;
  readonly projectedRank: number | null | undefined;
}): PlayerWeek {
  return {
    period: { week: source.week },
    playsThisWeek: source.plays,
    opponent: source.opponent ?? null,
    home: source.home ?? null,
    ...(source.byeWeek === undefined ? {} : { byeWeek: source.byeWeek }),
    ...(source.projectedRank === undefined ? {} : { projectedRank: source.projectedRank }),
  };
}

function counterpartyRef(
  context: TeamContext,
  tokens: QueryTokens["Service"],
  providerTeamKey: string,
): Effect.Effect<CounterpartyRef> {
  return tokens.sealCounterpartyRef({
    userId: context.userId,
    leagueKey: context.owned.team.providerLeagueKey,
    teamKey: providerTeamKey,
  });
}

export type StatRefResolution =
  | { readonly _tag: "resolved"; readonly statId: number }
  | { readonly _tag: "informational"; readonly name: string }
  | { readonly _tag: "unknown" }
  | { readonly _tag: "unavailable"; readonly detail: string };

function providerOrdered(
  provider: TeamContext["provider"],
  sort: NonNullable<SearchPlayersInput["sort"]>,
): boolean {
  return provider.capabilities.playerSearch.providerOrderedSorts.includes(sort);
}

function providerPositionCodes(positions: ReadonlySet<string>): ReadonlyArray<string> | undefined {
  const codes = [...positions];
  return codes.length > 0 && EffectArray.every(codes, (code) => /^[A-Za-z]{1,3}$/u.test(code))
    ? codes
    : undefined;
}

function limitation(provider: TeamContext["provider"], subject: ProviderLimitationSubject): string {
  return (
    EffectOption.getOrUndefined(
      EffectArray.findFirst(
        provider.capabilities.limitations,
        (entry) => entry.subject === subject,
      ),
    )?.detail ?? "Your league does not publish data for this field."
  );
}

function comparePlayers(
  left: {
    readonly name: string;
    readonly primaryPosition: string;
    readonly percentOwned: number | null;
  },
  right: {
    readonly name: string;
    readonly primaryPosition: string;
    readonly percentOwned: number | null;
  },
  sort: NonNullable<SearchPlayersInput["sort"]>,
): number {
  switch (sort) {
    case "name":
      return left.name.localeCompare(right.name);
    case "position":
      return (
        left.primaryPosition.localeCompare(right.primaryPosition) ||
        left.name.localeCompare(right.name)
      );
    case "ownership":
      return (
        (right.percentOwned ?? -1) - (left.percentOwned ?? -1) ||
        left.name.localeCompare(right.name)
      );
    case "actual_rank":
    case "overall_rank":
    case "stat":
    case "recent_rank":
      return 0;
  }
}

function periodMismatchDetail(
  requested: ProviderRosterCoverage,
  covered: ProviderRosterCoverage | null,
): string {
  const wanted =
    requested.type === "week" ? `week ${String(requested.week)}` : `date ${requested.date}`;
  if (covered === null) {
    return `Your league did not report the requested ${wanted} for this read.`;
  }
  const actual =
    covered.type === "week" ? `week ${String(covered.week)}` : `the roster for ${covered.date}`;
  return `Your league returned ${actual} instead of the requested ${wanted}.`;
}

function dictionaryEntry(
  statId: number,
  stat: StatRef,
  league: ProviderLeagueSettings | undefined,
): PlayersData["dictionary"][number] {
  const category = optionalArrayValue(league?.statCategories, (value) =>
    EffectOption.getOrUndefined(
      EffectArray.findFirst(value, (candidate) => candidate.statId === statId),
    ),
  );
  return {
    stat,
    name: category?.name ?? null,
    abbreviation: category?.abbreviation ?? null,
    group: category?.group ?? null,
    unit: "provider_reported",
  };
}

export const fantasyQueryPlayers = {
  declared,
  coverage,
  unsupportedCoverage,
  degradedCoverage,
  leagueCoverage,
  leagueFailure,
  emptyPage,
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
  acquisitionUsageOf,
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
};
