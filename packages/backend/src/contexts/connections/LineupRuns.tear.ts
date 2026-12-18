import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { decodeUserId, type UserId } from "@lineupgrade/backend/auth/User";
import { eq } from "drizzle-orm";
import {
  Array as EffectArray,
  Duration,
  Effect,
  Layer,
  ManagedRuntime,
  Redacted,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import type { ConnectionId } from "#contexts/connections/Connection.ts";
import { Connections } from "#contexts/connections/Connections.ts";
import type { TeamId } from "#contexts/connections/FantasyTeam.ts";
import { ConnectionCredentialEncryption } from "#contexts/connections/internal/ConnectionCredentialEncryption.ts";
import { ConnectionEncryptionKey } from "#contexts/connections/internal/ConnectionEncryptionKey.ts";
import { ConnectionRepository } from "#contexts/connections/internal/ConnectionRepository.ts";
import { ConnectionsDatabase } from "#contexts/connections/internal/ConnectionsDatabase.ts";
import { ConnectionsDatabaseTest } from "#contexts/connections/internal/ConnectionsDatabaseTest.ts";
import { ConnectionsLive } from "#contexts/connections/internal/ConnectionsLive.ts";
import { LineupDeliveryLocal } from "#contexts/connections/internal/LineupDeliveryLocal.ts";
import { LineupDispatcherLive } from "#contexts/connections/internal/LineupDispatcherLive.ts";
import { LineupRunRepository } from "#contexts/connections/internal/LineupRunRepository.ts";
import { LineupRunsLive } from "#contexts/connections/internal/LineupRunsLive.ts";
import { lineupRuns, lineupTeamLeases } from "#contexts/connections/internal/LineupRunTables.ts";
import { LineupWorkerLive } from "#contexts/connections/internal/LineupWorkerLive.ts";
import {
  FakeProviderWorld,
  ProviderFakeTest,
  refuseCustomPlanning,
} from "#contexts/connections/internal/ProviderFakeTest.ts";
import { QueryRepository } from "#contexts/connections/internal/QueryRepository.ts";
import { ScheduleGateTest } from "#contexts/connections/internal/ScheduleGateTest.ts";
import { LineupRequestInput } from "#contexts/connections/LineupRun.ts";
import { LineupRuns } from "#contexts/connections/LineupRuns.ts";
import { LineupDispatcher, LineupWorker } from "#contexts/connections/LineupWork.ts";
import type { ProviderLeagueSettings, ProviderRoster } from "#contexts/connections/Provider.ts";
import { decodeProviderKey } from "#contexts/connections/ProviderKey.ts";

type Act =
  | { readonly op: "submit"; readonly requestKey: 1 | 2 }
  | { readonly op: "disconnect" }
  | { readonly op: "repair" }
  | { readonly op: "advanceClock" };

type Reply =
  | { readonly ok: true; readonly op: Act["op"] }
  | { readonly ok: false; readonly tag: string; readonly detail: string };

interface Snap {
  readonly runStatuses: ReadonlyArray<string>;
  readonly leaseCount: number;
}

interface State {
  disconnected: boolean;
}

const EncryptionTestLayer = ConnectionCredentialEncryption.forKey(
  ConnectionEncryptionKey.fromBytes({
    bytes: new TextEncoder().encode("abcdefghijklmnopqrstuvwxyz012345"),
    keyVersion: 1,
  }),
).pipe(Layer.provide(NodeCrypto.layer));

const DatabaseLayer = ConnectionsDatabaseTest.pipe(Layer.orDie);
const ConnectionRepositoryTest = ConnectionRepository.layer.pipe(Layer.provide(DatabaseLayer));
const QueryRepositoryTest = QueryRepository.layer.pipe(Layer.provide(ConnectionRepositoryTest));
const LineupRepositoryTest = LineupRunRepository.layer.pipe(Layer.provide(DatabaseLayer));
const WorkerTest = LineupWorkerLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(QueryRepositoryTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(ScheduleGateTest),
);
const DeliveryTest = LineupDeliveryLocal.pipe(Layer.provide(WorkerTest));
const DispatcherTest = LineupDispatcherLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(DeliveryTest),
);
const RunsTest = LineupRunsLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(QueryRepositoryTest),
  Layer.provide(DispatcherTest),
);
const ConnectionsTest = ConnectionsLive.pipe(
  Layer.provide(ConnectionRepositoryTest),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
);

const LineupTestLayer = Layer.mergeAll(
  RunsTest,
  WorkerTest,
  DispatcherTest,
  LineupRepositoryTest,
  ConnectionsTest,
  ProviderFakeTest,
).pipe(
  Layer.provideMerge(DatabaseLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provideMerge(TestClock.layer()),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(NodeCrypto.layer),
  Layer.orDie,
);

type RuntimeServices =
  | LineupRuns
  | LineupWorker
  | LineupDispatcher
  | Connections
  | ConnectionsDatabase
  | FakeProviderWorld
  | TestClock.TestClock;

let sharedRuntime: ManagedRuntime.ManagedRuntime<RuntimeServices, never> | undefined;
let trialSeq = 0;

function getRuntime(): ManagedRuntime.ManagedRuntime<RuntimeServices, never> {
  sharedRuntime ??= ManagedRuntime.make(LineupTestLayer);
  return sharedRuntime;
}

function errorDetail(cause: unknown): string {
  return cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
}

function isReply(value: unknown): value is Reply {
  return value !== null && typeof value === "object" && "ok" in value;
}

const league: ProviderLeagueSettings = {
  providerLeagueKey: "461.l.1000",
  name: "Tear League",
  webUrl: "https://football.fantasysports.yahoo.com/f1/1000",
  season: 2026,
  periodWindow: { current: 3, start: 1, end: 17 },
  rosterCoverage: "week",
  maxGamesPlayed: undefined,
  maxInningsPitched: undefined,
  startDate: "2026-09-03",
  endDate: "2026-12-28",
  currentDate: undefined,
  teamCount: 10,
  format: "head_to_head_categories",
  scoringType: "head",
  scoringLabel: "H2H",
  weeklyDeadline: undefined,
  rosterChange: undefined,
  waiverType: "FR",
  waiverRule: "continuous",
  usesFaab: false,
  waiverDays: undefined,
  maxWeeklyAcquisitions: undefined,
  maxSeasonAcquisitions: undefined,
  tradeEndDate: undefined,
  tradeRatification: undefined,
  tradeDraftPicks: undefined,
  tradeObjectionDays: undefined,
  draftStatus: "postdraft",
  rosterPositions: [
    { position: "QB", positionType: "O", count: 1, kind: "starting", eligibility: ["QB"] },
    { position: "BN", positionType: "B", count: 1, kind: "bench", eligibility: [] },
  ],
  rosterConstraints: {
    rosterMaximum: 2,
    benchCapacity: "generic",
    startingSlotsMayStandEmpty: true,
    reserveEligibility: { kind: "published_positions" },
  },
  statCategories: [],
  statModifiers: [],
};

const roster: ProviderRoster = {
  providerTeamKey: "461.l.1000.t.1",
  providerLeagueKey: "461.l.1000",
  coverage: { type: "week", week: 3 },
  players: [
    {
      providerPlayerKey: "461.p.10001",
      name: "Locked Starter",
      displayPosition: "QB",
      primaryPosition: "QB",
      positionType: "O",
      proTeamAbbreviation: undefined,
      eligiblePositions: ["QB"],
      slot: { status: "verified", slot: "QB" },
      isEditable: false,
      injuryCode: undefined,
      injuryDetail: undefined,
      byeWeek: 7,
      scheduled: true,
      startingLineup: "unconfirmed",
      undroppable: false,
      transactionTrend: {
        status: "not_published",
        reason: "Synthetic absence.",
      },
    },
    {
      providerPlayerKey: "461.p.10002",
      name: "Movable Bench",
      displayPosition: "QB",
      primaryPosition: "QB",
      positionType: "O",
      proTeamAbbreviation: undefined,
      eligiblePositions: ["QB"],
      slot: { status: "verified", slot: "BN" },
      isEditable: true,
      injuryCode: undefined,
      injuryDetail: undefined,
      byeWeek: 7,
      scheduled: true,
      startingLineup: "unconfirmed",
      undroppable: false,
      transactionTrend: {
        status: "not_published",
        reason: "Synthetic absence.",
      },
    },
  ],
};

const nativeAfter: ProviderRoster = {
  ...roster,
  players: EffectArray.map(roster.players, (player, index) => ({
    ...player,
    slot: { status: "verified" as const, slot: index === 0 ? "BN" : "QB" },
  })),
};

interface TrialApp {
  readonly owner: UserId;
  readonly teamId: TeamId;
  readonly connectionId: ConnectionId;
  readonly req1: string;
  readonly req2: string;
  readonly runtime: ManagedRuntime.ManagedRuntime<RuntimeServices, never>;
}

function makeUuid(seq: number, variant: number): string {
  const suffix = String(seq * 10 + variant).padStart(12, "0");
  return `018f79ea-7d86-7c18-9b4a-${suffix}`;
}

const lineupHost = host<TrialApp, Act, Reply, Snap>({
  open: async () => {
    const runtime = getRuntime();
    trialSeq += 1;
    const seq = trialSeq;
    const owner = decodeUserId(`tear-lineup-${String(seq)}`);
    const seeded = await runtime.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(1_760_000_000_000 + seq * 86_400_000);
        const fake = yield* FakeProviderWorld;
        const connections = yield* Connections;
        yield* fake.setTeams([
          {
            provider: decodeProviderKey("yahoo"),
            providerTeamKey: `461.l.1000.t.${String(seq)}`,
            providerLeagueKey: "461.l.1000",
            league: "nfl",
            sport: "football",
            season: 2026,
            name: `Tear Team ${String(seq)}`,
          },
        ]);
        yield* fake.setLeague(league);
        yield* fake.setRoster(roster);
        yield* fake.setNativeAfter(nativeAfter);
        yield* refuseCustomPlanning(fake);
        const linked = yield* connections.link(owner, [
          { provider: decodeProviderKey("yahoo"), session: Redacted.make("A1=tear-cookie") },
        ]);
        const connection = linked[0];
        if (connection === undefined) {
          throw new Error("Expected connection to be created");
        }
        const discovered = yield* connections.discoverTeams(owner, [{ id: connection.id }]);
        const team = discovered[0];
        if (team === undefined) {
          throw new Error("Expected team to be discovered");
        }
        return { teamId: team.id, connectionId: connection.id };
      }).pipe(Effect.orDie),
    );
    return {
      owner,
      teamId: seeded.teamId,
      connectionId: seeded.connectionId,
      req1: makeUuid(seq, 1),
      req2: makeUuid(seq, 2),
      runtime,
    };
  },
  act: async (app, action): Promise<Reply> =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        switch (action.op) {
          case "submit": {
            const runs = yield* LineupRuns;
            const request = yield* Schema.decodeEffect(LineupRequestInput)({
              requestId: action.requestKey === 1 ? app.req1 : app.req2,
              teams: [{ team: app.teamId, period: { coverage: "week", week: 3 } }],
            });
            yield* runs.submit(app.owner, request);
            return { ok: true as const, op: "submit" as const };
          }
          case "disconnect": {
            const connections = yield* Connections;
            yield* connections.disconnect(app.owner, [{ id: app.connectionId }]);
            return { ok: true as const, op: "disconnect" as const };
          }
          case "repair": {
            const dispatcher = yield* LineupDispatcher;
            yield* dispatcher.repair(10);
            return { ok: true as const, op: "repair" as const };
          }
          case "advanceClock": {
            yield* TestClock.adjust(Duration.minutes(11));
            return { ok: true as const, op: "advanceClock" as const };
          }
        }
      }).pipe(
        Effect.catch((error: { readonly _tag?: string; readonly cause?: unknown }) =>
          Effect.succeed({
            ok: false as const,
            tag: typeof error._tag === "string" ? error._tag : "unknown_error",
            detail: errorDetail(error.cause),
          }),
        ),
      ),
    ),
  observe: async (app): Promise<Snap> =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const db = yield* ConnectionsDatabase;
        const rows = yield* db
          .select({ status: lineupRuns.status })
          .from(lineupRuns)
          .where(eq(lineupRuns.userId, app.owner));
        const leases = yield* db
          .select({ teamId: lineupTeamLeases.teamId })
          .from(lineupTeamLeases)
          .where(eq(lineupTeamLeases.teamId, app.teamId));
        return {
          runStatuses: rows.map((row) => row.status),
          leaseCount: leases.length,
        };
      }),
    ),
});

export default test<Act, State, { readonly app: typeof lineupHost }>({
  id: "lineup-runs-concurrency",
  maxSteps: 10,
  concurrency: 2,
  hosts: { app: lineupHost },
  state: () => ({ disconnected: false }),
  choices(w): Array<Choice<Act>> {
    const items: Array<Choice<Act>> = [
      choice<Act>({ op: "submit", requestKey: 1 }, 3),
      choice<Act>({ op: "submit", requestKey: 2 }, 2),
      choice<Act>({ op: "repair" }, 2),
      choice<Act>({ op: "advanceClock" }, 1),
    ];
    if (!w.state.disconnected) {
      items.push(choice<Act>({ op: "disconnect" }, 1));
    }
    return items;
  },
  act(w, action) {
    if (action.op === "disconnect") {
      w.state.disconnected = true;
    }
    w.hosts.app.send(action);
  },
  reply(_w, _sent, rawReply) {
    if (!isReply(rawReply)) {
      return;
    }
    if (!rawReply.ok) {
      assert(
        rawReply.tag !== "lineup.persistence_failed",
        "no-lineup-persistence-failure",
        `Unexpected lineup persistence failure: ${rawReply.tag} (${rawReply.detail})`,
      );
    }
  },
  check(w) {
    const snap = w.snapshots.app;
    assert(
      snap.leaseCount <= 1,
      "at-most-one-team-lease",
      `Expected at most 1 lease per team, found ${String(snap.leaseCount)}`,
    );
  },
});
