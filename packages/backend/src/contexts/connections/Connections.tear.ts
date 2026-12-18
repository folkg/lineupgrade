import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { decodeUserId, type UserId } from "@lineupgrade/backend/auth/User";
import { Effect, Layer, ManagedRuntime, Redacted } from "effect";

import type { ConnectionId } from "#contexts/connections/Connection.ts";
import { Connections } from "#contexts/connections/Connections.ts";
import type { TeamId } from "#contexts/connections/FantasyTeam.ts";
import { ConnectionCredentialEncryption } from "#contexts/connections/internal/ConnectionCredentialEncryption.ts";
import { ConnectionEncryptionKey } from "#contexts/connections/internal/ConnectionEncryptionKey.ts";
import { ConnectionRepository } from "#contexts/connections/internal/ConnectionRepository.ts";
import { ConnectionsDatabaseTest } from "#contexts/connections/internal/ConnectionsDatabaseTest.ts";
import { ConnectionsLive } from "#contexts/connections/internal/ConnectionsLive.ts";
import { LineupRunRepository } from "#contexts/connections/internal/LineupRunRepository.ts";
import {
  ProviderFakeTest,
  FakeProviderWorld,
} from "#contexts/connections/internal/ProviderFakeTest.ts";
import { TeamRepository } from "#contexts/connections/internal/TeamRepository.ts";
import { TeamsLive } from "#contexts/connections/internal/TeamsLive.ts";
import { decodeProviderKey } from "#contexts/connections/ProviderKey.ts";
import { Teams, type TeamAutomationAction } from "#contexts/connections/Teams.ts";

type Act =
  | { readonly op: "control"; readonly action: TeamAutomationAction }
  | { readonly op: "disconnect" }
  | { readonly op: "discover" };

type Reply =
  | { readonly ok: true; readonly op: Act["op"] }
  | { readonly ok: false; readonly tag: string; readonly detail: string };

interface Snap {
  readonly connectionStatus: string | undefined;
  readonly automationStatus: string | undefined;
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
const TeamRepositoryTest = TeamRepository.layer.pipe(Layer.provide(DatabaseLayer));
const LineupRunRepositoryTest = LineupRunRepository.layer.pipe(
  Layer.provide(DatabaseLayer),
  Layer.provide(NodeCrypto.layer),
);
const ConnectionsTest = ConnectionsLive.pipe(
  Layer.provide(ConnectionRepositoryTest),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
);
const TeamsTest = TeamsLive.pipe(
  Layer.provide(TeamRepositoryTest),
  Layer.provide(LineupRunRepositoryTest),
  Layer.provide(ConnectionsTest),
  Layer.provide(ProviderFakeTest),
);

const ConnectionsModelLayer = Layer.mergeAll(ConnectionsTest, TeamsTest).pipe(
  Layer.provideMerge(ProviderFakeTest),
  Layer.provideMerge(DatabaseLayer),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(NodeCrypto.layer),
  Layer.orDie,
);

type RuntimeServices = Connections | Teams | FakeProviderWorld;

let sharedRuntime: ManagedRuntime.ManagedRuntime<RuntimeServices, never> | undefined;
let trialSeq = 0;

function getRuntime(): ManagedRuntime.ManagedRuntime<RuntimeServices, never> {
  sharedRuntime ??= ManagedRuntime.make(ConnectionsModelLayer);
  return sharedRuntime;
}

function errorDetail(cause: unknown): string {
  return cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
}

function isReply(value: unknown): value is Reply {
  return value !== null && typeof value === "object" && "ok" in value;
}

interface TrialApp {
  readonly owner: UserId;
  readonly connectionId: ConnectionId;
  readonly teamId: TeamId;
  readonly runtime: ManagedRuntime.ManagedRuntime<RuntimeServices, never>;
}

const connectionsHost = host<TrialApp, Act, Reply, Snap>({
  open: async () => {
    const runtime = getRuntime();
    trialSeq += 1;
    const seq = trialSeq;
    const owner = decodeUserId(`tear-conn-${String(seq)}`);
    const seeded = await runtime.runPromise(
      Effect.gen(function* () {
        const fake = yield* FakeProviderWorld;
        const connections = yield* Connections;
        yield* fake.setTeams([
          {
            provider: decodeProviderKey("yahoo"),
            providerTeamKey: `nfl.l.2000.t.${String(seq)}`,
            providerLeagueKey: "nfl.l.2000",
            league: "nfl",
            sport: "football",
            season: 2026,
            name: `Conn Team ${String(seq)}`,
          },
        ]);
        const linked = yield* connections.link(owner, [
          { provider: decodeProviderKey("yahoo"), session: Redacted.make("T=conn-tear") },
        ]);
        const connection = linked[0];
        if (connection === undefined) {
          throw new Error("Expected connection");
        }
        const teams = yield* connections.discoverTeams(owner, [{ id: connection.id }]);
        const team = teams[0];
        if (team === undefined) {
          throw new Error("Expected team");
        }
        return { connectionId: connection.id, teamId: team.id };
      }).pipe(Effect.orDie),
    );
    return {
      owner,
      connectionId: seeded.connectionId,
      teamId: seeded.teamId,
      runtime,
    };
  },
  act: async (app, action): Promise<Reply> =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const teams = yield* Teams;
        const connections = yield* Connections;
        switch (action.op) {
          case "control":
            yield* teams.control(app.owner, [{ team: app.teamId, action: action.action }]);
            break;
          case "disconnect":
            yield* connections.disconnect(app.owner, [{ id: app.connectionId }]);
            break;
          case "discover":
            yield* connections.discoverTeams(app.owner, [{ id: app.connectionId }]);
            break;
        }
        return { ok: true as const, op: action.op };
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
        const connections = yield* Connections;
        const list = yield* connections.list(app.owner);
        const teams = yield* connections.listTeams(app.owner);
        const connection = list.find((item) => item.id === app.connectionId);
        const team = teams.find((item) => item.id === app.teamId);
        return {
          connectionStatus: connection?.status,
          automationStatus: team?.automation.status,
        };
      }),
    ),
});

export default test<Act, State, { readonly app: typeof connectionsHost }>({
  id: "connections-automation-concurrency",
  maxSteps: 12,
  concurrency: 2,
  hosts: { app: connectionsHost },
  state: () => ({ disconnected: false }),
  choices(w): Array<Choice<Act>> {
    const items: Array<Choice<Act>> = [
      choice<Act>({ op: "control", action: "enable" }, 2),
      choice<Act>({ op: "control", action: "pause-today" }, 2),
      choice<Act>({ op: "control", action: "resume" }, 2),
      choice<Act>({ op: "control", action: "disable" }, 2),
      choice<Act>({ op: "discover" }, 1),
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
        rawReply.tag !== "connection.persistence_failed" &&
          rawReply.tag !== "team.persistence_failed",
        "no-persistence-failure",
        `Unexpected persistence failure: ${rawReply.tag} (${rawReply.detail})`,
      );
    }
  },
  check(w) {
    const snap = w.snapshots.app;
    if (w.state.disconnected) {
      assert(
        snap.connectionStatus === undefined || snap.connectionStatus === "disconnected",
        "disconnected-stays-disconnected",
        `Expected disconnected connection to stay disconnected, saw ${String(snap.connectionStatus)}`,
      );
    }
  },
});
