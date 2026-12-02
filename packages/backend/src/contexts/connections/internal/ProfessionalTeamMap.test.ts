import { readFileSync } from "node:fs";

import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { Schema } from "effect";
import { Array as EffectArray } from "effect";
import { Option as EffectOption } from "effect";

import {
  hockeyProfessionalTeams,
  matchProfessionalTeam,
  ProfessionalTeamKeyResolver,
} from "./ProfessionalTeamMap.ts";
import { YahooProfessionalTeamKeyResolverLayer } from "./yahoo/YahooProfessionalTeamMap.ts";

const yahooProfessionalTeamKey = Effect.runSync(
  Effect.provide(ProfessionalTeamKeyResolver, YahooProfessionalTeamKeyResolverLayer),
);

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

const LeagueClub = Schema.Struct({
  id: Schema.Int,
  abbrev: Schema.NonEmptyString,
  placeName: Schema.Struct({ default: Schema.NonEmptyString }),
  commonName: Schema.optional(Schema.Struct({ default: Schema.NonEmptyString })),
});

const ProviderTeamRead = Effect.runSync(
  Schema.decodeUnknownEffect(
    Schema.Struct({
      read: Schema.Struct({
        url: Schema.NonEmptyString,
        observedAt: Schema.DateTimeUtcFromString,
      }),
      teams: Schema.Array(
        Schema.Struct({
          providerTeamKey: Schema.NonEmptyString,
          abbreviation: Schema.NonEmptyString,
          displayName: Schema.NonEmptyString,
        }),
      ),
    }),
  )(fixture("fixtures/provider-hockey-teams.json")),
);

const LeagueWeek = Effect.runSync(
  Schema.decodeUnknownEffect(
    Schema.Struct({
      gameWeek: Schema.Array(
        Schema.Struct({
          games: Schema.Array(Schema.Struct({ homeTeam: LeagueClub, awayTeam: LeagueClub })),
        }),
      ),
    }),
  )(fixture("game-sources/nhl/fixtures/league-week.json")),
);

const providerTeams = new Map(
  EffectArray.map(ProviderTeamRead.teams, (team) => [team.providerTeamKey, team]),
);
const leagueClubs = new Map(
  EffectArray.map(
    EffectArray.flatMap(LeagueWeek.gameWeek, (day) => {
      const flatMapped1 = EffectArray.flatMap(day.games, (game) => {
        const flatMapped1 = [game.homeTeam, game.awayTeam];
        return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
      });
      return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
    }),
    (club) => [String(club.id), club] as const,
  ),
);

it("covers every club of the league once, with one provider key and one league identifier each", () => {
  assert.strictEqual(hockeyProfessionalTeams.length, 32);
  assert.strictEqual(leagueClubs.size, 32);
  assert.isTrue(EffectArray.every(hockeyProfessionalTeams, (entry) => entry.league === "nhl"));
  const yahooKeys = EffectArray.map(hockeyProfessionalTeams, (entry) =>
    yahooProfessionalTeamKey({ league: entry.league, sourceIdentifier: entry.sourceIdentifier }),
  );
  assert.isTrue(EffectArray.every(yahooKeys, (key) => key !== undefined));
  assert.strictEqual(new Set(yahooKeys).size, hockeyProfessionalTeams.length);
  assert.strictEqual(
    new Set(EffectArray.map(hockeyProfessionalTeams, (entry) => entry.sourceIdentifier)).size,
    hockeyProfessionalTeams.length,
  );
  assert.deepStrictEqual(
    EffectArray.map(hockeyProfessionalTeams, (entry) => entry.sourceIdentifier).sort(),
    [...leagueClubs.keys()].sort(),
  );
});

it("pairs every club with the provider's own team key as the provider pool read published it", () => {
  assert.strictEqual(ProviderTeamRead.teams.length, hockeyProfessionalTeams.length);
  assert.strictEqual(providerTeams.size, hockeyProfessionalTeams.length);

  for (const entry of hockeyProfessionalTeams) {
    const providerTeamKey = yahooProfessionalTeamKey({
      league: entry.league,
      sourceIdentifier: entry.sourceIdentifier,
    });
    assert.isDefined(providerTeamKey, `${entry.sourceIdentifier} has no Yahoo team key`);
    const published = providerTeams.get(providerTeamKey);
    assert.isDefined(published, `${providerTeamKey} is not in the provider read`);
    assert.strictEqual(
      plain(published.displayName),
      plain(entry.displayName),
      `${providerTeamKey} names a different club in the two reads`,
    );
  }
});

it("names every club as the league's own week read published it", () => {
  for (const entry of hockeyProfessionalTeams) {
    const club = leagueClubs.get(entry.sourceIdentifier);
    assert.isDefined(club, `league identifier ${entry.sourceIdentifier} is in no game`);
    assert.strictEqual(club.abbrev, entry.sourceAbbreviation);
    assert.strictEqual(clubName(club), entry.displayName);
  }
});

it("spells four abbreviations differently from the league, which an abbreviation join would miss", () => {
  const differently = optionalArrayValue(
    EffectArray.map(hockeyProfessionalTeams, (entry) => {
      const providerTeamKey =
        yahooProfessionalTeamKey({
          league: entry.league,
          sourceIdentifier: entry.sourceIdentifier,
        }) ?? "";
      return [entry.sourceAbbreviation, providerTeams.get(providerTeamKey)?.abbreviation ?? ""];
    }),
    (value) => EffectArray.filter(value, ([league, provider]) => league !== provider),
  );

  assert.deepStrictEqual(differently, [
    ["LAK", "LA"],
    ["NJD", "NJ"],
    ["SJS", "SJ"],
    ["TBL", "TB"],
  ]);
});

it("matches a club by its league identifier and refuses a pair the recorded read no longer names", () => {
  const toronto = EffectOption.getOrUndefined(
    EffectArray.findFirst(hockeyProfessionalTeams, (entry) => entry.sourceAbbreviation === "TOR"),
  );
  assert.isDefined(toronto);
  const club = leagueClubs.get(toronto.sourceIdentifier);
  assert.isDefined(club);
  const observed = {
    league: "nhl" as const,
    identifier: toronto.sourceIdentifier,
    abbreviation: club.abbrev,
    name: clubName(club),
    resolveProviderTeamKey: yahooProfessionalTeamKey,
  };

  assert.deepStrictEqual(matchProfessionalTeam(observed), {
    kind: "mapped",
    providerTeamKey: "nhl.t.21",
  });
  assert.deepStrictEqual(matchProfessionalTeam({ ...observed, identifier: "999" }), {
    kind: "not_mapped",
  });
  assert.deepStrictEqual(matchProfessionalTeam({ ...observed, league: "nfl" }), {
    kind: "not_mapped",
  });
  assert.deepStrictEqual(matchProfessionalTeam({ ...observed, name: "Another Club" }), {
    kind: "disagrees",
  });
});

function clubName(club: typeof LeagueClub.Type): string {
  const common = club.commonName?.default;
  return common === undefined ? club.placeName.default : `${club.placeName.default} ${common}`;
}

function plain(value: string): string {
  return value.normalize("NFD").replaceAll(/\p{Diacritic}/gu, "");
}

function fixture(name: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), "utf8"));
  return parsed;
}
