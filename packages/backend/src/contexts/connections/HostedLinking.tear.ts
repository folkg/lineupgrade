import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { decodeUserId, type UserId } from "@lineupgrade/backend/auth/User";
import { eq } from "drizzle-orm";
import { Duration, Effect, Layer, ManagedRuntime, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";

import { hostedLinkingStartsPerWindow } from "#contexts/connections/ConnectionLimits.ts";
import { Connections } from "#contexts/connections/Connections.ts";
import {
  HostedLinking,
  type HostedLinkingSessionId,
  StartHostedLinkingInput,
} from "#contexts/connections/HostedLinking.ts";
import { ConnectionCredentialEncryption } from "#contexts/connections/internal/ConnectionCredentialEncryption.ts";
import { ConnectionEncryptionKey } from "#contexts/connections/internal/ConnectionEncryptionKey.ts";
import { ConnectionRepository } from "#contexts/connections/internal/ConnectionRepository.ts";
import { ConnectionsDatabase } from "#contexts/connections/internal/ConnectionsDatabase.ts";
import { ConnectionsDatabaseTest } from "#contexts/connections/internal/ConnectionsDatabaseTest.ts";
import { ConnectionsLive } from "#contexts/connections/internal/ConnectionsLive.ts";
import { HostedLinkingLive } from "#contexts/connections/internal/HostedLinkingLive.ts";
import { HostedLinkingRepository } from "#contexts/connections/internal/HostedLinkingRepository.ts";
import {
  hostedLinkingSessionLocks,
  hostedLinkingSessions,
} from "#contexts/connections/internal/HostedLinkingTables.ts";
import { ProviderFakeTest } from "#contexts/connections/internal/ProviderFakeTest.ts";
import { decodeProviderKey } from "#contexts/connections/ProviderKey.ts";

type Act =
  | { readonly op: "start" }
  | { readonly op: "complete"; readonly id: HostedLinkingSessionId; readonly ticket: string }
  | { readonly op: "cancel"; readonly id: HostedLinkingSessionId }
  | { readonly op: "expire"; readonly id: HostedLinkingSessionId }
  | { readonly op: "advanceClock" };

type Reply =
  | {
      readonly ok: true;
      readonly op: "start";
      readonly id: HostedLinkingSessionId;
      readonly ticket: string;
    }
  | { readonly ok: true; readonly op: "complete" | "cancel" | "expire" | "advanceClock" }
  | { readonly ok: false; readonly tag: string; readonly detail: string };

interface SessionSnap {
  readonly id: string;
  readonly status: string;
  readonly connectionId: string | null;
}

interface Snap {
  readonly sessions: ReadonlyArray<SessionSnap>;
  readonly lockCount: number;
  readonly connectionIds: ReadonlyArray<string>;
}

interface State {
  readonly known: Array<{ readonly id: HostedLinkingSessionId; readonly ticket: string }>;
  clockMovedPastWindow: boolean;
}

const EncryptionTestLayer = ConnectionCredentialEncryption.forKey(
  ConnectionEncryptionKey.fromBytes({
    bytes: new TextEncoder().encode("abcdefghijklmnopqrstuvwxyz012345"),
    keyVersion: 1,
  }),
);

const DataLayer = Layer.merge(ConnectionRepository.layer, HostedLinkingRepository.layer).pipe(
  Layer.provideMerge(ConnectionsDatabaseTest),
);

const ConnectionsTestLayer = ConnectionsLive.pipe(
  Layer.provideMerge(DataLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(NodeCrypto.layer),
);

const HostedLinkingTestLayer = HostedLinkingLive.pipe(
  Layer.provideMerge(ConnectionsTestLayer),
  Layer.provideMerge(TestClock.layer()),
  Layer.provide(NodeCrypto.layer),
);

const startInput = Effect.runSync(
  Schema.decodeEffect(StartHostedLinkingInput)({
    provider: decodeProviderKey("yahoo"),
  }),
);

const sessionCookie = Redacted.make("T=tear-token; Y=tear-user");

type RuntimeServices = HostedLinking | Connections | ConnectionsDatabase | TestClock.TestClock;

let sharedRuntime: ManagedRuntime.ManagedRuntime<RuntimeServices, unknown> | undefined;
let trialSeq = 0;

function getRuntime(): ManagedRuntime.ManagedRuntime<RuntimeServices, unknown> {
  sharedRuntime ??= ManagedRuntime.make(HostedLinkingTestLayer);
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
  readonly runtime: ManagedRuntime.ManagedRuntime<RuntimeServices, unknown>;
}

const hostedLinkingHost = host<TrialApp, Act, Reply, Snap>({
  open: async () => {
    const runtime = getRuntime();
    trialSeq += 1;
    await runtime.runPromise(TestClock.setTime(1_760_000_000_000));
    return {
      owner: decodeUserId(`tear-hosted-${String(trialSeq)}`),
      runtime,
    };
  },
  act: async (app, action): Promise<Reply> => {
    const eff = Effect.gen(function* () {
      const hosted = yield* HostedLinking;
      switch (action.op) {
        case "start": {
          const started = yield* hosted.start(app.owner, startInput);
          return {
            ok: true as const,
            op: "start" as const,
            id: started.session.id,
            ticket: Redacted.value(started.ticket),
          };
        }
        case "complete": {
          yield* hosted.complete(app.owner, {
            id: action.id,
            ticket: action.ticket,
            provider: decodeProviderKey("yahoo"),
            session: sessionCookie,
          });
          return { ok: true as const, op: "complete" as const };
        }
        case "cancel": {
          yield* hosted.cancel(app.owner, [{ id: action.id }]);
          return { ok: true as const, op: "cancel" as const };
        }
        case "expire": {
          yield* hosted.expire(app.owner, [{ id: action.id }]);
          return { ok: true as const, op: "expire" as const };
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
    );
    return app.runtime.runPromise(eff);
  },
  observe: async (app): Promise<Snap> =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const db = yield* ConnectionsDatabase;
        const connections = yield* Connections;
        const rows = yield* db
          .select({
            id: hostedLinkingSessions.id,
            status: hostedLinkingSessions.status,
            connectionId: hostedLinkingSessions.connectionId,
          })
          .from(hostedLinkingSessions)
          .where(eq(hostedLinkingSessions.userId, app.owner));
        const locks = yield* db
          .select({ sessionId: hostedLinkingSessionLocks.sessionId })
          .from(hostedLinkingSessionLocks)
          .where(eq(hostedLinkingSessionLocks.userId, app.owner));
        const owned = yield* connections.list(app.owner);
        return {
          sessions: rows.map((row) => ({
            id: row.id,
            status: row.status,
            connectionId: row.connectionId,
          })),
          lockCount: locks.length,
          connectionIds: owned.map((connection) => connection.id),
        };
      }),
    ),
});

export default test<Act, State, { readonly app: typeof hostedLinkingHost }>({
  id: "hosted-linking-concurrency",
  maxSteps: 14,
  concurrency: 2,
  hosts: { app: hostedLinkingHost },
  state: () => ({ known: [], clockMovedPastWindow: false }),
  choices(w): Array<Choice<Act>> {
    const items: Array<Choice<Act>> = [
      choice<Act>({ op: "start" }, 3),
      choice<Act>({ op: "advanceClock" }, 1),
    ];
    const latest = w.state.known[w.state.known.length - 1];
    if (latest !== undefined) {
      items.push(
        choice<Act>({ op: "complete", id: latest.id, ticket: latest.ticket }, 2),
        choice<Act>({ op: "cancel", id: latest.id }, 2),
        choice<Act>({ op: "expire", id: latest.id }, 2),
      );
    }
    return items;
  },
  act(w, action) {
    if (action.op === "advanceClock") {
      w.state.clockMovedPastWindow = true;
    }
    w.hosts.app.send(action);
  },
  reply(w, _sent, rawReply) {
    if (!isReply(rawReply)) {
      return;
    }
    if (rawReply.ok) {
      if (rawReply.op === "start") {
        w.state.known.push({ id: rawReply.id, ticket: rawReply.ticket });
      }
      return;
    }
    assert(
      rawReply.tag !== "hosted_linking.persistence_failed",
      "no-persistence-failure",
      `Unexpected persistence failure / rejected workflow transition: ${rawReply.tag} (${rawReply.detail})`,
    );
  },
  check(w) {
    const snap = w.snapshots.app;
    const active = snap.sessions.filter(
      (session) => session.status === "active" || session.status === "completing",
    );
    assert(
      active.length <= 1,
      "at-most-one-active-session",
      `Expected at most 1 active/completing session, found ${String(active.length)}`,
    );
    expect(snap.lockCount, "lock-matches-active-session").toEqual(active.length);

    if (!w.state.clockMovedPastWindow) {
      assert(
        snap.sessions.length <= hostedLinkingStartsPerWindow,
        "rate-limit-enforced",
        `Expected at most ${String(hostedLinkingStartsPerWindow)} sessions in one window, found ${String(snap.sessions.length)}`,
      );
    }

    const connectionSet = new Set(snap.connectionIds);
    for (const session of snap.sessions) {
      if (session.status === "completed") {
        assert(
          session.connectionId !== null && connectionSet.has(session.connectionId),
          "completed-session-owns-connection",
          `Completed session ${session.id} references missing connection ${String(session.connectionId)}`,
        );
      } else if (
        session.status === "cancelled" ||
        session.status === "expired" ||
        session.status === "failed"
      ) {
        assert(
          session.connectionId === null,
          "non-completed-terminal-has-no-connection",
          `Terminal session ${session.id} (${session.status}) should not hold connectionId`,
        );
      }
    }
  },
});
