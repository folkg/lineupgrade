import { Query, Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect, Layer, Stream } from "effect";
import { describe, expect, it } from "vitest";

import type { LineupRunView, TeamSummaryView } from "#contracts/connections/teamContract.ts";
import type { TransactionMoveView } from "#contracts/connections/transactionContract.ts";
import { AppApi, type AppApiShape } from "#ui/api/AppApi.ts";
import { App } from "#ui/App.ts";
import { HostedBrowserClient } from "#ui/pages/hostedBrowserClient.ts";
import { RunDetailPage } from "#ui/pages/RunDetailPage.ts";
import { TeamDetailPage } from "#ui/pages/TeamDetailPage.ts";
import { TeamsPage } from "#ui/pages/TeamsPage.ts";
import { TransactionsPage } from "#ui/pages/TransactionsPage.ts";
import { AppRoute } from "#ui/routes.ts";
import { AuthClient } from "#ui/session/authClient.ts";
import { ExternalNavigation } from "#ui/session/externalNavigation.ts";

const sampleRun: LineupRunView = {
  run: "run-1",
  request: "req-1",
  team: "team-1",
  trigger: "scheduled",
  status: "completed",
  attempts: 1,
  implementation: "custom_policy",
  implementationVersion: "1",
  target: { coverage: "current" },
  createdAt: "2026-11-27T12:00:00.000Z",
  updatedAt: "2026-11-27T12:01:00.000Z",
  outcome: {
    kind: "changed",
    summary: "Moved 1 player into an active slot.",
    verified: true,
    reconciled: false,
    observedAt: "2026-11-27T12:01:00.000Z",
    lockedPlayers: 3,
    editablePlayers: 7,
    changes: [{ name: "Alex Morgan", from: "BN", to: "WR" }],
  },
};

const sampleTeam: TeamSummaryView = {
  team: {
    id: "team-1",
    connectionId: "conn-1",
    provider: "yahoo",
    providerTeamKey: "461.l.1.t.1",
    providerLeagueKey: "461.l.1",
    name: "Embedded Browser Team",
    league: "nfl",
    leagueName: "Sunday League",
    sport: "football",
    season: 2026,
    availability: "available",
    automation: { status: "enabled", changedAt: "2026-11-20T12:00:00.000Z" },
    ownerNote: "Keep WR depth",
    ownerNoteUpdatedAt: "2026-11-20T12:00:00.000Z",
    ownerNoteLimit: 500,
    scoringFormat: "head_to_head_points",
    lastSeenAt: "2026-11-27T12:00:00.000Z",
    createdAt: "2026-11-20T12:00:00.000Z",
    updatedAt: "2026-11-27T12:00:00.000Z",
  },
  connectionStatus: "ready",
  connectionCount: 1,
  lastRun: sampleRun,
  recentRuns: [sampleRun],
};

const sampleMove: TransactionMoveView = {
  move: "move-1",
  team: {
    id: "team-1",
    name: "Embedded Browser Team",
    league: "nfl",
    sport: "football",
    season: 2026,
  },
  kind: "drop",
  position: 1,
  decision: "undecided",
  status: "open_undecided",
  attempts: [],
  reason: "Free the bench spot before waivers.",
  adds: [],
  fallbacks: [],
  drops: [{ name: "Riverside Receiver" }],
  picks: [],
  validation: { status: "current", reasons: [] },
  check: { status: "checked" },
};

function makeLayer(
  url: string,
  api: Partial<AppApiShape> = {},
): {
  readonly history: ReturnType<typeof Router.memoryHistory>;
  readonly layer: Layer.Layer<
    | Query.Cache
    | TestHost.TestHost
    | Router.Services
    | AppApi
    | AuthClient
    | ExternalNavigation
    | HostedBrowserClient
  >;
} {
  const history = Router.memoryHistory(url);
  const layer = Layer.mergeAll(
    Query.layer(),
    TestHost.layer(),
    Router.memory({ routes: AppRoute, history }),
    AppApi.layerTest({
      readSession: () => Effect.succeed({ status: "authenticated", userId: "u-1" }),
      ...api,
    }),
    AuthClient.layerTest(),
    ExternalNavigation.layerTest(),
    HostedBrowserClient.layerTest({ connect: () => Stream.empty }),
  );
  return { history, layer };
}

describe("Effect UI Teams, Runs, Transactions, and App (Change 12)", () => {
  it("renders TeamsPage, toggles lineup checks, and refreshes teams", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const actions: Array<string> = [];
          let refreshed = 0;
          const { layer } = makeLayer("/teams", {
            listTeams: () => Effect.succeed({ type: "success", data: [sampleTeam] }),
            listTeamCards: () => Effect.succeed({ type: "success", data: [] }),
            controlTeam: (input) =>
              Effect.sync(() => {
                actions.push(`${input.team}:${input.action}`);
                return {
                  type: "success" as const,
                  data: { changed: [sampleTeam], teams: [sampleTeam] },
                };
              }),
            refreshTeams: () =>
              Effect.sync(() => {
                refreshed += 1;
                return { type: "success" as const, data: { teams: [sampleTeam] } };
              }),
          });

          const play = yield* HtmlPlay.make(TeamsPage, {}).pipe(Effect.provide(layer));
          yield* play.expect(Locator.text("Embedded Browser Team")).toExist();

          yield* play.click(
            HtmlLocator.role("switch", { name: "Lineup checks for Embedded Browser Team" }),
          );
          expect(actions).toEqual(["team-1:disable"]);

          yield* play.click(HtmlLocator.role("button", { name: "Refresh teams" }));
          expect(refreshed).toBe(1);
        }),
      ),
    );
  });

  it("renders TeamDetailPage and saves owner note", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const savedNotes: Array<string> = [];
          const { layer } = makeLayer("/teams/team-1", {
            listTeams: () => Effect.succeed({ type: "success", data: [sampleTeam] }),
            readTeamOverview: () =>
              Effect.succeed({ type: "success", data: { reason: "No matchup" } }),
            saveTeamNote: ({ note }) =>
              Effect.sync(() => {
                savedNotes.push(note);
                return {
                  type: "success" as const,
                  data: { outcome: "saved" as const, note, updatedAt: "2026-11-27T12:05:00.000Z" },
                };
              }),
          });

          const play = yield* HtmlPlay.make(TeamDetailPage, { teamId: "team-1" }).pipe(
            Effect.provide(layer),
          );
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Embedded Browser Team" }))
            .toExist();
          yield* play.expect(HtmlLocator.role("link", { name: "View run" })).toExist();

          yield* play.type(
            HtmlLocator.role("textbox", { name: "Note for this team" }),
            "Prioritize healthy starters",
          );
          yield* play.click(HtmlLocator.role("button", { name: "Save note" }));
          expect(savedNotes).toEqual(["Prioritize healthy starters"]);
        }),
      ),
    );
  });

  it("renders RunDetailPage with run outcome changes", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { layer } = makeLayer("/runs/run-1", {
            listTeams: () => Effect.succeed({ type: "success", data: [sampleTeam] }),
            readLineupRun: () => Effect.succeed({ type: "success", data: { run: sampleRun } }),
          });

          const play = yield* HtmlPlay.make(RunDetailPage, { runId: "run-1" }).pipe(
            Effect.provide(layer),
          );
          yield* play.expect(HtmlLocator.role("heading", { name: "Lineup run" })).toExist();
          yield* play.expect(Locator.text("Alex Morgan")).toExist();
          yield* play.expect(Locator.text("BN → WR")).toExist();
        }),
      ),
    );
  });

  it("drives TransactionsPage run-now and earlier moves toggle", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const confirmed: Array<ReadonlyArray<string>> = [];
          const { layer } = makeLayer("/transactions", {
            readTransactionCounts: () =>
              Effect.succeed({
                type: "success",
                data: { open: 1, today: 1, saved: 0, ended: 1 },
              }),
            readTransactionTimeline: () =>
              Effect.succeed({
                type: "success",
                data: {
                  status: "ok",
                  nextCheckAt: "2026-11-27T13:00:00.000Z",
                  moves: [sampleMove],
                  days: [
                    {
                      day: "2026-11-27",
                      groupedBy: "runDay",
                      today: true,
                      teams: [{ team: sampleMove.team, moves: [sampleMove] }],
                    },
                  ],
                  teamFacts: [],
                  counts: { open: 1, today: 1, saved: 0, ended: 1 },
                  teamCount: 1,
                  groups: [],
                  page: { returned: 1, complete: true },
                },
              }),
            listTransactionMoves: () =>
              Effect.succeed({
                type: "success",
                data: {
                  status: "ok",
                  nextCheckAt: "2026-11-27T13:00:00.000Z",
                  moves: [
                    { ...sampleMove, status: "ran_immediately", decision: "now" },
                    {
                      ...sampleMove,
                      move: "move-0",
                      drops: [{ name: "Earlier Player" }],
                      status: "ran_immediately",
                      decision: "now",
                    },
                  ],
                  days: [],
                  teamFacts: [],
                  counts: { open: 0, today: 0, saved: 0, ended: 2 },
                  teamCount: 1,
                  groups: [],
                  page: { returned: 2, complete: true },
                },
              }),
            confirmTransactionMoves: ({ moves }) =>
              Effect.sync(() => {
                confirmed.push(moves);
                return {
                  type: "success" as const,
                  data: {
                    status: "confirmed" as const,
                    confirmed: moves,
                    counts: {
                      moves: moves.length,
                      executed: moves.length,
                      pending: 0,
                      failed: 0,
                      skipped: 0,
                      unknown: 0,
                    },
                    refusals: [],
                  },
                };
              }),
          });

          const play = yield* HtmlPlay.make(TransactionsPage, {}).pipe(Effect.provide(layer));
          yield* play.expect(HtmlLocator.role("heading", { name: "Transactions" })).toExist();
          yield* play.expect(Locator.text("Drop Riverside Receiver")).toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: "Run now: Drop Riverside Receiver" }),
          );
          expect(confirmed).toEqual([["move-1"]]);
          yield* play.expect(Locator.text("Ran")).toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: "Ran: Drop Riverside Receiver" }))
            .toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Show earlier moves" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Hide earlier moves" })).toExist();
          yield* play.expect(HtmlLocator.role("img", { name: "Ran immediately" })).toExist();
        }),
      ),
    );
  });

  it("routes through root App component including NotFound", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { layer } = makeLayer("/does-not-exist");
          const play = yield* HtmlPlay.make(App, {
            route: AppRoute.NotFound({ params: { "*": "does-not-exist" } }),
          }).pipe(Effect.provide(layer));
          yield* play.expect(HtmlLocator.role("heading", { name: "Page not found" })).toExist();
        }),
      ),
    );
  });
});
