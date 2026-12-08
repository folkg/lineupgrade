import { assert, it } from "@effect/vitest";
import { Automation, type AutomationShape } from "@lineupgrade/backend/connections/Automation";
import { LineupRunId } from "@lineupgrade/backend/connections/LineupRun";
import {
  LineupDispatcher,
  LineupWorker,
  type LineupDispatcherShape,
  type LineupWorkerShape,
} from "@lineupgrade/backend/connections/LineupWork";
import {
  Notifications,
  type NotificationsShape,
} from "@lineupgrade/backend/connections/Notifications";
import {
  TransactionPlanService,
  type TransactionPlanServiceShape,
} from "@lineupgrade/backend/connections/TransactionPlans";
import { FeedbackPersistenceFailed } from "@lineupgrade/backend/feedback/Feedback";
import {
  FeedbackRetention,
  type FeedbackRetentionShape,
} from "@lineupgrade/backend/feedback/FeedbackRetention";
import {
  correlateRequestEffect,
  makeRequestContext,
  RequestContext,
} from "@lineupgrade/backend/runtime/RequestContext";
import { Clock, ConfigProvider, Effect, Layer, Schema } from "effect";
import { String as EffectString } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";

import { type GoogleJwk } from "./googleOidc.ts";
import { makeLineupWorkerHandler } from "./lineupWorker.ts";

const UnknownJson = Schema.fromJsonString(Schema.Unknown);
const WorkerResponseSchema = Schema.Struct({
  status: Schema.String,
  action: Schema.String,
  failedStages: Schema.optional(Schema.Array(Schema.String)),
});

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return EffectString.replace(
    /\//gu,
    "_",
  )(EffectString.replace(/\+/gu, "-")(EffectString.replace(/=/gu, "")(btoa(binary))));
}

async function generateSigningFixture(): Promise<{
  readonly privateKey: CryptoKey;
  readonly publicJwk: GoogleJwk & { readonly kid: string };
}> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    privateKey: pair.privateKey,
    publicJwk: {
      kty: exported.kty ?? "RSA",
      kid: "test-oidc-key-1",
      alg: "RS256",
      use: "sig",
      ...(exported.n === undefined ? {} : { n: exported.n }),
      ...(exported.e === undefined ? {} : { e: exported.e }),
      ...(exported.ext === undefined ? {} : { ext: exported.ext }),
    },
  };
}

function signOidcJwt(
  privateKey: CryptoKey,
  kid: string,
  claims: Readonly<Record<string, unknown>>,
): Effect.Effect<string, Schema.SchemaError> {
  return Effect.gen(function* () {
    const headerJson = yield* Schema.encodeEffect(UnknownJson)({ alg: "RS256", typ: "JWT", kid });
    const payloadJson = yield* Schema.encodeEffect(UnknownJson)(claims);
    const encodedHeader = encodeBase64Url(new TextEncoder().encode(headerJson));
    const encodedPayload = encodeBase64Url(new TextEncoder().encode(payloadJson));
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = yield* Effect.promise(() =>
      crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        privateKey,
        new Uint8Array(new TextEncoder().encode(signingInput)),
      ),
    );
    return `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`;
  });
}

function makeWorkerTestHarness(options: {
  readonly env: Readonly<Record<string, string>>;
  readonly publicJwk?: GoogleJwk;
  readonly notifications?: NotificationsShape;
  readonly feedbackRetention?: FeedbackRetentionShape;
  readonly automation?: AutomationShape;
}): (request: Request) => Promise<Response> {
  const idleWorker: LineupWorkerShape = {
    deliver: () => Effect.succeed({ stopped: [] }),
  };
  const idleDispatcher: LineupDispatcherShape = {
    dispatchRequest: () => Effect.succeed("queued"),
    dispatchPending: () => Effect.succeed({ delivered: 0, pending: 0 }),
    repair: () => Effect.succeed({ delivered: 0, pending: 0 }),
  };
  const idleAutomation: AutomationShape = options.automation ?? {
    run: () =>
      Effect.succeed({
        pausesExpired: 0,
        eligibleTeams: 0,
        scheduledRuns: 0,
        delivered: 0,
        pending: 0,
        dueMoves: 0,
        dueIncluded: 0,
        dueRefused: 0,
        dueInProgress: 0,
        retention: {
          diagnostics: 0,
          attempts: 0,
          writeIntents: 0,
          runs: 0,
          requests: 0,
          deliveries: 0,
          scheduleObservations: 0,
          hostedLinkingSessions: 0,
          moves: 0,
          plans: 0,
          sessions: 0,
          verifications: 0,
          consents: 0,
          registrations: 0,
        },
        credentialKeys: {
          currentKeyVersion: 1,
          retainedKeyVersions: [],
          usage: [],
          olderEnvelopes: 0,
          unreadableEnvelopes: 0,
        },
      }),
  };
  const idleNotifications: NotificationsShape = options.notifications ?? {
    run: () => Effect.succeed({ sent: 0, retried: 0, cancelled: 0, failed: 0 }),
  };
  const idleFeedbackRetention: FeedbackRetentionShape = options.feedbackRetention ?? {
    run: () => Effect.succeed({ reports: 0, quotas: 0 }),
  };
  const idlePlans: TransactionPlanServiceShape = {
    propose: () => Effect.die(new Error("plans unused")),
    proposeRefs: () => Effect.die(new Error("plans unused")),
    evaluateRefs: () => Effect.die(new Error("plans unused")),
    save: () => Effect.die(new Error("plans unused")),
    edit: () => Effect.die(new Error("plans unused")),
    discard: () => Effect.die(new Error("plans unused")),
    discardGroup: () => Effect.die(new Error("plans unused")),
    fix: () => Effect.die(new Error("plans unused")),
    retry: () => Effect.die(new Error("plans unused")),
    confirm: () => Effect.die(new Error("plans unused")),
    submit: () => Effect.die(new Error("plans unused")),
    runDue: () => Effect.die(new Error("plans unused")),
    runDueForTeam: (_team, at) =>
      Effect.succeed({
        at,
        counts: {
          plans: 0,
          claimed: 0,
          busy: 0,
          recovered: 0,
          unavailable: 0,
          moves: 0,
          executed: 0,
          pending: 0,
          failed: 0,
          skipped: 0,
          unknown: 0,
          retry: 0,
        },
      }),
    dispatchUpcoming: () => Effect.succeed({ dispatched: 0 }),
    readTimingPreference: () => Effect.die(new Error("plans unused")),
    saveTimingPreference: () => Effect.die(new Error("plans unused")),
    timeline: () => Effect.die(new Error("plans unused")),
    list: () => Effect.die(new Error("plans unused")),
    plan: () => Effect.die(new Error("plans unused")),
    counts: () => Effect.die(new Error("plans unused")),
  };
  const services = Layer.mergeAll(
    Layer.succeed(LineupWorker)(idleWorker),
    Layer.succeed(LineupDispatcher)(idleDispatcher),
    Layer.succeed(Automation)(idleAutomation),
    Layer.succeed(Notifications)(idleNotifications),
    Layer.succeed(FeedbackRetention)(idleFeedbackRetention),
    Layer.succeed(TransactionPlanService)(idlePlans),
    FetchHttpClient.layer,
  );

  const jwk = options.publicJwk;
  return makeLineupWorkerHandler({
    loadJwks: () => Effect.succeed({ keys: jwk === undefined ? [] : [jwk] }),
    run: <A, E>(
      request: Request,
      program: Effect.Effect<
        A,
        E,
        | LineupWorker
        | LineupDispatcher
        | Automation
        | Notifications
        | FeedbackRetention
        | TransactionPlanService
        | HttpClient.HttpClient
        | RequestContext
      >,
    ): Promise<A> =>
      Effect.gen(function* () {
        const correlated = yield* correlateRequestEffect(request);
        const context = yield* makeRequestContext(correlated.request);
        return yield* program.pipe(
          Effect.provide([
            services,
            Layer.succeed(RequestContext)(context),
            ConfigProvider.layer(ConfigProvider.fromUnknown(options.env)),
          ]),
        );
      }).pipe(Effect.runPromise),
  });
}

it.live("verifies Google OIDC tokens on the lineup worker endpoint", () =>
  Effect.gen(function* () {
    const fixture = yield* Effect.promise(() => generateSigningFixture());
    const audience = "https://worker.example.run.app";
    const serviceAccount = "queue-enqueuer@example.iam.gserviceaccount.com";
    const handler = makeWorkerTestHarness({
      publicJwk: fixture.publicJwk,
      env: {
        LINEUP_WORKER_ENABLED: "true",
        LINEUP_WORKER_URL: audience,
        LINEUP_QUEUE_SERVICE_ACCOUNT: serviceAccount,
        APP_ENV: "production",
      },
    });
    const runId = yield* Schema.decodeEffect(LineupRunId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a2");
    const payload = yield* Schema.encodeEffect(UnknownJson)({ action: "deliver", runs: [runId] });
    const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);

    const missingAuth = yield* Effect.promise(() =>
      handler(
        new Request(`${audience}/api/internal/lineup-worker`, { method: "POST", body: payload }),
      ),
    );
    assert.strictEqual(missingAuth.status, 401);

    const validJwt = yield* signOidcJwt(fixture.privateKey, fixture.publicJwk.kid, {
      iss: "https://accounts.google.com",
      aud: audience,
      email: serviceAccount,
      email_verified: true,
      exp: nowSeconds + 300,
    });
    const validResponse = yield* Effect.promise(() =>
      handler(
        new Request(`${audience}/api/internal/lineup-worker`, {
          method: "POST",
          headers: { authorization: `Bearer ${validJwt}` },
          body: payload,
        }),
      ),
    );
    assert.strictEqual(validResponse.status, 200);

    const wrongAudienceJwt = yield* signOidcJwt(fixture.privateKey, fixture.publicJwk.kid, {
      iss: "https://accounts.google.com",
      aud: "https://other.example.run.app",
      email: serviceAccount,
      email_verified: true,
      exp: nowSeconds + 300,
    });
    const wrongAudResponse = yield* Effect.promise(() =>
      handler(
        new Request(`${audience}/api/internal/lineup-worker`, {
          method: "POST",
          headers: { authorization: `Bearer ${wrongAudienceJwt}` },
          body: payload,
        }),
      ),
    );
    assert.strictEqual(wrongAudResponse.status, 403);

    const wrongEmailJwt = yield* signOidcJwt(fixture.privateKey, fixture.publicJwk.kid, {
      iss: "https://accounts.google.com",
      aud: audience,
      email: "attacker@example.iam.gserviceaccount.com",
      email_verified: true,
      exp: nowSeconds + 300,
    });
    const wrongEmailResponse = yield* Effect.promise(() =>
      handler(
        new Request(`${audience}/api/internal/lineup-worker`, {
          method: "POST",
          headers: { authorization: `Bearer ${wrongEmailJwt}` },
          body: payload,
        }),
      ),
    );
    assert.strictEqual(wrongEmailResponse.status, 403);

    const expiredJwt = yield* signOidcJwt(fixture.privateKey, fixture.publicJwk.kid, {
      iss: "https://accounts.google.com",
      aud: audience,
      email: serviceAccount,
      email_verified: true,
      exp: nowSeconds - 60,
    });
    const expiredResponse = yield* Effect.promise(() =>
      handler(
        new Request(`${audience}/api/internal/lineup-worker`, {
          method: "POST",
          headers: { authorization: `Bearer ${expiredJwt}` },
          body: payload,
        }),
      ),
    );
    assert.strictEqual(expiredResponse.status, 403);

    const tampered = `${EffectString.slice(0, -4)(validJwt)}AAAA`;
    const tamperedResponse = yield* Effect.promise(() =>
      handler(
        new Request(`${audience}/api/internal/lineup-worker`, {
          method: "POST",
          headers: { authorization: `Bearer ${tampered}` },
          body: payload,
        }),
      ),
    );
    assert.strictEqual(tamperedResponse.status, 403);
  }),
);

it.effect("fails closed in production when the expected worker service account is missing", () =>
  Effect.gen(function* () {
    const handler = makeWorkerTestHarness({
      env: {
        LINEUP_WORKER_ENABLED: "true",
        APP_ENV: "production",
      },
    });
    const response = yield* Effect.promise(() =>
      handler(
        new Request("https://worker.example.run.app/api/internal/lineup-worker", {
          method: "POST",
          body: '{"action":"tick"}',
        }),
      ),
    );
    assert.strictEqual(response.status, 503);
  }),
);

it.effect("isolates tick stages so feedback retention runs even if notifications fail", () =>
  Effect.gen(function* () {
    let feedbackRan = false;
    const handler = makeWorkerTestHarness({
      env: { LINEUP_WORKER_ENABLED: "true" },
      notifications: {
        run: () => Effect.die(new Error("Simulated notifications outage")),
      },
      feedbackRetention: {
        run: () =>
          Effect.sync(() => {
            feedbackRan = true;
            return { reports: 2, quotas: 0 };
          }).pipe(Effect.mapError((cause) => FeedbackPersistenceFailed.make({ cause }))),
      },
    });

    const response = yield* Effect.promise(() =>
      handler(
        new Request("https://worker.example.run.app/api/internal/lineup-worker", {
          method: "POST",
          body: '{"action":"tick"}',
        }),
      ),
    );
    const bodyText = yield* Effect.promise(() => response.text());
    const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(WorkerResponseSchema))(
      bodyText,
    );

    assert.isTrue(feedbackRan);
    assert.strictEqual(response.status, 503);
    assert.strictEqual(decoded.status, "partial_failure");
    assert.deepStrictEqual(decoded.failedStages, ["notifications"]);
  }),
);
