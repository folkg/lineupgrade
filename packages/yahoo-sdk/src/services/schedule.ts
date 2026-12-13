import * as Schema from "effect/Schema";

import * as API from "#yahoo/api.ts";
import type { YahooReadError } from "#yahoo/errors.ts";
import { decodeGraphitePlayerGameLog } from "#yahoo/internal/graphiteGameLog.ts";
import type { YahooPlayerGameLog } from "#yahoo/internal/mobile.ts";
import { decodeScheduleByDate, decodeScoreboardGame } from "#yahoo/internal/schedule.ts";
import type { YahooScheduleGame, YahooScoreboardGame } from "#yahoo/internal/schedule.ts";
import { YahooDate, YahooGameKey } from "#yahoo/keys.ts";

const TimeZone = Schema.NonEmptyString;

export const ByDateRequest = Schema.Struct({
  sport: YahooGameKey,
  date: YahooDate,
  timeZone: TimeZone,
});
export type ByDateRequest = typeof ByDateRequest.Type;

export type ByDateResponse = ReadonlyArray<YahooScheduleGame>;

export const byDate: API.OperationMethod<
  ByDateRequest,
  ByDateResponse,
  YahooReadError,
  API.YahooOpContext
> = API.makeRead({
  name: "read_schedule_by_date",
  input: ByDateRequest,
  output: Schema.Unknown,
  request: (input) => ({
    host: "graphite",
    method: "GET",
    format: "none",
    path: "/v1/query/shangrila/leagueGameIdsByDate",
    query: {
      lang: "en-US",
      region: "US",
      tz: input.timeZone,
      ysp_platform: "next-app-sports",
      leagues: input.sport,
      dates: input.date,
      season: input.date.slice(0, 4),
    },
  }),
  decode: (payload) => decodeScheduleByDate(payload),
});

export const GameRequest = Schema.Struct({
  gameId: Schema.NonEmptyString,
  season: Schema.Int.check(Schema.isGreaterThan(1900)),
  timeZone: TimeZone,
});
export type GameRequest = typeof GameRequest.Type;

export type GameResponse = ReadonlyArray<YahooScoreboardGame>;

export const game: API.OperationMethod<
  GameRequest,
  GameResponse,
  YahooReadError,
  API.YahooOpContext
> = API.makeRead({
  name: "read_scoreboard_game",
  input: GameRequest,
  output: Schema.Unknown,
  request: (input) => ({
    host: "graphite",
    method: "GET",
    format: "none",
    path: "/v1/query/shangrila/scoreboardGame",
    query: {
      lang: "en-US",
      region: "US",
      tz: input.timeZone,
      ysp_platform: "next-app-sports",
      gameId: input.gameId,
      season: String(input.season),
    },
  }),
  decode: (payload) => decodeScoreboardGame(payload),
});

export const PlayerGameLogRequest = Schema.Struct({
  sport: YahooGameKey,
  playerId: Schema.String.pipe(Schema.check(Schema.isPattern(/^(?:nfl|nhl|nba|mlb)\.p\.[0-9]+$/u))),
  season: Schema.optional(Schema.Int.check(Schema.isGreaterThan(1900))),
});
export type PlayerGameLogRequest = typeof PlayerGameLogRequest.Type;

export const playerGameLog: API.OperationMethod<
  PlayerGameLogRequest,
  YahooPlayerGameLog,
  YahooReadError,
  API.YahooOpContext
> = API.makeRead({
  name: "read_graphite_player_game_log",
  input: PlayerGameLogRequest,
  output: Schema.Unknown,
  request: (input) => ({
    host: "graphite",
    method: "GET",
    format: "none",
    path: "/v1/query/shangrila/playerGameLog",
    query: {
      lang: "en-US",
      region: "US",
      playerId: input.playerId,
      ...(input.season === undefined ? {} : { season: String(input.season) }),
    },
  }),
  decode: (payload, input) =>
    decodeGraphitePlayerGameLog(payload, {
      sport: input.sport,
      season: input.season,
    }),
});
