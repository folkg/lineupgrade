import { Array as EffectArray, DateTime, Effect, Option, Order as EffectOrder } from "effect";

import type { FantasySport } from "#contexts/connections/FantasyTeam.ts";
import { ProfessionalCalendar } from "#contexts/connections/ProfessionalCalendar.ts";
import { leagueOffNightDefinition } from "#contexts/connections/ProfessionalGame.ts";
import type { ProfessionalGame } from "#contexts/connections/ProfessionalGame.ts";
import type {
  ProviderLeagueGame,
  ProviderLeagueSettings,
  ProviderMatchup,
  ProviderRosterPlayer,
  ProviderRosterSchedule,
  ProviderSchedulePeriod,
  ProviderScheduledGame,
} from "#contexts/connections/Provider.ts";
import type {
  GamesWindowInput,
  MatchupsData,
  PlayerGameDays,
  PlayerGameWeeks,
  CalendarTeamGames,
  TransactionsData,
  SummarySchedulePlayer,
  SummaryRosterPlayer,
  SummaryScheduleWindow,
  TeamSummaryData,
} from "#contexts/connections/QueryResults.ts";
import {
  type QueryPeriod,
  type PlayerRef,
  type QueryTeam,
  QueryPersistenceFailed,
} from "#contexts/connections/QueryValues.ts";

import {
  gameDatesForTeam,
  gamesForTeam,
  isLeagueOffNight,
  leagueGamesByDate,
} from "./LeagueSchedule.ts";
import { uniqueProviderTeamKeys } from "./ProfessionalTeamIdentity.ts";
import { queryBudget } from "./QueryBudget.ts";
import type { TeamContext } from "./QueryContext.ts";
import { ScheduleObservationRepository } from "./ScheduleObservationRepository.ts";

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

import { fantasyQueryPlayers } from "./FantasyQueryPlayers.ts";
import type { PoolGames, ReadOutcome } from "./FantasyQueryPlayers.ts";

const { coverage, unsupportedCoverage, leagueCoverage, leagueFailure, emptyPage, limitation } =
  fantasyQueryPlayers;

export type ScheduleWindowResolution =
  | {
      readonly status: "resolved";
      readonly coverage: ProviderLeagueSettings["rosterCoverage"];
      readonly period: ProviderSchedulePeriod;
      readonly window: SummaryScheduleWindow | undefined;
    }
  | { readonly status: "unavailable"; readonly detail: string };

const calendarDayMillis = 86_400_000;

function calendarTeamsFromLeagueGames(
  games: ReadonlyArray<ProviderLeagueGame>,
  requested: ReadonlyArray<string> | undefined,
): {
  readonly teams: ReadonlyArray<CalendarTeamGames>;
  readonly notCovered?: ReadonlyArray<string>;
} {
  const gamesByTeam = new Map<string, Map<string, ProviderLeagueGame>>();
  for (const game of games) {
    for (const team of [game.home.abbreviation, game.away.abbreviation]) {
      const teamGames = gamesByTeam.get(team) ?? new Map<string, ProviderLeagueGame>();
      teamGames.set(game.id, game);
      gamesByTeam.set(team, teamGames);
    }
  }
  const wanted = requested === undefined ? undefined : [...new Set(requested)];
  const covered = wanted ?? [...gamesByTeam.keys()].sort();
  const teams = EffectArray.map(covered, (proTeam) => {
    const teamGames = gamesByTeam.get(proTeam);
    const teamGamesList = teamGames === undefined ? [] : [...teamGames.values()];
    return {
      proTeam,
      plays: teamGamesList.length > 0,
      games: EffectArray.map(teamGamesList, (game) => {
        const home = game.home.abbreviation === proTeam;
        return {
          date: game.date,
          opponent: home ? game.away.abbreviation : game.home.abbreviation,
          home,
        };
      }),
    };
  });
  return { teams };
}

function calendarTeams(
  schedule: ProviderRosterSchedule,
  requested: ReadonlyArray<string> | undefined,
): {
  readonly teams: ReadonlyArray<CalendarTeamGames>;
  readonly notCovered?: ReadonlyArray<string>;
} {
  const gamesByTeam = new Map<string, Map<string, ProviderScheduledGame>>();
  for (const player of schedule.players) {
    const proTeam = player.proTeamAbbreviation;
    if (proTeam === undefined) {
      continue;
    }
    const games = gamesByTeam.get(proTeam) ?? new Map<string, ProviderScheduledGame>();
    for (const game of player.games) {
      games.set(`${game.date ?? ""}|${game.opponent}|${String(game.home)}`, game);
    }
    gamesByTeam.set(proTeam, games);
  }
  const wanted = requested === undefined ? undefined : [...new Set(requested)];
  const covered = wanted ?? [...gamesByTeam.keys()].sort();
  const teams = EffectArray.flatMap(covered, (proTeam) => {
    const games = gamesByTeam.get(proTeam);
    return games === undefined
      ? []
      : [
          {
            proTeam,
            plays: games.size > 0,
            games: EffectArray.map([...games.values()], (game) => ({
              ...(game.date === undefined ? {} : { date: game.date }),
              opponent: game.opponent,
              home: game.home,
            })),
          },
        ];
  });
  const notCovered =
    optionalArrayValue(wanted, (value) =>
      EffectArray.filter(value, (proTeam) => !gamesByTeam.has(proTeam)),
    ) ?? [];
  return { teams, ...(notCovered.length === 0 ? {} : { notCovered }) };
}

function leagueUnavailableDetail(league: ReadOutcome<ProviderLeagueSettings>): string {
  return league._tag === "failed"
    ? league.failure.message
    : league._tag === "unsupported"
      ? league.detail
      : "The league settings could not be read, so no scoring period or current date bounds the schedule.";
}

function resolveScheduleWindow(input: {
  readonly league: ProviderLeagueSettings;
  readonly period: QueryPeriod | undefined;
  readonly requestedDates: ReadonlyArray<string> | undefined;
  readonly days: number | undefined;
  readonly weekDates: { readonly start: string; readonly end: string } | undefined;
  readonly hasProfessionalGameSource: boolean;
}): ScheduleWindowResolution {
  if (input.league.rosterCoverage === "week" && !input.hasProfessionalGameSource) {
    if (input.requestedDates !== undefined || input.days !== undefined) {
      return {
        status: "unavailable",
        detail:
          "This league's coverage is a scoring week, so your league publishes one opponent for the week and no per-date schedule. Omit `window` and `days` to read the week.",
      };
    }
    return input.period === undefined
      ? {
          status: "unavailable",
          detail:
            "The league's current scoring week could not be read, so no week bounds the schedule. Pass `window` or `days` only for a league whose coverage is by date.",
        }
      : {
          status: "resolved",
          coverage: "week",
          period: { type: "week", week: input.period.week },
          window: undefined,
        };
  }
  if (input.requestedDates !== undefined) {
    return dateWindowResolution(input.requestedDates, "requested");
  }
  if (input.days !== undefined) {
    const anchor =
      input.league.currentDate === undefined ? undefined : calendarDate(input.league.currentDate);
    if (anchor === undefined) {
      return {
        status: "unavailable",
        detail:
          "Your league publishes no current date for this league, so a `days` window has no start. Pass `window` with explicit `start` and `end` dates.",
      };
    }
    return dateWindowResolution(
      calendarDates(anchor, DateTime.add(anchor, { days: input.days - 1 })),
      "requested",
    );
  }
  if (input.period !== undefined) {
    if (input.weekDates === undefined) {
      return {
        status: "unavailable",
        detail:
          "Your league publishes no date window for this scoring period, so the dates each player plays are not established. Pass `window` or `days` to choose one; it publishes a dated window only for a league whose scoring period it reports as a matchup week.",
      };
    }
    const dates = scheduleWindowDates(input.weekDates.start, input.weekDates.end);
    return dates === undefined
      ? {
          status: "unavailable",
          detail:
            "Your league's scoring-period window is not a pair of calendar dates, so no dates bound the schedule. Pass `window` with explicit `start` and `end` dates.",
        }
      : dateWindowResolution(dates, "period");
  }
  const anchor =
    input.league.currentDate === undefined ? undefined : calendarDate(input.league.currentDate);
  if (anchor === undefined) {
    return {
      status: "unavailable",
      detail:
        "Your league publishes neither a scoring period nor a current date for this league, so no window bounds the schedule. Pass `window` with explicit `start` and `end` dates, or `days` for a day count.",
    };
  }
  return dateWindowResolution(calendarDates(anchor, restOfWeekEnd(anchor)), "rest_of_week");
}

function searchGamesWindow(input: {
  readonly league: ProviderLeagueSettings;
  readonly period: QueryPeriod | undefined;
  readonly weekDates: { readonly start: string; readonly end: string } | undefined;
}): SummaryScheduleWindow | undefined {
  if (input.weekDates !== undefined) {
    return {
      start: input.weekDates.start,
      end: input.weekDates.end,
      source: input.period === undefined ? "rest_of_week" : "period",
    };
  }
  const anchor =
    input.league.currentDate === undefined ? undefined : calendarDate(input.league.currentDate);
  if (anchor === undefined) {
    return undefined;
  }
  return {
    start: DateTime.formatIsoDate(anchor),
    end: DateTime.formatIsoDate(restOfWeekEnd(anchor)),
    source: "rest_of_week",
  };
}

function dateWindowResolution(
  dates: ReadonlyArray<string> | undefined,
  source: SummaryScheduleWindow["source"],
): ScheduleWindowResolution {
  const start = dates?.[0];
  const end = dates?.at(-1);
  return start === undefined || end === undefined
    ? {
        status: "unavailable",
        detail:
          "The requested dates are not a calendar range in order, so no window bounds the schedule. Pass `window` with `start` on or before `end`.",
      }
    : {
        status: "resolved",
        coverage: "date",
        period: { type: "date", start, end },
        window: { start, end, source },
      };
}

function calendarDate(value: string): DateTime.Utc | undefined {
  const parsed = DateTime.make(`${value}T00:00:00.000Z`);
  return Option.isSome(parsed) && DateTime.formatIsoDate(parsed.value) === value
    ? parsed.value
    : undefined;
}

function calendarDates(start: DateTime.Utc, end: DateTime.Utc): ReadonlyArray<string> | undefined {
  const span = Math.floor(
    (DateTime.toEpochMillis(end) - DateTime.toEpochMillis(start)) / calendarDayMillis,
  );
  return span < 0
    ? undefined
    : globalThis.Array.from({ length: span + 1 }, (_, index) =>
        DateTime.formatIsoDate(DateTime.add(start, { days: index })),
      );
}

function scheduleWindowDates(start: string, end: string): ReadonlyArray<string> | undefined {
  const from = calendarDate(start);
  const to = calendarDate(end);
  return from === undefined || to === undefined ? undefined : calendarDates(from, to);
}

function restOfWeekEnd(date: DateTime.Utc): DateTime.Utc {
  const daysUntilSunday = (7 - DateTime.toPartsUtc(date).weekDay) % 7;
  return DateTime.add(date, { days: daysUntilSunday });
}

function schedulePeriodDetail(input: {
  readonly coverage: ProviderLeagueSettings["rosterCoverage"];
  readonly period: QueryPeriod | undefined;
  readonly window: SummaryScheduleWindow | undefined;
  readonly dates: ReadonlyArray<string>;
  readonly maximumDates: number;
}): string {
  if (input.coverage === "week") {
    return `Scoring week ${String(input.period?.week)} opponents only. Your league publishes no start time, no per-week game count, and no season-long schedule.`;
  }
  const bound = ` One read of this league's roster schedule covers at most ${String(input.maximumDates)} dates; ask for a narrower window or use \`days\`.`;
  const range = input.window === undefined ? "" : ` (${input.window.start} to ${input.window.end})`;
  const count = String(input.dates.length);
  switch (input.window?.source) {
    case "requested":
      return `Opponents on each of the ${count} dates of the requested window${range}. Your league publishes no start time or season-long schedule.${bound}`;
    case "rest_of_week":
      return `Opponents on each of the ${count} dates of the rest of your league's current week${range}. Your league publishes no start time or season-long schedule; pass \`window\` or \`days\` for other dates.${bound}`;
    case "period":
    case undefined:
      return `Opponents on each of the ${count} dates of scoring period ${String(input.period?.week)}${range}. Your league publishes no start time or season-long schedule.${bound}`;
  }
}

function outlookResultBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length + 1_024;
}

function largestSectionBytes(entries: ReadonlyArray<readonly [string, unknown]>): string {
  const measured = EffectArray.flatMap(entries, ([name, value]) => {
    if (value === undefined) {
      return [];
    }
    const serialized = JSON.stringify(value);
    return [{ name, bytes: serialized.length }];
  })
    .sort((left, right) => right.bytes - left.bytes)
    .slice(0, 3);
  if (measured.length === 0) {
    return "No single section could be measured.";
  }
  const listed = EffectArray.join(
    EffectArray.map(measured, ({ name, bytes }) => `\`${name}\` (about ${String(bytes)} bytes)`),
    ", ",
  );
  return `The largest sections are ${listed} of this result, so dropping one of those frees the most space.`;
}

export type GamesRemainingSource = "professional_games" | "provider_opponent";

export type ProfessionalScheduleGames =
  | {
      readonly status: "available";
      readonly games: ReadonlyArray<ProfessionalGame>;
      readonly observedAt: DateTime.Utc;
      readonly teamCount: number;
      readonly unresolvedTeamCount: number;
    }
  | { readonly status: "unavailable"; readonly detail: string };

function poolGameDays(
  games: Extract<PoolGames, { readonly status: "available"; readonly basis: "date" }>,
  proTeamKey: string | undefined,
): PlayerGameDays {
  if (proTeamKey === undefined) {
    return {
      status: "unavailable",
      detail:
        "This row's professional team could not be resolved to a key, so its game days cannot be joined without guessing from an abbreviation.",
    };
  }
  const dates = gameDatesForTeam(games.games, proTeamKey);
  if (dates.length === 0 && games.unresolvedTeamCount > 0) {
    return {
      status: "unavailable",
      detail:
        "The league's professional games include a team with no key, so this player's team cannot be placed on a date without guessing.",
    };
  }
  return { status: "available", dates };
}

function poolGameWeeks(
  games: Extract<PoolGames, { readonly status: "available"; readonly basis: "week" }>,
  providerPlayerKey: string,
): PlayerGameWeeks {
  const byWeek = games.opponents.get(providerPlayerKey);
  return {
    status: "available",
    weeks:
      byWeek === undefined
        ? []
        : EffectArray.map(
            sortWithComparator([...byWeek.entries()], ([left], [right]) => left - right),
            ([week, opponent]) => ({
              week,
              opponent: opponent.opponent,
              home: opponent.home,
            }),
          ),
  };
}

function gamesWindowKey(window: GamesWindowInput | undefined): string {
  if (window === undefined) {
    return "";
  }
  if ("kind" in window) {
    return window.kind === "current" ? "current" : `next_weeks=${String(window.weeks)}`;
  }
  return `${window.start}..${window.end}`;
}

function readProfessionalScheduleGames(input: {
  readonly calendar: ProfessionalCalendar["Service"];
  readonly league: TeamContext["owned"]["team"]["league"];
  readonly from: string;
  readonly to: string;
}): Effect.Effect<ProfessionalScheduleGames, never> {
  return input.calendar
    .readGames({
      league: input.league,
      from: input.from,
      to: input.to,
      freshness: "calendar",
    })
    .pipe(
      Effect.map((window) => ({
        status: "available" as const,
        games: EffectArray.map(window.games, (fact) => fact.game),
        observedAt: window.observedAt,
        teamCount: window.teamCount,
        unresolvedTeamCount: window.unresolvedTeams.length,
      })),
      Effect.catch((failure) =>
        Effect.succeed({
          status: "unavailable" as const,
          detail: professionalGamesUnavailableDetail(failure),
        }),
      ),
    );
}

function professionalGamesUnavailableDetail(failure: {
  readonly _tag: string;
  readonly reason?: string;
}): string {
  if (failure._tag === "professional_calendar.unavailable") {
    switch (failure.reason) {
      case "no_source":
        return "This league counts games by scoring week and publishes no professional-game calendar.";
      case "invalid_window":
      case "invalid_week":
        return "The schedule window is not a valid date range.";
      case undefined:
        return "The professional-game source did not accept this schedule window.";
    }
  }
  if (failure._tag === "professional_calendar.fact_stale") {
    return "The professional-game source could not be refreshed, and its previous observation is past its maximum age.";
  }
  return "The professional-game source could not be reached.";
}

type ProfessionalScheduleSection = {
  readonly section: NonNullable<TeamSummaryData["schedule"]>;
  readonly players: ReadonlyMap<string, SummarySchedulePlayer>;
};

type SummaryScheduledGameView = {
  readonly date: string;
  readonly opponent: string;
  readonly home: boolean;
  readonly offNight?: boolean;
};

function professionalScheduleSection(input: {
  readonly calendar: ProfessionalCalendar["Service"];
  readonly league: TeamContext["owned"]["team"]["league"];
  readonly sport: FantasySport;
  readonly rosterPlayers: ReadonlyArray<ProviderRosterPlayer>;
  readonly rosterRefs: ReadonlyArray<PlayerRef>;
  readonly rosterRowByKey: ReadonlyMap<string, SummaryRosterPlayer>;
  readonly window: SummaryScheduleWindow | undefined;
  readonly period: QueryPeriod | undefined;
  readonly store: ScheduleObservationRepository["Service"];
}): Effect.Effect<ProfessionalScheduleSection, QueryPersistenceFailed> {
  return Effect.gen(function* () {
    if (input.window === undefined) {
      return unsupportedProfessionalSchedule(
        "Your league publishes no date window for this schedule, so the league's games cannot be placed on its dates.",
      );
    }
    if (input.rosterPlayers.length === 0) {
      return unsupportedProfessionalSchedule(
        "Your league did not return a roster, so no player's professional games can be placed on its dates.",
      );
    }
    const games = yield* readProfessionalScheduleGames({
      calendar: input.calendar,
      league: input.league,
      from: input.window.start,
      to: input.window.end,
    });
    if (games.status === "unavailable") {
      return unsupportedProfessionalSchedule(games.detail);
    }
    const dates = scheduleWindowDates(input.window.start, input.window.end);
    if (dates === undefined) {
      return unsupportedProfessionalSchedule("The schedule window is not a valid date range.");
    }
    const abbreviations = EffectArray.flatMap(input.rosterPlayers, (player) => {
      const flatMapped10 =
        player.proTeamKey === undefined && player.proTeamAbbreviation !== undefined
          ? [player.proTeamAbbreviation]
          : [];
      return arrayValueIsArray(flatMapped10) ? flatMapped10 : [flatMapped10];
    });
    const identities =
      abbreviations.length === 0
        ? []
        : yield* input.store.readProviderTeamIdentities({
            sport: input.sport,
            identifiers: abbreviations,
          });
    const keyByAbbreviation = uniqueProviderTeamKeys(identities);
    const leagueByDate = leagueGamesByDate(games.games);
    const offNightByDate = new Map(
      EffectArray.map(dates, (date): readonly [string, boolean] => [
        date,
        isLeagueOffNight({
          teamsPlaying: leagueByDate.get(date)?.teamsPlaying ?? 0,
          teamCount: games.teamCount,
        }),
      ]),
    );
    const players = new Map<string, SummarySchedulePlayer>();
    const rosterGamesByDate = new Map<string, number>();
    let unknownTeamRows = 0;
    for (const [player, sealedRef] of EffectArray.zip(input.rosterPlayers, input.rosterRefs)) {
      const rosterRow = input.rosterRowByKey.get(player.providerPlayerKey);
      const proTeamKey =
        player.proTeamKey ??
        (player.proTeamAbbreviation === undefined
          ? undefined
          : keyByAbbreviation.get(player.proTeamAbbreviation));
      const row = professionalScheduleRow({
        games: games.games,
        proTeamKey,
        offNightByDate,
      });
      if (row.status === "unknown") {
        unknownTeamRows += 1;
      }
      for (const game of row.games) {
        rosterGamesByDate.set(game.date, (rosterGamesByDate.get(game.date) ?? 0) + 1);
      }
      players.set(player.providerPlayerKey, {
        player: rosterRow?.player ?? sealedRef,
        providerPlayerId: player.providerPlayerKey,
        name: rosterRow?.name ?? player.name,
        proTeam: rosterRow?.proTeam ?? player.proTeamAbbreviation ?? null,
        status: row.status,
        gameCount: row.games.length,
        games: row.games,
        gamesRemaining: row.gamesRemaining,
      });
    }
    return {
      section: {
        status: "available",
        coverage: "date",
        ...(input.period === undefined ? {} : { period: input.period }),
        window: input.window,
        observedAt: games.observedAt,
        dates: EffectArray.map(dates, (date) => {
          const leagueDay = leagueByDate.get(date);
          return {
            date,
            rosterGames: rosterGamesByDate.get(date) ?? 0,
            leagueGames: leagueDay?.games ?? 0,
            teamsPlaying: leagueDay?.teamsPlaying ?? 0,
            offNight: offNightByDate.get(date) ?? false,
          };
        }),
        offNights: {
          status: "available",
          definition: leagueOffNightDefinition,
          sport: "hockey",
        },
        gamesRemaining: {
          status: "available",
          sources: ["professional_games"],
          window: input.window,
          observedAt: games.observedAt,
          ...(unknownTeamRows === 0
            ? {}
            : {
                detail:
                  "Some players' professional teams could not be identified, so those rows publish no games remaining.",
              }),
        },
        players: [],
        detail: professionalScheduleDetail({
          window: input.window,
          period: input.period,
          dates: dates.length,
          unknownTeamRows,
        }),
      },
      players,
    };
  });
}

function unsupportedProfessionalSchedule(detail: string): ProfessionalScheduleSection {
  return { section: { status: "unsupported", detail }, players: new Map() };
}

function professionalScheduleRow(input: {
  readonly games: ReadonlyArray<ProfessionalGame>;
  readonly proTeamKey: string | undefined;
  readonly offNightByDate: ReadonlyMap<string, boolean>;
}): {
  readonly status: SummarySchedulePlayer["status"];
  readonly games: ReadonlyArray<SummaryScheduledGameView>;
  readonly gamesRemaining: SummarySchedulePlayer["gamesRemaining"];
} {
  const proTeamKey = input.proTeamKey;
  if (proTeamKey === undefined) {
    return {
      status: "unknown",
      games: [],
      gamesRemaining: {
        status: "unavailable",
        detail:
          "This player's professional team could not be identified, so the league's games cannot be joined to this row.",
      },
    };
  }
  const teamGames = gamesForTeam(input.games, proTeamKey);
  return {
    status: teamGames.length === 0 ? "no_games" : "scheduled",
    games: EffectArray.map(teamGames, (game) => {
      const home = game.home.providerTeamKey === proTeamKey;
      const opponent = home ? game.away : game.home;
      const offNight = input.offNightByDate.get(game.date);
      return {
        date: game.date,
        opponent: opponent.sourceTeamAbbreviation,
        home,
        ...(offNight === undefined ? {} : { offNight }),
      };
    }),
    gamesRemaining: {
      status: "available",
      count: teamGames.length,
      source: "professional_games",
    },
  };
}

function professionalScheduleDetail(input: {
  readonly window: SummaryScheduleWindow;
  readonly period: QueryPeriod | undefined;
  readonly dates: number;
  readonly unknownTeamRows: number;
}): string {
  const range = ` (${input.window.start} to ${input.window.end})`;
  const count = String(input.dates);
  const base = ((): string => {
    switch (input.window.source) {
      case "requested":
        return `Opponents on each of the ${count} dates of the requested window${range}, from your league's professional games.`;
      case "rest_of_week":
        return `Opponents on each of the ${count} dates of the rest of your league's current week${range}, from your league's professional games; pass \`window\` or \`days\` for other dates.`;
      case "period":
        return `Opponents on each of the ${count} dates of scoring period ${String(input.period?.week)}${range}, from your league's professional games.`;
    }
  })();
  return input.unknownTeamRows === 0
    ? base
    : `${base} ${unidentifiedTeamRowsDetail(input.unknownTeamRows)}`;
}

function unidentifiedTeamRowsDetail(count: number): string {
  return count === 1
    ? "1 roster row has no professional team that could be identified, so its games are unknown."
    : `${String(count)} roster rows have no professional team that could be identified, so their games are unknown.`;
}

function providerGamesInWindow(
  games: ReadonlyArray<ProviderScheduledGame>,
  window: SummaryScheduleWindow | undefined,
): ReadonlyArray<ProviderScheduledGame> {
  return window === undefined
    ? games
    : EffectArray.filter(
        games,
        (game) => game.date === undefined || (game.date >= window.start && game.date <= window.end),
      );
}

function offNightsUnavailableDetail(input: {
  readonly professionalGames: ProfessionalScheduleGames;
  readonly scheduleWindow: SummaryScheduleWindow | undefined;
  readonly coverage: "date" | "week";
}): string {
  if (input.coverage === "week") {
    return "A scoring-week league publishes one opponent for the week and no per-date schedule, so an off night cannot be placed on a date.";
  }
  if (input.professionalGames.status === "unavailable") {
    return `Off nights need the league's professional games, which are unavailable: ${input.professionalGames.detail}`;
  }
  return "The league's professional games were not observed for this window, so no date can be marked as an off night.";
}

function gamesRemainingState(input: {
  readonly sources: ReadonlySet<GamesRemainingSource>;
  readonly professionalGames: ProfessionalScheduleGames;
  readonly window: SummaryScheduleWindow | undefined;
  readonly providerObservedAt: DateTime.Utc;
  readonly providerFallbackForMissingGame: number;
}):
  | {
      readonly status: "available";
      readonly sources: ReadonlyArray<GamesRemainingSource>;
      readonly observedAt: DateTime.Utc;
      readonly detail?: string;
    }
  | { readonly status: "unsupported"; readonly detail: string } {
  if (input.sources.size === 0) {
    return {
      status: "unsupported",
      detail: "Your league returned no players whose games could be counted.",
    };
  }
  const detail =
    input.professionalGames.status === "unavailable"
      ? `The professional games are unavailable, so the counts come from your league's own opponent fact: ${input.professionalGames.detail}`
      : input.providerFallbackForMissingGame > 0
        ? "Some players' counts come from your league's own opponent fact because the professional games did not contain the game your league published."
        : input.sources.has("provider_opponent")
          ? "Some players' professional team keys were not resolved, so those counts come from your league's own opponent fact instead."
          : undefined;
  const observedAt =
    input.professionalGames.status === "available" && input.sources.has("professional_games")
      ? oldestInstant([
          input.professionalGames.observedAt,
          ...(input.sources.has("provider_opponent") ? [input.providerObservedAt] : []),
        ])
      : input.providerObservedAt;
  return {
    status: "available",
    sources: [...input.sources],
    ...(input.window === undefined ? {} : { window: input.window }),
    observedAt,
    ...(detail === undefined ? {} : { detail }),
  };
}

function oldestInstant(instants: ReadonlyArray<DateTime.Utc>): DateTime.Utc {
  const oldest = EffectArray.reduce(
    instants,
    Option.getOrThrow(EffectArray.head(instants)),
    (current, instant) =>
      DateTime.toEpochMillis(instant) < DateTime.toEpochMillis(current) ? instant : current,
  );
  return oldest;
}

function scheduledGames(
  games: ReadonlyArray<ProviderScheduledGame>,
  offNightByDate: ReadonlyMap<string, boolean>,
): ReadonlyArray<{
  readonly date?: string;
  readonly opponent: string;
  readonly home: boolean;
  readonly offNight?: boolean;
}> {
  return EffectArray.map(games, (game) => {
    const offNight = game.date === undefined ? undefined : offNightByDate.get(game.date);
    return {
      ...(game.date === undefined ? {} : { date: game.date }),
      opponent: game.opponent,
      home: game.home,
      ...(offNight === undefined ? {} : { offNight }),
    };
  });
}

function scheduleDateCounts(
  schedule: ProviderRosterSchedule,
): ReadonlyArray<{ readonly date: string; readonly rosterGames: number }> {
  const counts = new Map<string, number>(EffectArray.map(schedule.dates, (date) => [date, 0]));
  for (const player of schedule.players) {
    for (const game of player.games) {
      if (game.date === undefined) {
        continue;
      }
      counts.set(game.date, (counts.get(game.date) ?? 0) + 1);
    }
  }
  return EffectArray.map(schedule.dates, (date) => ({ date, rosterGames: counts.get(date) ?? 0 }));
}

function matchupSchedule(
  provider: TeamContext["provider"],
  entries: ReadonlyArray<ProviderMatchup>,
): MatchupsData["schedule"] {
  const supported = EffectArray.some(
    entries,
    (matchup) =>
      matchup.home.remainingGames !== undefined || matchup.away.remainingGames !== undefined,
  );
  if (supported) {
    return {
      status: "available",
      unit: "fantasy_team_player_games",
      detail:
        "Remaining games are a fantasy-team total your league publishes for the scoring week, not a per-player count.",
    };
  }
  return {
    status: "unsupported",
    detail: limitation(provider, "team_remaining_games"),
  };
}

function matchupsUnavailable(
  team: QueryTeam,
  period: QueryPeriod,
  fetchedAt: DateTime.Utc,
  league: ReadOutcome<ProviderLeagueSettings>,
  detail: string,
): MatchupsData {
  return {
    status: "unsupported",
    team,
    period,
    matchups: [],
    schedule: { status: "unsupported", detail },
    coverage: [
      leagueCoverage(league, fetchedAt),
      unsupportedCoverage("matchups", "matchups", fetchedAt, detail),
    ],
    failures: leagueFailure(league),
    page: emptyPage(),
    budget: queryBudget,
  };
}

function matchupsWithoutData(
  team: QueryTeam,
  period: QueryPeriod,
  fetchedAt: DateTime.Utc,
  outcome: ReadOutcome<unknown>,
): MatchupsData {
  return {
    status: outcome._tag === "unsupported" ? "unsupported" : "failed",
    team,
    period,
    matchups: [],
    schedule: {
      status: "unsupported",
      detail:
        outcome._tag === "unsupported"
          ? outcome.detail
          : "Your league did not return matchup data for the scoring week.",
    },
    coverage: [
      outcome._tag === "ok"
        ? coverage("matchups", "matchups", fetchedAt, period)
        : unsupportedCoverage("matchups", "matchups", fetchedAt),
    ],
    failures: outcome._tag === "failed" ? [outcome.failure] : [],
    page: emptyPage(),
    budget: queryBudget,
  };
}

function transactionsWithoutData(
  team: QueryTeam,
  fetchedAt: DateTime.Utc,
  outcome: ReadOutcome<unknown>,
): TransactionsData {
  return {
    status: outcome._tag === "unsupported" ? "unsupported" : "failed",
    team,
    transactions: [],
    window: { fetched: 0, truncated: false },
    coverage: [
      outcome._tag === "ok"
        ? coverage("transactions", "transactions", fetchedAt)
        : unsupportedCoverage("transactions", "transactions", fetchedAt),
    ],
    failures: outcome._tag === "failed" ? [outcome.failure] : [],
    page: emptyPage(),
    budget: queryBudget,
  };
}

export const fantasyQuerySchedule = {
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
};
