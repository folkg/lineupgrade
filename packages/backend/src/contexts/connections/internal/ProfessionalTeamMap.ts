import { Array as EffectArray, Context, Option as EffectOption } from "effect";

import type { FantasyLeague } from "#contexts/connections/FantasyTeam.ts";

export type ResolveProviderTeamKey = (input: {
  readonly league: FantasyLeague;
  readonly sourceIdentifier: string;
}) => string | undefined;

export class ProfessionalTeamKeyResolver extends Context.Service<
  ProfessionalTeamKeyResolver,
  ResolveProviderTeamKey
>()(
  "@lineupgrade/backend/contexts/connections/internal/ProfessionalTeamMap/ProfessionalTeamKeyResolver",
) {}

export const hockeyProfessionalTeams: ReadonlyArray<ProfessionalTeamIdentity> = [
  { league: "nhl", sourceIdentifier: "6", sourceAbbreviation: "BOS", displayName: "Boston Bruins" },
  {
    league: "nhl",
    sourceIdentifier: "7",
    sourceAbbreviation: "BUF",
    displayName: "Buffalo Sabres",
  },
  {
    league: "nhl",
    sourceIdentifier: "20",
    sourceAbbreviation: "CGY",
    displayName: "Calgary Flames",
  },
  {
    league: "nhl",
    sourceIdentifier: "16",
    sourceAbbreviation: "CHI",
    displayName: "Chicago Blackhawks",
  },
  {
    league: "nhl",
    sourceIdentifier: "17",
    sourceAbbreviation: "DET",
    displayName: "Detroit Red Wings",
  },
  {
    league: "nhl",
    sourceIdentifier: "22",
    sourceAbbreviation: "EDM",
    displayName: "Edmonton Oilers",
  },
  {
    league: "nhl",
    sourceIdentifier: "12",
    sourceAbbreviation: "CAR",
    displayName: "Carolina Hurricanes",
  },
  {
    league: "nhl",
    sourceIdentifier: "26",
    sourceAbbreviation: "LAK",
    displayName: "Los Angeles Kings",
  },
  { league: "nhl", sourceIdentifier: "25", sourceAbbreviation: "DAL", displayName: "Dallas Stars" },
  {
    league: "nhl",
    sourceIdentifier: "8",
    sourceAbbreviation: "MTL",
    displayName: "Montréal Canadiens",
  },
  {
    league: "nhl",
    sourceIdentifier: "1",
    sourceAbbreviation: "NJD",
    displayName: "New Jersey Devils",
  },
  {
    league: "nhl",
    sourceIdentifier: "2",
    sourceAbbreviation: "NYI",
    displayName: "New York Islanders",
  },
  {
    league: "nhl",
    sourceIdentifier: "3",
    sourceAbbreviation: "NYR",
    displayName: "New York Rangers",
  },
  {
    league: "nhl",
    sourceIdentifier: "9",
    sourceAbbreviation: "OTT",
    displayName: "Ottawa Senators",
  },
  {
    league: "nhl",
    sourceIdentifier: "4",
    sourceAbbreviation: "PHI",
    displayName: "Philadelphia Flyers",
  },
  {
    league: "nhl",
    sourceIdentifier: "5",
    sourceAbbreviation: "PIT",
    displayName: "Pittsburgh Penguins",
  },
  {
    league: "nhl",
    sourceIdentifier: "21",
    sourceAbbreviation: "COL",
    displayName: "Colorado Avalanche",
  },
  {
    league: "nhl",
    sourceIdentifier: "28",
    sourceAbbreviation: "SJS",
    displayName: "San Jose Sharks",
  },
  {
    league: "nhl",
    sourceIdentifier: "19",
    sourceAbbreviation: "STL",
    displayName: "St. Louis Blues",
  },
  {
    league: "nhl",
    sourceIdentifier: "14",
    sourceAbbreviation: "TBL",
    displayName: "Tampa Bay Lightning",
  },
  {
    league: "nhl",
    sourceIdentifier: "10",
    sourceAbbreviation: "TOR",
    displayName: "Toronto Maple Leafs",
  },
  {
    league: "nhl",
    sourceIdentifier: "23",
    sourceAbbreviation: "VAN",
    displayName: "Vancouver Canucks",
  },
  {
    league: "nhl",
    sourceIdentifier: "15",
    sourceAbbreviation: "WSH",
    displayName: "Washington Capitals",
  },
  {
    league: "nhl",
    sourceIdentifier: "24",
    sourceAbbreviation: "ANA",
    displayName: "Anaheim Ducks",
  },
  {
    league: "nhl",
    sourceIdentifier: "13",
    sourceAbbreviation: "FLA",
    displayName: "Florida Panthers",
  },
  {
    league: "nhl",
    sourceIdentifier: "18",
    sourceAbbreviation: "NSH",
    displayName: "Nashville Predators",
  },
  {
    league: "nhl",
    sourceIdentifier: "52",
    sourceAbbreviation: "WPG",
    displayName: "Winnipeg Jets",
  },
  {
    league: "nhl",
    sourceIdentifier: "29",
    sourceAbbreviation: "CBJ",
    displayName: "Columbus Blue Jackets",
  },
  {
    league: "nhl",
    sourceIdentifier: "30",
    sourceAbbreviation: "MIN",
    displayName: "Minnesota Wild",
  },
  {
    league: "nhl",
    sourceIdentifier: "54",
    sourceAbbreviation: "VGK",
    displayName: "Vegas Golden Knights",
  },
  {
    league: "nhl",
    sourceIdentifier: "55",
    sourceAbbreviation: "SEA",
    displayName: "Seattle Kraken",
  },
  { league: "nhl", sourceIdentifier: "68", sourceAbbreviation: "UTA", displayName: "Utah Mammoth" },
];

export function matchProfessionalTeam(input: {
  readonly league: FantasyLeague;
  readonly identifier: string;
  readonly abbreviation: string;
  readonly name: string;
  readonly resolveProviderTeamKey: ResolveProviderTeamKey;
}): ProfessionalTeamMatch {
  const entry = EffectOption.getOrUndefined(
    EffectArray.findFirst(
      hockeyProfessionalTeams,
      (candidate) =>
        candidate.league === input.league && candidate.sourceIdentifier === input.identifier,
    ),
  );
  if (entry === undefined) {
    return { kind: "not_mapped" };
  }
  if (entry.sourceAbbreviation !== input.abbreviation || entry.displayName !== input.name) {
    return { kind: "disagrees" };
  }
  const providerTeamKey = input.resolveProviderTeamKey({
    league: entry.league,
    sourceIdentifier: entry.sourceIdentifier,
  });
  if (providerTeamKey === undefined) {
    return { kind: "not_mapped" };
  }
  return { kind: "mapped", providerTeamKey };
}

type ProfessionalTeamIdentity = {
  readonly league: FantasyLeague;
  readonly sourceIdentifier: string;
  readonly sourceAbbreviation: string;
  readonly displayName: string;
};

export type ProfessionalTeamMatch =
  | { readonly kind: "mapped"; readonly providerTeamKey: string }
  | { readonly kind: "not_mapped" }
  | { readonly kind: "disagrees" };
