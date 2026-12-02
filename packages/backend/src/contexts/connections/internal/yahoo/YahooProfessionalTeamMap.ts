import { Layer } from "effect";

import type { FantasyLeague } from "#contexts/connections/FantasyTeam.ts";
import { ProfessionalTeamKeyResolver } from "#contexts/connections/internal/ProfessionalTeamMap.ts";

const yahooHockeyTeamKeys = new Map<string, string>([
  ["6", "nhl.t.1"],
  ["7", "nhl.t.2"],
  ["20", "nhl.t.3"],
  ["16", "nhl.t.4"],
  ["17", "nhl.t.5"],
  ["22", "nhl.t.6"],
  ["12", "nhl.t.7"],
  ["26", "nhl.t.8"],
  ["25", "nhl.t.9"],
  ["8", "nhl.t.10"],
  ["1", "nhl.t.11"],
  ["2", "nhl.t.12"],
  ["3", "nhl.t.13"],
  ["9", "nhl.t.14"],
  ["4", "nhl.t.15"],
  ["5", "nhl.t.16"],
  ["21", "nhl.t.17"],
  ["28", "nhl.t.18"],
  ["19", "nhl.t.19"],
  ["14", "nhl.t.20"],
  ["10", "nhl.t.21"],
  ["23", "nhl.t.22"],
  ["15", "nhl.t.23"],
  ["24", "nhl.t.25"],
  ["13", "nhl.t.26"],
  ["18", "nhl.t.27"],
  ["52", "nhl.t.28"],
  ["29", "nhl.t.29"],
  ["30", "nhl.t.30"],
  ["54", "nhl.t.58"],
  ["55", "nhl.t.59"],
  ["68", "nhl.t.60"],
]);

function yahooProfessionalTeamKey(input: {
  readonly league: FantasyLeague;
  readonly sourceIdentifier: string;
}): string | undefined {
  return input.league === "nhl" ? yahooHockeyTeamKeys.get(input.sourceIdentifier) : undefined;
}

export const YahooProfessionalTeamKeyResolverLayer = Layer.succeed(ProfessionalTeamKeyResolver)(
  yahooProfessionalTeamKey,
);
