import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { decodeUserId, type UserId } from "@lineupgrade/backend/auth/User";
import { eq } from "drizzle-orm";
import {
  Array as EffectArray,
  DateTime,
  Duration,
  Effect,
  Layer,
  ManagedRuntime,
  Redacted,
} from "effect";

import { UserDirectory } from "#contexts/auth/UserDirectory.ts";
import type { ConnectionId } from "#contexts/connections/Connection.ts";
import { Connections } from "#contexts/connections/Connections.ts";
import { ConnectionCredentialEncryption } from "#contexts/connections/internal/ConnectionCredentialEncryption.ts";
import { ConnectionEncryptionKey } from "#contexts/connections/internal/ConnectionEncryptionKey.ts";
import { ConnectionRepository } from "#contexts/connections/internal/ConnectionRepository.ts";
import { ConnectionsDatabase } from "#contexts/connections/internal/ConnectionsDatabase.ts";
import { ConnectionsDatabaseTest } from "#contexts/connections/internal/ConnectionsDatabaseTest.ts";
import { ConnectionsLive } from "#contexts/connections/internal/ConnectionsLive.ts";
import { notifications } from "#contexts/connections/internal/IncidentTables.ts";
import { NotificationsLive } from "#contexts/connections/internal/NotificationsRepository.ts";
import { ProviderFakeTest } from "#contexts/connections/internal/ProviderFakeTest.ts";
import { Notifications } from "#contexts/connections/Notifications.ts";
import { decodeProviderKey } from "#contexts/connections/ProviderKey.ts";
import { EmailDelivery, EmailDeliveryFailed, type EmailMessage } from "#email/EmailDelivery.ts";

type Act =
  | { readonly op: "run"; readonly offsetMinutes: number }
  | { readonly op: "reconnect" }
  | { readonly op: "disconnect" };

type Reply =
  | {
      readonly ok: true;
      readonly op: Act["op"];
      readonly sent?: number;
    }
  | { readonly ok: false; readonly tag: string; readonly detail: string };

interface Snap {
  readonly statuses: ReadonlyArray<string>;
  readonly deliveredCount: number;
  readonly attempts: number;
}

interface State {
  resolved: boolean;
  totalSentReported: number;
}

const deliveredByOwner = new Map<string, number>();
let emailCallSeq = 0;

const sendOne = (message: EmailMessage): Effect.Effect<void, EmailDeliveryFailed> =>
  Effect.gen(function* () {
    emailCallSeq += 1;
    const callIndex = emailCallSeq;
    const delayMs = callIndex % 2 === 1 ? 15 : 2;
    yield* Effect.sleep(Duration.millis(delayMs));
    if (callIndex % 3 === 0) {
      return yield* EmailDeliveryFailed.make({
        reason: "unavailable",
        detail: "transient-outage",
      });
    }
    const key = message.to;
    deliveredByOwner.set(key, (deliveredByOwner.get(key) ?? 0) + 1);
  });

const StaggeredEmailDeliveryTest = Layer.succeed(EmailDelivery)({
  send: sendOne,
  sendMany: (messages: ReadonlyArray<EmailMessage>) =>
    Effect.forEach(
      messages,
      (message) =>
        sendOne(message).pipe(
          Effect.as({ _tag: "sent" as const }),
          Effect.catch((error) =>
            Effect.succeed({ _tag: "failed" as const, reason: error.reason }),
          ),
        ),
      { concurrency: "unbounded" },
    ),
});

const UserDirectoryTest = Layer.succeed(UserDirectory)({
  emailsFor: (userIds) =>
    Effect.succeed(
      EffectArray.map(userIds, (userId) => ({ userId, email: `${userId}@example.com` })),
    ),
});

const EncryptionTestLayer = ConnectionCredentialEncryption.forKey(
  ConnectionEncryptionKey.fromBytes({
    bytes: new TextEncoder().encode("abcdefghijklmnopqrstuvwxyz012345"),
    keyVersion: 1,
  }),
).pipe(Layer.provide(NodeCrypto.layer));

const DatabaseLayer = ConnectionsDatabaseTest.pipe(Layer.orDie);
const ConnectionRepositoryTest = ConnectionRepository.layer.pipe(Layer.provide(DatabaseLayer));
const ConnectionsTest = ConnectionsLive.pipe(
  Layer.provide(ConnectionRepositoryTest),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
);
const NotificationsTest = NotificationsLive.pipe(
  Layer.provide(DatabaseLayer),
  Layer.provide(UserDirectoryTest),
  Layer.provide(StaggeredEmailDeliveryTest),
);

const NotificationsModelLayer = Layer.mergeAll(
  ConnectionsTest,
  ConnectionRepositoryTest,
  NotificationsTest,
  DatabaseLayer,
).pipe(Layer.provide(EncryptionTestLayer), Layer.provide(NodeCrypto.layer), Layer.orDie);

type RuntimeServices = Connections | ConnectionRepository | Notifications | ConnectionsDatabase;

let sharedRuntime: ManagedRuntime.ManagedRuntime<RuntimeServices, never> | undefined;
let trialSeq = 0;

function getRuntime(): ManagedRuntime.ManagedRuntime<RuntimeServices, never> {
  sharedRuntime ??= ManagedRuntime.make(NotificationsModelLayer);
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
  readonly baseAt: DateTime.Utc;
  readonly runtime: ManagedRuntime.ManagedRuntime<RuntimeServices, never>;
}

const notificationsHost = host<TrialApp, Act, Reply, Snap>({
  open: async () => {
    const runtime = getRuntime();
    trialSeq += 1;
    const seq = trialSeq;
    const owner = decodeUserId(`tear-notif-${String(seq)}`);
    deliveredByOwner.set(`${owner}@example.com`, 0);
    const seeded = await runtime.runPromise(
      Effect.gen(function* () {
        const connections = yield* Connections;
        const repository = yield* ConnectionRepository;
        const linked = yield* connections.link(owner, [
          { provider: decodeProviderKey("yahoo"), session: Redacted.make("T=notif-tear") },
        ]);
        const connection = linked[0];
        if (
          connection === undefined ||
          connection.status !== "ready" ||
          connection.credentialGeneration === undefined
        ) {
          throw new Error("Expected ready connection");
        }
        yield* repository.markReconnectRequired(owner, [
          { id: connection.id, expectedGeneration: connection.credentialGeneration },
        ]);
        const baseAt = yield* DateTime.now;
        return { connectionId: connection.id, baseAt };
      }).pipe(Effect.orDie),
    );
    return {
      owner,
      connectionId: seeded.connectionId,
      baseAt: seeded.baseAt,
      runtime,
    };
  },
  act: async (app, action): Promise<Reply> =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const connections = yield* Connections;
        const runner = yield* Notifications;
        switch (action.op) {
          case "run": {
            const at = DateTime.addDuration(app.baseAt, Duration.minutes(action.offsetMinutes));
            const summary = yield* runner.run(10, at);
            return { ok: true as const, op: action.op, sent: summary.sent };
          }
          case "reconnect":
            yield* connections.completeReconnect(app.owner, [
              {
                id: app.connectionId,
                provider: decodeProviderKey("yahoo"),
                session: Redacted.make("T=notif-reconnected"),
              },
            ]);
            return { ok: true as const, op: action.op };
          case "disconnect":
            yield* connections.disconnect(app.owner, [{ id: app.connectionId }]);
            return { ok: true as const, op: action.op };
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
        const database = yield* ConnectionsDatabase;
        const rows = yield* database
          .select({ status: notifications.status, attempts: notifications.attempts })
          .from(notifications)
          .where(eq(notifications.userId, app.owner));
        return {
          statuses: EffectArray.map(rows, (row) => row.status),
          deliveredCount: deliveredByOwner.get(`${app.owner}@example.com`) ?? 0,
          attempts: rows[0]?.attempts ?? 0,
        };
      }),
    ),
});

export default test<Act, State, { readonly app: typeof notificationsHost }>({
  id: "notifications-delivery-concurrency",
  maxSteps: 10,
  concurrency: 2,
  hosts: { app: notificationsHost },
  state: () => ({ resolved: false, totalSentReported: 0 }),
  choices(w): Array<Choice<Act>> {
    const items: Array<Choice<Act>> = [
      choice<Act>({ op: "run", offsetMinutes: 0 }, 3),
      choice<Act>({ op: "run", offsetMinutes: 15 }, 2),
    ];
    if (!w.state.resolved) {
      items.push(choice<Act>({ op: "reconnect" }, 1));
      items.push(choice<Act>({ op: "disconnect" }, 1));
    }
    return items;
  },
  act(w, action) {
    if (action.op === "reconnect" || action.op === "disconnect") {
      w.state.resolved = true;
    }
    w.hosts.app.send(action);
  },
  reply(w, _sent, rawReply) {
    if (!isReply(rawReply)) {
      return;
    }
    if (rawReply.ok && rawReply.op === "run" && rawReply.sent !== undefined) {
      w.state.totalSentReported += rawReply.sent;
    }
    if (!rawReply.ok) {
      assert(
        rawReply.tag !== "notifications.failed",
        "no-notifications-failure",
        `Unexpected notifications failure: ${rawReply.tag} (${rawReply.detail})`,
      );
    }
  },
  check(w) {
    const snap = w.snapshots.app;
    assert(
      snap.statuses.length === 1,
      "single-notification-row",
      `Expected exactly 1 notification row per incident, saw ${String(snap.statuses.length)}`,
    );
    assert(
      snap.deliveredCount <= 1,
      "at-most-once-email-delivery",
      `Expected at most 1 delivered email per incident, saw ${String(snap.deliveredCount)}`,
    );
    if (snap.statuses[0] === "sent") {
      assert(
        snap.deliveredCount === 1 && snap.attempts >= 1,
        "sent-implies-delivered",
        `Notification status is sent but deliveredCount=${String(snap.deliveredCount)}, attempts=${String(snap.attempts)}`,
      );
    }
  },
});
