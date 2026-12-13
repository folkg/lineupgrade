import { Effect, Schema } from "effect";

import type { TeamSummaryView } from "#contracts/connections/teamContract.ts";
import { teamsBySportThenName } from "#ui/pages/teams/teamHelpers.ts";

const storageKey = "lineupgrade:teams-layout:v1";
const detailCountsStorageKey = "lineupgrade:team-detail-counts:v1";

const CachedTeamDetailCountsSchema = Schema.Struct({
  starterCount: Schema.optional(Schema.Number),
  benchCount: Schema.optional(Schema.Number),
  categoryCount: Schema.optional(Schema.Number),
  hasProjectedPlayers: Schema.optional(Schema.Boolean),
});

const CachedTeamDetailCountsMapSchema = Schema.Record(Schema.String, CachedTeamDetailCountsSchema);

export type CachedTeamDetailCounts = typeof CachedTeamDetailCountsSchema.Type;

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
let lastCountsSerialized: string | undefined;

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
  lastCountsSerialized = undefined;
  const storage = getStorage();
  if (storage === undefined) {
    return;
  }
  try {
    storage.removeItem(storageKey);
    storage.removeItem(detailCountsStorageKey);
  } catch {
    return;
  }
}

function readCachedTeamDetailCountsMap(): Readonly<Record<string, CachedTeamDetailCounts>> {
  const storage = getStorage();
  if (storage === undefined) {
    return {};
  }
  try {
    const raw = storage.getItem(detailCountsStorageKey);
    if (raw === null) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    return Effect.runSync(
      Schema.decodeUnknownEffect(CachedTeamDetailCountsMapSchema)(parsed).pipe(
        Effect.catch(() => Effect.succeed({})),
      ),
    );
  } catch {
    return {};
  }
}

export function readCachedTeamDetailCounts(teamId: string): CachedTeamDetailCounts | undefined {
  return readCachedTeamDetailCountsMap()[teamId];
}

export function writeCachedTeamDetailCounts(teamId: string, counts: CachedTeamDetailCounts): void {
  const storage = getStorage();
  if (storage === undefined) {
    return;
  }
  const existing = readCachedTeamDetailCountsMap();
  const prev = existing[teamId];
  if (
    prev?.starterCount === counts.starterCount &&
    prev?.benchCount === counts.benchCount &&
    prev?.categoryCount === counts.categoryCount &&
    prev?.hasProjectedPlayers === counts.hasProjectedPlayers
  ) {
    return;
  }
  const next = { ...existing, [teamId]: counts };
  const serialized = JSON.stringify(next);
  if (serialized === lastCountsSerialized) {
    return;
  }
  try {
    storage.setItem(detailCountsStorageKey, serialized);
    lastCountsSerialized = serialized;
  } catch {
    return;
  }
}
