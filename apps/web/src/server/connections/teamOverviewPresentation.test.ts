import { assert, it } from "@effect/vitest";
import { TeamSummaryData } from "@lineupgrade/backend/connections/QueryResults";
import { Effect, Schema } from "effect";

import { seasonFactsUnavailableReason, toTeamOverviewView } from "./teamOverviewPresentation.ts";

const base = {
  status: "ok",
  team: {
    id: "018f79ea-7d86-7c18-9b4a-8b4d0c9165a1",
    name: "Alpha",
    provider: "yahoo",
    league: "nfl",
    sport: "football",
    season: 2026,
  },
  ownerNote: { status: "not_set" },
  agentNotes: [],
  coverage: [],
  failures: [],
  page: { returned: 0, complete: true, remaining: 0 },
  budget: { targetBytes: 20_000, hardLimitBytes: 28_000 },
};

const league = {
  status: "available",
  name: "League",
  teamCount: 12,
  scoringType: "head",
  scoringLabel: "Custom scoring",
  gamesCaps: {
    gamesPlayed: { status: "published", value: 162 },
    inningsPitched: { status: "published", value: 0 },
  },
  transactionTiming: { weeklyDeadline: "weekly" },
};

it("explains why season facts need a working connection", () => {
  assert.strictEqual(
    seasonFactsUnavailableReason("reconnect-required"),
    "Reconnect this league to load season facts.",
  );
  assert.strictEqual(
    seasonFactsUnavailableReason("linking"),
    "Season facts appear after the connection finishes setting up.",
  );
});

it.effect(
  "keeps zeroes, provider scoring labels, and weekly deadlines without exporting references",
  () =>
    Effect.gen(function* () {
      const summary = yield* Schema.decodeUnknownEffect(TeamSummaryData)({
        ...base,
        league,
        standings: { status: "available", format: "head_to_head_categories", teams: [] },
        standing: {
          status: "available",
          rank: 3,
          points: 0,
          pointsFor: 0,
          pointsAgainst: 0,
          pointsBack: 0,
          gamesBack: null,
        },
        record: { status: "available", wins: 7, losses: 3, ties: 0, percentage: null },
        matchup: {
          status: "available",
          period: { week: 11 },
          opponent: { team: "private-opponent-token", name: "Beta" },
          points: 0,
          opponentPoints: 5,
          projectedPoints: 0,
          opponentProjectedPoints: null,
          categories: [
            {
              stat: "private-stat-token",
              name: "Goals",
              own: 0,
              opponent: null,
              scoring: "informational",
            },
          ],
        },
        acquisitionUsage: {
          status: "available",
          limits: { weekly: { status: "not_set" }, season: { status: "not_set" } },
          usage: { status: "not_published", detail: "No moves published." },
          gamesPlayedUsage: {
            status: "available",
            games: [{ position: "C", played: 0, max: 162, projected: 150 }],
          },
        },
      });

      const view = toTeamOverviewView(summary);

      assert.strictEqual(view.league?.scoringLabel, "Custom scoring");
      assert.strictEqual(view.league?.weeklyDeadline, "weekly");
      assert.deepStrictEqual(view.league?.gamesCaps, { gamesPlayed: 162 });
      assert.strictEqual(view.standing?.pointsFor, 0);
      assert.strictEqual(view.record?.percentage, null);
      assert.strictEqual(view.matchup?.categories[0]?.own, 0);
      assert.strictEqual(view.gamesUsage?.status, "available");
      assert.strictEqual(Object.hasOwn(view.matchup ?? {}, "team"), false);
      assert.strictEqual(Object.hasOwn(view.matchup?.categories[0] ?? {}, "stat"), false);
    }),
);

it.effect("reports rotisserie points without inventing a season record or matchup", () =>
  Effect.gen(function* () {
    const summary = yield* Schema.decodeUnknownEffect(TeamSummaryData)({
      ...base,
      league: { ...league, transactionTiming: { weeklyDeadline: "intraday" } },
      standings: { status: "available", format: "rotisserie", teams: [] },
      record: { status: "unsupported", detail: "This format does not publish a win-loss record." },
      categoryTotals: {
        status: "available",
        values: [{ stat: "stat-token", name: "Goals", value: 84 }],
        omittedCategories: { count: 0, detail: "No categories were omitted." },
      },
      categoryPoints: {
        status: "available",
        values: [{ stat: "stat-token", name: "Goals", value: 0, place: 4 }],
        omittedCategories: { count: 0, detail: "No categories were omitted." },
      },
      matchup: { status: "unsupported", detail: "The season has no current period." },
    });

    const view = toTeamOverviewView(summary);

    assert.strictEqual(view.format, "rotisserie");
    assert.strictEqual(view.record, undefined);
    assert.strictEqual(view.recordReason, "This format does not publish a win-loss record.");
    assert.strictEqual(view.matchupReason, "The season has no current period.");
    assert.strictEqual(view.categoryPoints?.[0]?.value, 0);
    assert.strictEqual(view.categoryPoints?.[0]?.total, 84);
    assert.strictEqual(view.categoryPoints?.[0]?.place, 4);
    assert.strictEqual(view.league?.weeklyDeadline, "intraday");
  }),
);

it.effect("preserves unknown scoring type and reasons for absent facts", () =>
  Effect.gen(function* () {
    const summary = yield* Schema.decodeUnknownEffect(TeamSummaryData)({
      ...base,
      league: {
        ...league,
        scoringType: "custom",
        scoringLabel: "Custom points",
        transactionTiming: { weeklyDeadline: "" },
      },
      standings: { status: "available", format: "unknown", teams: [] },
      standing: { status: "unsupported", detail: "Standings unavailable." },
      matchup: { status: "unsupported", detail: "No matchup published." },
    });

    const view = toTeamOverviewView(summary);

    assert.strictEqual(view.format, "unknown");
    assert.strictEqual(view.league?.scoringLabel, "Custom points");
    assert.strictEqual(view.league?.weeklyDeadline, "");
    assert.strictEqual(view.standingReason, "Standings unavailable.");
    assert.strictEqual(view.matchupReason, "No matchup published.");
  }),
);

it.effect("keeps head-to-head points and the current matchup without category guesses", () =>
  Effect.gen(function* () {
    const summary = yield* Schema.decodeUnknownEffect(TeamSummaryData)({
      ...base,
      league: { ...league, scoringLabel: "Head to head, points" },
      standings: { status: "available", format: "head_to_head_points", teams: [] },
      record: { status: "available", wins: 0, losses: 0, ties: 0, percentage: 0 },
      matchup: {
        status: "available",
        period: { week: 3 },
        opponent: { team: "private-token", name: "Beta" },
        points: 0,
        opponentPoints: 25,
        projectedPoints: 50,
        opponentProjectedPoints: 48,
        statusLabel: "Live",
      },
    });

    const view = toTeamOverviewView(summary);

    assert.strictEqual(view.format, "head_to_head_points");
    assert.strictEqual(view.record?.percentage, 0);
    assert.strictEqual(view.matchup?.points, 0);
    assert.strictEqual(view.matchup?.statusLabel, "Live");
    assert.deepStrictEqual(view.matchup?.categories, []);
  }),
);

it.effect("joins roster players with live matchup player scores for points leagues", () =>
  Effect.gen(function* () {
    const summary = yield* Schema.decodeUnknownEffect(TeamSummaryData)({
      ...base,
      league: { ...league, scoringLabel: "Head to head, points" },
      standings: { status: "available", format: "head_to_head_points", teams: [] },
      matchup: {
        status: "available",
        period: { week: 14 },
        opponent: { team: "opp-token", name: "Jerry World" },
        points: 24.5,
        opponentPoints: 18.2,
        projectedPoints: 98.54,
        opponentProjectedPoints: 120.9,
        winProbability: 0.32,
        playerScores: [
          {
            providerPlayerId: "461.p.101",
            rosterPosition: "QB",
            points: 24.5,
            projectedPoints: 26.8,
            minutesRemaining: 12,
          },
          {
            providerPlayerId: "461.p.202",
            rosterPosition: "BN",
            points: 8.4,
            projectedPoints: 10.1,
            minutesRemaining: 0,
          },
        ],
      },
      roster: [
        {
          player: "tok-bench",
          providerPlayerId: "461.p.202",
          name: "Bench Guy",
          draft: { status: "not_published" },
          slot: { status: "verified", slot: "BN" },
          primaryPosition: "WR",
          eligiblePositions: ["WR", "BN"],
          proTeam: "KC",
          week: { period: { week: 14 }, playsThisWeek: false, opponent: null, home: null },
          injury: { reported: false },
          startingStatus: "unconfirmed",
        },
        {
          player: "tok-qb",
          providerPlayerId: "461.p.101",
          name: "Josh Allen",
          draft: { status: "not_published" },
          slot: { status: "verified", slot: "QB" },
          primaryPosition: "QB",
          eligiblePositions: ["QB"],
          proTeam: "BUF",
          week: { period: { week: 14 }, playsThisWeek: true, opponent: "NE", home: false },
          injury: { reported: true, code: "Q" },
          startingStatus: "unconfirmed",
        },
      ],
    });

    const view = toTeamOverviewView(summary);

    assert.strictEqual(view.matchup?.winProbability, 0.32);
    assert.deepStrictEqual(view.matchupPlayers, [
      {
        slot: "QB",
        isBench: false,
        name: "Josh Allen",
        proTeam: "BUF",
        injuryCode: "Q",
        opponent: "@ NE",
        points: 24.5,
        projectedPoints: 26.8,
        minutesRemaining: 12,
      },
      {
        slot: "BN",
        isBench: true,
        name: "Bench Guy",
        proTeam: "KC",
        opponent: "Bye",
        points: 8.4,
        projectedPoints: 10.1,
        minutesRemaining: 0,
      },
    ]);
  }),
);
