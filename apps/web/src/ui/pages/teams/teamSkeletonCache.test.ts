import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { TeamSummaryView } from "#contracts/connections/teamContract.ts";
import {
  clearCachedTeamLayout,
  readCachedTeamLayout,
  writeCachedTeamLayout,
} from "#ui/pages/teams/teamSkeletonCache.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.get(key) ?? null;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, value);
    },
  };
}

function makeTeamSummary(overrides: {
  readonly id: string;
  readonly name: string;
  readonly sport: "football" | "hockey" | "baseball" | "basketball";
  readonly league: "nfl" | "nhl" | "mlb" | "nba";
  readonly scoringFormat?: "head_to_head_categories" | "head_to_head_points" | "rotisserie";
  readonly connectionStatus?: "ready" | "reconnect-required";
}): TeamSummaryView {
  return {
    connectionStatus: overrides.connectionStatus ?? "ready",
    connectionCount: 1,
    recentRuns: [],
    team: {
      id: overrides.id,
      connectionId: "conn-1",
      provider: "yahoo",
      providerTeamKey: "key-1",
      providerLeagueKey: "league-1",
      league: overrides.league,
      sport: overrides.sport,
      season: 2026,
      name: overrides.name,
      leagueName: "Dynasty League",
      ...(overrides.scoringFormat === undefined ? {} : { scoringFormat: overrides.scoringFormat }),
      availability: "available",
      automation: {
        status: "enabled",
        changedAt: "2026-10-01T00:00:00.000Z",
      },
      ownerNote: null,
      ownerNoteUpdatedAt: null,
      ownerNoteLimit: 400,
      lastSeenAt: "2026-10-01T00:00:00.000Z",
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    },
  };
}

describe("teamSkeletonCache", () => {
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    const storage = makeMemoryStorage();
    Object.defineProperty(globalThis, "window", {
      value: globalThis,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
    clearCachedTeamLayout();
  });

  afterEach(() => {
    clearCachedTeamLayout();
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it("persists and restores team layout metadata sorted by sport then name", () => {
    writeCachedTeamLayout([
      makeTeamSummary({
        id: "team-2",
        name: "Ice Breakers",
        sport: "hockey",
        league: "nhl",
        scoringFormat: "head_to_head_categories",
      }),
      makeTeamSummary({
        id: "team-1",
        name: "Sluggers",
        sport: "baseball",
        league: "mlb",
        scoringFormat: "rotisserie",
      }),
    ]);

    expect(readCachedTeamLayout()).toEqual([
      {
        id: "team-1",
        name: "Sluggers",
        league: "mlb",
        leagueName: "Dynasty League",
        sport: "baseball",
        season: 2026,
        provider: "yahoo",
        scoringFormat: "rotisserie",
        connectionStatus: "ready",
      },
      {
        id: "team-2",
        name: "Ice Breakers",
        league: "nhl",
        leagueName: "Dynasty League",
        sport: "hockey",
        season: 2026,
        provider: "yahoo",
        scoringFormat: "head_to_head_categories",
        connectionStatus: "ready",
      },
    ]);
  });

  it("clears stored layout metadata", () => {
    writeCachedTeamLayout([
      makeTeamSummary({
        id: "team-1",
        name: "Sluggers",
        sport: "baseball",
        league: "mlb",
      }),
    ]);
    expect(readCachedTeamLayout()).toHaveLength(1);

    clearCachedTeamLayout();
    expect(readCachedTeamLayout()).toEqual([]);
  });

  it("returns an empty list when stored JSON is corrupt or schema-invalid", () => {
    globalThis.localStorage.setItem("lineupgrade:teams-layout:v1", "{not-json");
    expect(readCachedTeamLayout()).toEqual([]);

    globalThis.localStorage.setItem(
      "lineupgrade:teams-layout:v1",
      JSON.stringify([{ id: 123, bad: true }]),
    );
    expect(readCachedTeamLayout()).toEqual([]);
  });

  it("is a safe no-op when window and localStorage are unavailable", () => {
    Object.defineProperty(globalThis, "window", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    expect(readCachedTeamLayout()).toEqual([]);
    expect(() =>
      writeCachedTeamLayout([
        makeTeamSummary({
          id: "team-1",
          name: "Sluggers",
          sport: "baseball",
          league: "mlb",
        }),
      ]),
    ).not.toThrow();
    expect(() => clearCachedTeamLayout()).not.toThrow();
  });
});
