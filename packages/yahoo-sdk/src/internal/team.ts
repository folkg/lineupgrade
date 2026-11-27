import { Effect, Schema, SchemaTransformation } from "effect";
import { Array as EffectArray } from "effect";
import { Option as EffectOption } from "effect";

import {
  Flag,
  IntFromStringOrNumber,
  NumberFromStringOrNumber,
  decodePayload,
  isReadonlyArray,
  optionalNonEmpty,
} from "#yahoo/decode.ts";
import { Unauthorized, YahooParseError } from "#yahoo/errors.ts";
import { YahooDate, YahooGameKey } from "#yahoo/keys.ts";
import type { YahooLeagueKey, YahooTeamKey } from "#yahoo/keys.ts";

import { decodeLeagueSettings } from "./league.ts";
import type { YahooLeagueSettings } from "./league.ts";
import { StandingsTeamPayload, standingOf } from "./standings.ts";
import type { YahooStanding } from "./standings.ts";

export function decodeSession(
  payload: unknown,
): Effect.Effect<void, YahooParseError | Unauthorized> {
  return Effect.gen(function* () {
    const decoded = yield* decodePayload(SessionPayload, payload, "validate_session");
    if (decoded.users.length === 0) {
      return yield* new Unauthorized({
        message:
          "Yahoo did not return a signed-in user for this session. Sign in again through the hosted browser.",
        structured: false,
      });
    }
  });
}

export function decodeLeagueTeams(
  payload: unknown,
  requestedLeagueKey: YahooLeagueKey,
): Effect.Effect<ReadonlyArray<YahooLeagueTeam>, YahooParseError> {
  return Effect.gen(function* () {
    const decoded = yield* decodePayload(LeagueTeamsPayload, payload, "read_league_teams");
    if (
      decoded.league.league_key !== requestedLeagueKey ||
      EffectArray.some(
        decoded.league.teams,
        (team) => team.team_key.slice(0, team.team_key.lastIndexOf(".t.")) !== requestedLeagueKey,
      )
    ) {
      return yield* new YahooParseError({
        operation: "read_league_teams",
        field: "league.teams.team_key",
      });
    }
    return EffectArray.map(decoded.league.teams, teamOf);
  });
}

export function decodeTeamGamesPlayed(
  payload: unknown,
  requestedLeagueKey: YahooLeagueKey,
  requestedTeamKey: YahooTeamKey,
): Effect.Effect<ReadonlyArray<YahooGamesPlayed>, YahooParseError> {
  return Effect.gen(function* () {
    const decoded = yield* decodePayload(TeamGamesPlayedPayload, payload, "read_team_games_played");
    if (decoded.league.league_key !== requestedLeagueKey) {
      return yield* new YahooParseError({
        operation: "read_team_games_played",
        field: "league.league_key",
      });
    }
    const team = EffectOption.getOrUndefined(
      EffectArray.findFirst(decoded.league.teams, (entry) => entry.team_key === requestedTeamKey),
    );
    if (team === undefined || team.games_played === undefined) {
      return yield* new YahooParseError({
        operation: "read_team_games_played",
        field: "team.games_played",
      });
    }
    return gamesPlayedOf(team.games_played) ?? [];
  });
}

export function gamesPlayedOf(
  value: GamesPlayedGroup | ReadonlyArray<GamesPlayedGroup> | undefined,
): ReadonlyArray<YahooGamesPlayed> | undefined {
  if (value === undefined) {
    return undefined;
  }
  const groups = isReadonlyArray(value) ? value : [value];
  const played = EffectArray.flatMap(groups, (group) => {
    const detail = group.games_played_by_position_type;
    if (detail === undefined) {
      return [];
    }
    return [
      {
        positionType: detail.position_type,
        positions: EffectArray.map(
          isReadonlyArray(detail.games_played)
            ? detail.games_played
            : detail.games_played === undefined
              ? []
              : [detail.games_played],
          ({ games_played_by_position }) => ({
            position: games_played_by_position.position,
            played: games_played_by_position.games_played.played,
            max: games_played_by_position.games_played.max,
            projected: games_played_by_position.games_played.projected,
          }),
        ),
        ...(detail.innings_pitched === undefined ? {} : { inningsPitched: detail.innings_pitched }),
      },
    ];
  });
  return played.length === 0 ? undefined : played;
}

function teamOf(team: typeof TeamPayload.Type): YahooLeagueTeam {
  return {
    teamKey: team.team_key,
    leagueKey: team.team_key.slice(0, team.team_key.lastIndexOf(".t.")),
    name: team.name,
    url: team.url,
    isOwnedByCurrentLogin: team.is_owned_by_current_login,
    managers: EffectArray.map(team.managers ?? [], ({ manager }) => ({
      managerId: manager.manager_id,
      nickname: optionalNonEmpty(manager.nickname),
      isCurrentLogin: manager.is_current_login,
    })),
    teamLogos: EffectArray.map(team.team_logos ?? [], ({ team_logo }) => ({
      size: optionalNonEmpty(team_logo.size),
      url: team_logo.url,
    })),
    numberOfMoves: team.number_of_moves,
    rosterAdds: team.roster_adds === undefined ? undefined : acquisitionOf(team.roster_adds),
    faabBalance: team.faab_balance,
    standings:
      team.team_standings === undefined &&
      team.team_points === undefined &&
      team.team_stats === undefined
        ? undefined
        : standingOf(team),
  };
}

function acquisitionOf(acquisition: typeof AcquisitionPayload.Type): YahooAcquisitionUsage {
  return acquisition.coverage_type === "week"
    ? {
        coverage: { type: "week", week: acquisition.coverage_value },
        value: acquisition.value,
      }
    : {
        coverage: { type: "date", date: acquisition.coverage_value },
        value: acquisition.value,
      };
}

export type YahooLeagueTeam = {
  readonly teamKey: string;
  readonly leagueKey: string;
  readonly name: string;
  readonly url?: string;
  readonly isOwnedByCurrentLogin?: boolean;
  readonly managers: ReadonlyArray<YahooManager>;
  readonly teamLogos: ReadonlyArray<YahooTeamLogo>;
  readonly numberOfMoves?: number;
  readonly rosterAdds?: YahooAcquisitionUsage;
  readonly faabBalance?: number;
  readonly standings?: YahooTeamStandings;
};

export type YahooTeamStandings = YahooStanding;

export type YahooGamesPlayed = {
  readonly positionType: string;
  readonly positions: ReadonlyArray<{
    readonly position: string;
    readonly played: number;
    readonly max: number;
    readonly projected: number;
  }>;
  readonly inningsPitched?: {
    readonly pitched: string | number;
    readonly max: string | number;
    readonly projected: string | number;
  };
};

type GamesPlayedGroup = {
  readonly games_played_by_position_type?: typeof GamesPlayedDetailPayload.Type | undefined;
};

export type YahooDiscoveredTeam = YahooLeagueTeam & {
  readonly gameKey: YahooGameKey;
  readonly season: number;
};

export type YahooManager = {
  readonly managerId?: number;
  readonly nickname?: string;
  readonly isCurrentLogin?: boolean;
};

export type YahooTeamLogo = {
  readonly size?: string;
  readonly url: string;
};

export type YahooAcquisitionUsage = {
  readonly coverage:
    | { readonly type: "week"; readonly week: number }
    | { readonly type: "date"; readonly date: string };
  readonly value: number;
};

const Season = Schema.Union([Schema.String, Schema.Finite]).pipe(
  Schema.decodeTo(
    Schema.Int.check(Schema.isGreaterThan(1900)),
    SchemaTransformation.transform({
      decode: (value) => (typeof value === "number" ? value : Number(value)),
      encode: (value) => value,
    }),
  ),
);

const SessionPayload = Schema.Struct({
  users: Schema.Array(
    Schema.Struct({
      guid: Schema.Union([Schema.String, Schema.Finite]),
    }),
  ),
});

const AcquisitionPayload = Schema.Union([
  Schema.Struct({
    coverage_type: Schema.Literal("week"),
    coverage_value: IntFromStringOrNumber,
    value: NumberFromStringOrNumber,
  }),
  Schema.Struct({
    coverage_type: Schema.Literal("date"),
    coverage_value: YahooDate,
    value: NumberFromStringOrNumber,
  }),
]);

const TeamPayload = Schema.Struct({
  ...StandingsTeamPayload.fields,
  team_key: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9]+\.l\.[0-9]+\.t\.[0-9]+$/u))),
  name: Schema.NonEmptyString,
  url: Schema.optional(Schema.String.pipe(Schema.check(Schema.isPattern(/^https:\/\/[^\s]+$/u)))),
  is_owned_by_current_login: Schema.optional(Flag),
  team_logos: Schema.optional(
    Schema.Array(
      Schema.Struct({
        team_logo: Schema.Struct({
          size: Schema.optional(Schema.String),
          url: Schema.String,
        }),
      }),
    ),
  ),
  managers: Schema.optional(
    Schema.Array(
      Schema.Struct({
        manager: Schema.Struct({
          manager_id: Schema.optional(IntFromStringOrNumber),
          nickname: Schema.optional(Schema.String),
          is_current_login: Schema.optional(Flag),
        }),
      }),
    ),
  ),
  number_of_moves: Schema.optional(IntFromStringOrNumber),
  roster_adds: Schema.optional(AcquisitionPayload),
  faab_balance: Schema.optional(IntFromStringOrNumber),
});

const LeagueTeamsPayload = Schema.Struct({
  league: Schema.Struct({
    league_key: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9]+\.l\.[0-9]+$/u))),
    teams: Schema.Array(TeamPayload),
  }),
});

const GamesPlayedPositionPayload = Schema.Struct({
  games_played_by_position: Schema.Struct({
    position: Schema.String,
    games_played: Schema.Struct({
      played: IntFromStringOrNumber,
      max: IntFromStringOrNumber,
      projected: NumberFromStringOrNumber,
    }),
  }),
});

export const GamesPlayedDetailPayload = Schema.Struct({
  position_type: Schema.String,
  games_played: Schema.optional(
    Schema.Union([GamesPlayedPositionPayload, Schema.Array(GamesPlayedPositionPayload)]),
  ),
  innings_pitched: Schema.optional(
    Schema.Struct({
      pitched: Schema.Union([Schema.String, Schema.Finite]),
      max: Schema.Union([Schema.String, Schema.Finite]),
      projected: Schema.Union([Schema.String, Schema.Finite]),
    }),
  ),
});

const TeamGamesPlayedGroupPayload = Schema.Struct({
  games_played_by_position_type: GamesPlayedDetailPayload,
});

const TeamGamesPlayedPayload = Schema.Struct({
  league: Schema.Struct({
    league_key: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9]+\.l\.[0-9]+$/u))),
    teams: Schema.Array(
      Schema.Struct({
        team_key: Schema.String.pipe(
          Schema.check(Schema.isPattern(/^[0-9]+\.l\.[0-9]+\.t\.[0-9]+$/u)),
        ),
        games_played: Schema.optional(
          Schema.Union([Schema.Array(TeamGamesPlayedGroupPayload), TeamGamesPlayedGroupPayload]),
        ),
      }),
    ),
  }),
});

export function decodeDiscoveredLeagues(
  payload: unknown,
  requestedGameKeys: ReadonlyArray<YahooGameKey>,
): Effect.Effect<ReadonlyArray<YahooDiscoveredLeague>, YahooParseError | Unauthorized> {
  return Effect.gen(function* () {
    const decoded = yield* decodePayload(DiscoverPayload, payload, "discover_leagues");
    if (decoded.users.length === 0) {
      return yield* new Unauthorized({
        message:
          "Yahoo did not return a signed-in user for this session. Sign in again through the hosted browser.",
        structured: false,
      });
    }
    const leagues: Array<YahooDiscoveredLeague> = [];
    for (const user of decoded.users) {
      for (const game of user.games) {
        if (!requestedGameKeys.includes(game.code)) {
          return yield* new YahooParseError({
            operation: "discover_leagues",
            field: "games.code",
          });
        }
        for (const entry of game.leagues) {
          const league = "league" in entry ? entry.league : entry;
          const settings = yield* decodeLeagueSettings(
            { league: { ...league, season: game.season } },
            league.league_key,
          );
          leagues.push({
            leagueKey: league.league_key,
            name: league.name,
            gameKey: game.code,
            season: game.season,
            seasonOver: game.is_game_over,
            teamCount: league.num_teams,
            scoringType: optionalNonEmpty(league.scoring_type),
            scoringLabel: optionalNonEmpty(league.scoring_label),
            currentWeek: settings.currentWeek,
            endWeek: settings.endWeek,
            startDate: settings.startDate,
            endDate: settings.endDate,
            weeklyDeadline: league.weekly_deadline,
            maxGamesPlayed: settings.settings.maxGamesPlayed,
            maxInningsPitched: settings.settings.maxInningsPitched,
            settings,
            tradeDraftPicks: settings.settings.canTradeDraftPicks,
            teams: EffectArray.map(league.teams, (team) => ({
              ...teamOf(team),
              gameKey: game.code,
              season: game.season,
            })),
          });
        }
      }
    }
    return leagues;
  });
}

export type YahooDiscoveredLeague = {
  readonly leagueKey: string;
  readonly name: string;
  readonly gameKey: YahooGameKey;
  readonly season: number;
  readonly seasonOver?: boolean;
  readonly teamCount?: number;
  readonly scoringType?: string;
  readonly scoringLabel?: string;
  readonly currentWeek?: number;
  readonly endWeek?: number;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly weeklyDeadline?: string;
  readonly maxGamesPlayed?: number;
  readonly maxInningsPitched?: number;
  readonly settings: YahooLeagueSettings;
  readonly tradeDraftPicks?: boolean;
  readonly teams: ReadonlyArray<YahooDiscoveredTeam>;
};

const DiscoverLeaguePayload = Schema.Struct({
  league_key: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9]+\.l\.[0-9]+$/u))),
  name: Schema.NonEmptyString,
  url: Schema.String,
  num_teams: IntFromStringOrNumber,
  scoring_type: Schema.NonEmptyString,
  scoring_label: Schema.optional(Schema.String),
  weekly_deadline: Schema.optional(Schema.String),
  current_week: Schema.optional(IntFromStringOrNumber),
  start_week: Schema.optional(IntFromStringOrNumber),
  end_week: Schema.optional(IntFromStringOrNumber),
  start_date: Schema.optional(YahooDate),
  end_date: Schema.optional(YahooDate),
  settings: Schema.Unknown,
  teams: Schema.Array(TeamPayload),
});

const DiscoverLeagueEntry = Schema.Union([
  Schema.Struct({ league: DiscoverLeaguePayload }),
  DiscoverLeaguePayload,
]);

const DiscoverGamePayload = Schema.Struct({
  code: YahooGameKey,
  season: Season,
  is_game_over: Schema.optional(Flag),
  leagues: Schema.Array(DiscoverLeagueEntry),
});

const DiscoverPayload = Schema.Struct({
  users: Schema.Array(
    Schema.Struct({
      games: Schema.Array(DiscoverGamePayload),
    }),
  ),
});
