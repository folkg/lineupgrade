import { Effect, Schema } from "effect";

import type { TeamSummaryView } from "#contracts/connections/teamContract.ts";
import { teamsBySportThenName } from "#ui/pages/teams/teamHelpers.ts";

const storageKey = "lineupgrade:teams-layout:v1";

const CachedTeamLayoutSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  league: Schema.Literals(["nfl", "nhl", "mlb", "nba"]),
  leagueName: Schema.optional(Schema.String),
  sport: Schema.Literals(["football", "hockey", "baseball", "basketball"]),
  season: Schema.Number,
  provider: Schema.String,
  scoringFormat: Schema.optional(
    Schema.Literals([
      "head_to_head_categories",
      "head_to_head_points",
      "rotisserie",
      "points",
      "unknown",
    ]),
  ),
  connectionStatus: Schema.Literals(["linking", "ready", "reconnect-required", "disconnected"]),
});

const CachedTeamLayoutListSchema = Schema.Array(CachedTeamLayoutSchema);

export type CachedTeamLayout = typeof CachedTeamLayoutSchema.Type;

let lastSerialized: string | undefined;

function getStorage(): Storage | undefined {
  if (typeof window === "undefined" || typeof localStorage === "undefined") {
    return undefined;
  }
  return localStorage;
}

function toCachedTeamLayout(
  teams: ReadonlyArray<TeamSummaryView>,
): ReadonlyArray<CachedTeamLayout> {
  return teamsBySportThenName(teams).map((summary) => ({
    id: summary.team.id,
    name: summary.team.name,
    league: summary.team.league,
    ...(summary.team.leagueName === undefined ? {} : { leagueName: summary.team.leagueName }),
    sport: summary.team.sport,
    season: summary.team.season,
    provider: summary.team.provider,
    ...(summary.team.scoringFormat === undefined
      ? {}
      : { scoringFormat: summary.team.scoringFormat }),
    connectionStatus: summary.connectionStatus,
  }));
}

export function readCachedTeamLayout(): ReadonlyArray<CachedTeamLayout> {
  const storage = getStorage();
  if (storage === undefined) {
    return [];
  }
  try {
    const raw = storage.getItem(storageKey);
    if (raw === null) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    const decoded = Effect.runSync(
      Schema.decodeUnknownEffect(CachedTeamLayoutListSchema)(parsed).pipe(
        Effect.catch(() => Effect.succeed([] as ReadonlyArray<CachedTeamLayout>)),
      ),
    );
    return decoded;
  } catch {
    return [];
  }
}

export function writeCachedTeamLayout(teams: ReadonlyArray<TeamSummaryView>): void {
  const storage = getStorage();
  if (storage === undefined) {
    return;
  }
  const serialized = JSON.stringify(toCachedTeamLayout(teams));
  if (serialized === lastSerialized) {
    return;
  }
  try {
    storage.setItem(storageKey, serialized);
    lastSerialized = serialized;
  } catch {
    return;
  }
}

export function clearCachedTeamLayout(): void {
  lastSerialized = undefined;
  const storage = getStorage();
  if (storage === undefined) {
    return;
  }
  try {
    storage.removeItem(storageKey);
  } catch {
    return;
  }
}
