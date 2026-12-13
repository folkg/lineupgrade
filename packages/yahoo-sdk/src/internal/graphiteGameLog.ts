import { Array as EffectArray, Effect, Schema } from "effect";

import { decodePayload } from "#yahoo/decode.ts";
import type { YahooParseError } from "#yahoo/errors.ts";
import type { YahooPlayerGameLog } from "#yahoo/internal/mobile.ts";

const GraphiteStatType = Schema.Struct({
  statId: Schema.String,
  abbreviation: Schema.optional(Schema.NullOr(Schema.String)),
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
});

const GraphiteStatEntry = Schema.Struct({
  statId: Schema.String,
  value: Schema.NullOr(Schema.String),
  statType: Schema.optional(Schema.NullOr(GraphiteStatType)),
});

const GraphiteOpposingTeam = Schema.Struct({
  abbreviation: Schema.optional(Schema.NullOr(Schema.String)),
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
});

const GraphiteGameInfo = Schema.Struct({
  isFinal: Schema.optional(Schema.NullOr(Schema.Boolean)),
  displayResult: Schema.optional(Schema.NullOr(Schema.String)),
  homeTeamId: Schema.optional(Schema.NullOr(Schema.String)),
  awayTeamId: Schema.optional(Schema.NullOr(Schema.String)),
  opposingTeam: Schema.optional(Schema.NullOr(GraphiteOpposingTeam)),
});

const GraphitePlayerGameStat = Schema.Struct({
  teamId: Schema.optional(Schema.NullOr(Schema.String)),
  date: Schema.optional(Schema.NullOr(Schema.String)),
  week: Schema.optional(Schema.NullOr(Schema.Number)),
  seasonPhase: Schema.optional(Schema.NullOr(Schema.String)),
  season: Schema.optional(Schema.NullOr(Schema.Number)),
  game: Schema.optional(Schema.NullOr(GraphiteGameInfo)),
  stats: Schema.Array(GraphiteStatEntry),
});

const GraphitePosition = Schema.Struct({
  abbreviation: Schema.optional(Schema.NullOr(Schema.String)),
});

const GraphitePlayer = Schema.Struct({
  playerId: Schema.String,
  positions: Schema.optional(Schema.NullOr(Schema.Array(GraphitePosition))),
  playerGameStats: Schema.optional(Schema.NullOr(Schema.Array(GraphitePlayerGameStat))),
});

const GraphitePlayerGameLogPayload = Schema.Struct({
  data: Schema.Struct({
    players: Schema.Array(GraphitePlayer),
  }),
});

type StatColumn = {
  readonly statId: string;
  readonly label: string;
};

const nhlGoalieColumns: ReadonlyArray<StatColumn> = [
  { statId: "GAMES_STARTED_GOALTENDING", label: "GS" },
  { statId: "WINS", label: "W" },
  { statId: "LOSSES", label: "L" },
  { statId: "OT_LOSSES", label: "OTL" },
  { statId: "GOALS_AGAINST", label: "GA" },
  { statId: "SHOTS_AGAINST", label: "SA" },
  { statId: "SAVES", label: "SV" },
  { statId: "SAVE_PERCENTAGE", label: "SV%" },
  { statId: "GOALS_AGAINST_AVERAGE", label: "GAA" },
  { statId: "SHUTOUTS", label: "SO" },
  { statId: "TIME_ON_ICE", label: "TOI" },
];

const nhlSkaterColumns: ReadonlyArray<StatColumn> = [
  { statId: "GOALS", label: "G" },
  { statId: "ASSISTS", label: "A" },
  { statId: "POINTS", label: "Pts" },
  { statId: "PLUS_MINUS", label: "+/-" },
  { statId: "PENALTY_MINUTES", label: "PIM" },
  { statId: "POWER_PLAY_GOALS", label: "PPG" },
  { statId: "POWER_PLAY_POINTS", label: "PPP" },
  { statId: "SHORT_HANDED_POINTS", label: "SHP" },
  { statId: "GAME_WINNING_GOALS", label: "GWG" },
  { statId: "SHOTS", label: "SOG" },
  { statId: "HITS", label: "Hits" },
  { statId: "BLOCKS", label: "Blk" },
  { statId: "FACEOFF_WINS", label: "FOW" },
  { statId: "TIME_ON_ICE", label: "TOI" },
];

const nflQuarterbackColumns: ReadonlyArray<StatColumn> = [
  { statId: "PASSING_COMPLETIONS", label: "Comp" },
  { statId: "PASSING_ATTEMPTS", label: "Att" },
  { statId: "PASSING_YARDS", label: "Pass Yds" },
  { statId: "PASSING_TOUCHDOWNS", label: "Pass TD" },
  { statId: "PASSING_INTERCEPTIONS", label: "Int" },
  { statId: "RUSHING_ATTEMPTS", label: "Rush Att" },
  { statId: "RUSHING_YARDS", label: "Rush Yds" },
  { statId: "RUSHING_TOUCHDOWNS", label: "Rush TD" },
  { statId: "FUMBLES_LOST", label: "FumL" },
];

const nflSkillColumns: ReadonlyArray<StatColumn> = [
  { statId: "RUSHING_ATTEMPTS", label: "Rush Att" },
  { statId: "RUSHING_YARDS", label: "Rush Yds" },
  { statId: "RUSHING_TOUCHDOWNS", label: "Rush TD" },
  { statId: "RECEPTIONS", label: "Rec" },
  { statId: "TARGETS", label: "Tgt" },
  { statId: "RECEIVING_YARDS", label: "Rec Yds" },
  { statId: "RECEIVING_TOUCHDOWNS", label: "Rec TD" },
  { statId: "FUMBLES_LOST", label: "FumL" },
];

export function decodeGraphitePlayerGameLog(
  payload: unknown,
  options: { readonly sport: "nfl" | "nhl" | "nba" | "mlb"; readonly season?: number | undefined },
): Effect.Effect<YahooPlayerGameLog, YahooParseError> {
  return Effect.gen(function* () {
    const decoded = yield* decodePayload(
      GraphitePlayerGameLogPayload,
      payload,
      "read_graphite_player_game_log",
    );
    const player = decoded.data.players[0];
    const allGames = player?.playerGameStats ?? [];
    const regularSeasonGames = EffectArray.filter(
      allGames,
      (entry) =>
        entry.seasonPhase === undefined ||
        entry.seasonPhase === null ||
        entry.seasonPhase === "REGULAR_SEASON",
    );
    const targetSeason =
      options.season ??
      EffectArray.reduce(regularSeasonGames, 0, (max, entry) =>
        typeof entry.season === "number" && entry.season > max ? entry.season : max,
      );
    const seasonGames = EffectArray.filter(
      regularSeasonGames,
      (entry) => targetSeason === 0 || entry.season === targetSeason,
    );
    const playedGames = EffectArray.filter(
      seasonGames,
      (entry) =>
        entry.game?.isFinal === true ||
        entry.stats.some((stat) => stat.value !== null && !stat.statId.startsWith("GAMES_")),
    );
    const positions = EffectArray.flatMap(player?.positions ?? [], (pos) =>
      typeof pos.abbreviation === "string" && pos.abbreviation.trim() !== ""
        ? [pos.abbreviation.trim().toUpperCase()]
        : [],
    );
    const columns = selectColumns(options.sport, positions, playedGames);
    const includeWeek = options.sport === "nfl";
    const headers: Array<{ readonly value: string; readonly format: string | undefined }> = [
      ...(includeWeek ? [{ value: "Wk", format: "HEADER" }] : []),
      { value: "Date", format: "HEADER" },
      { value: "Opp", format: "HEADER" },
      { value: "Result", format: "HEADER" },
      ...EffectArray.map(columns, (column) => ({ value: column.label, format: "HEADER" })),
    ];
    const games = EffectArray.map(playedGames, (entry, index) => {
      const date = normalizeDate(entry.date);
      const opponent = normalizeOpponent(entry);
      const result = nonEmpty(entry.game?.displayResult) ?? "—";
      const statsById = new Map<string, string>();
      for (const stat of entry.stats) {
        if (stat.value !== null) {
          statsById.set(stat.statId, stat.value);
        }
      }
      const cells: Array<{ readonly value: string; readonly format: string | undefined }> = [
        ...(includeWeek
          ? [{ value: typeof entry.week === "number" ? String(entry.week) : "—", format: "PLAIN" }]
          : []),
        { value: date ?? "—", format: "BOLD" },
        { value: opponent.display, format: "PLAIN" },
        { value: result, format: "PLAIN" },
        ...EffectArray.map(columns, (column) => ({
          value: statsById.get(column.statId) ?? "—",
          format: "PLAIN",
        })),
      ];
      return {
        id: `${player?.playerId ?? "player"}:${date ?? String(index)}`,
        date,
        opponentAbbr: opponent.abbr,
        cells,
      };
    });
    return {
      headers,
      games,
      legend: undefined,
    };
  });
}

function selectColumns(
  sport: "nfl" | "nhl" | "nba" | "mlb",
  positions: ReadonlyArray<string>,
  games: ReadonlyArray<typeof GraphitePlayerGameStat.Type>,
): ReadonlyArray<StatColumn> {
  if (sport === "nhl") {
    return positions.includes("G") ? nhlGoalieColumns : nhlSkaterColumns;
  }
  if (sport === "nfl") {
    if (positions.includes("QB")) {
      return nflQuarterbackColumns;
    }
    if (positions.some((pos) => pos === "RB" || pos === "WR" || pos === "TE" || pos === "FB")) {
      return nflSkillColumns;
    }
  }
  const discovered = new Map<string, string>();
  for (const game of games) {
    for (const stat of game.stats) {
      if (
        stat.value !== null &&
        !stat.statId.startsWith("GAMES_") &&
        !discovered.has(stat.statId) &&
        discovered.size < 14
      ) {
        const label =
          nonEmpty(stat.statType?.abbreviation) ??
          nonEmpty(stat.statType?.displayName) ??
          stat.statId;
        discovered.set(stat.statId, label);
      }
    }
  }
  return [...discovered.entries()].map(([statId, label]) => ({ statId, label }));
}

function normalizeDate(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const match = /^(\d{4}-\d{2}-\d{2})/u.exec(value.trim());
  return match?.[1];
}

function normalizeOpponent(entry: typeof GraphitePlayerGameStat.Type): {
  readonly abbr: string | undefined;
  readonly display: string;
} {
  const abbr = nonEmpty(entry.game?.opposingTeam?.abbreviation);
  if (abbr === undefined) {
    return { abbr: undefined, display: "—" };
  }
  const isAway =
    typeof entry.teamId === "string" &&
    typeof entry.game?.awayTeamId === "string" &&
    entry.teamId === entry.game.awayTeamId;
  return {
    abbr,
    display: isAway ? `@${abbr}` : abbr,
  };
}

function nonEmpty(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}
