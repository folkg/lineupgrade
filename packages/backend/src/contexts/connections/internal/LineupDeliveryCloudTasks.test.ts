import { assert, it } from "@effect/vitest";
import { EffectString } from "@lineupkeep/collections";
import { ConfigProvider, Effect, Layer, Schema } from "effect";
import { Array as EffectArray } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { LineupRunId, LineupId } from "#contexts/connections/LineupRun.ts";
import { LineupDelivery } from "#contexts/connections/LineupWork.ts";
import layerTools from "#runtime/ProvideLayer.ts";
import { requestContextLayer } from "#runtime/RequestContext.ts";

import { LineupDeliveryCloudTasks } from "./LineupDeliveryCloudTasks.ts";

it.effect("enqueues deterministic Cloud Tasks deliveries with no credentials", () =>
  Effect.gen(function* () {
    const delivery = yield* LineupDelivery;
    const runId = yield* Schema.decodeEffect(LineupRunId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a2");
    const deliveryId = yield* Schema.decodeEffect(LineupId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a3");

    const firstOutcome = yield* delivery.enqueueMany([{ delivery: deliveryId, runs: [runId] }]);
    const secondOutcome = yield* delivery.enqueueMany([{ delivery: deliveryId, runs: [runId] }]);

    assert.deepStrictEqual(firstOutcome, [{ delivery: deliveryId, status: "enqueued" }]);
    assert.deepStrictEqual(secondOutcome, [{ delivery: deliveryId, status: "enqueued" }]);
    assert.strictEqual(requests.length, 3);
    const metadataRequests = EffectArray.filter(requests, (request) =>
      EffectString.includes(request.url, "metadata.google.internal"),
    );
    assert.strictEqual(metadataRequests.length, 1);
    const tasks = EffectArray.filter(requests, (request) =>
      EffectString.endsWith(request.url, "/tasks"),
    );
    assert.strictEqual(tasks.length, 2);
    const first = tasks[0];
    if (first === undefined) {
      return;
    }
    const body = someBody(first);
    const task = yield* Schema.decodeEffect(Schema.fromJsonString(TaskRequest))(body);
    assert.strictEqual(
      task.task.name,
      "projects/p/locations/us-central1/queues/lineup/tasks/deliveries-018f79ea-7d86-7c18-9b4a-8b4d0c9164a3-a1",
    );
    assert.strictEqual(task.task.httpRequest.url, "https://worker.test/api/internal/lineup-worker");
    assert.strictEqual(task.task.httpRequest.oidcToken.audience, "https://worker.test");
    assert.strictEqual(task.task.httpRequest.oidcToken.serviceAccountEmail, "queue@example.test");
    assert.strictEqual(
      atob(task.task.httpRequest.body),
      '{"action":"deliver","runs":["018f79ea-7d86-7c18-9b4a-8b4d0c9164a2"]}',
    );
    assert.notInclude(body, "cookie");
    assert.notInclude(body, "session");
  }).pipe(
    layerTools.provide(
      LineupDeliveryCloudTasks.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient)(sink)),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              LINEUP_CLOUD_TASKS_QUEUE: "projects/p/locations/us-central1/queues/lineup",
              LINEUP_WORKER_URL: "https://worker.test",
              LINEUP_QUEUE_SERVICE_ACCOUNT: "queue@example.test",
            }),
          ),
        ),
      ),
    ),
  ),
);

it.effect("retries a task that could not be created before reporting the delivery pending", () =>
  Effect.gen(function* () {
    const delivery = yield* LineupDelivery;
    const runId = yield* Schema.decodeEffect(LineupRunId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a2");
    const deliveryId = yield* Schema.decodeEffect(LineupId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a3");

    const outcomes = yield* delivery.enqueueMany([{ delivery: deliveryId, runs: [runId] }]);

    assert.deepStrictEqual(outcomes, [{ delivery: deliveryId, status: "enqueued" }]);
    assert.strictEqual(taskAttempts, 2);
  }).pipe(
    layerTools.provide(
      LineupDeliveryCloudTasks.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient)(retryingSink)),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              LINEUP_CLOUD_TASKS_QUEUE: "projects/p/locations/us-central1/queues/lineup",
              LINEUP_WORKER_URL: "https://worker.test",
              LINEUP_QUEUE_SERVICE_ACCOUNT: "queue@example.test",
            }),
          ),
        ),
      ),
    ),
  ),
);

const requests: Array<{ readonly url: string; readonly body: unknown }> = [];
let taskAttempts = 0;
const retryingSink = HttpClient.make((request) => {
  if (EffectString.includes(request.url, "metadata.google.internal")) {
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response('{"access_token":"metadata-token"}', {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  }
  taskAttempts += 1;
  const status = taskAttempts === 1 ? 503 : 200;
  return Effect.succeed(HttpClientResponse.fromWeb(request, new Response("{}", { status })));
});
const sink = HttpClient.make((request) => {
  requests.push({ url: request.url, body: request.body });
  if (EffectString.includes(request.url, "metadata.google.internal")) {
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response('{"access_token":"metadata-token"}', {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  }
  const status =
    EffectArray.filter(requests, (entry) => EffectString.endsWith(entry.url, "/tasks")).length === 1
      ? 409
      : 200;
  return Effect.succeed(HttpClientResponse.fromWeb(request, new Response("{}", { status })));
});

const TaskRequest = Schema.Struct({
  task: Schema.Struct({
    name: Schema.String,
    httpRequest: Schema.Struct({
      url: Schema.String,
      body: Schema.String,
      oidcToken: Schema.Struct({
        serviceAccountEmail: Schema.String,
        audience: Schema.String,
      }),
    }),
  }),
});

function someBody(request: { readonly body: unknown }): string {
  const body = request.body;
  if (
    typeof body !== "object" ||
    body === null ||
    !("_tag" in body) ||
    body._tag !== "Uint8Array" ||
    !("body" in body) ||
    !(body.body instanceof Uint8Array)
  ) {
    throw new Error("Expected a byte request body");
  }
  return new TextDecoder().decode(body.body);
}

const cloudTasksConfigLayer = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    LINEUP_CLOUD_TASKS_QUEUE: "projects/p/locations/us-central1/queues/lineup",
    LINEUP_WORKER_URL: "https://worker.test",
    LINEUP_QUEUE_SERVICE_ACCOUNT: "queue@example.test",
  }),
);

it.effect("uses distinct task names across attempts and repair dedupe keys", () => {
  const recorded: Array<{ readonly url: string; readonly body: unknown }> = [];
  const client = HttpClient.make((request) => {
    recorded.push({ url: request.url, body: request.body });
    if (EffectString.includes(request.url, "metadata.google.internal")) {
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response('{"access_token":"metadata-token","expires_in":3600}', {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
    }
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 })));
  });

  return Effect.gen(function* () {
    const delivery = yield* LineupDelivery;
    const runId = yield* Schema.decodeEffect(LineupRunId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a2");
    const deliveryId = yield* Schema.decodeEffect(LineupId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a3");

    yield* delivery.enqueueMany([{ delivery: deliveryId, runs: [runId], attempt: 2 }]);
    yield* delivery.enqueueMany([
      { delivery: deliveryId, runs: [runId], attempt: 1, dedupeKey: "repair-42" },
    ]);

    const taskRequests = EffectArray.filter(recorded, (entry) =>
      EffectString.endsWith(entry.url, "/tasks"),
    );
    assert.strictEqual(taskRequests.length, 2);
    const secondAttempt = yield* Schema.decodeEffect(Schema.fromJsonString(TaskRequest))(
      someBody(EffectArray.getUnsafe(taskRequests, 0)),
    );
    const repairAttempt = yield* Schema.decodeEffect(Schema.fromJsonString(TaskRequest))(
      someBody(EffectArray.getUnsafe(taskRequests, 1)),
    );
    assert.strictEqual(
      secondAttempt.task.name,
      "projects/p/locations/us-central1/queues/lineup/tasks/deliveries-018f79ea-7d86-7c18-9b4a-8b4d0c9164a3-a2",
    );
    assert.strictEqual(
      repairAttempt.task.name,
      "projects/p/locations/us-central1/queues/lineup/tasks/deliveries-018f79ea-7d86-7c18-9b4a-8b4d0c9164a3-repair-42",
    );
  }).pipe(
    layerTools.provide(
      LineupDeliveryCloudTasks.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient)(client)),
        Layer.provide(cloudTasksConfigLayer),
      ),
    ),
  );
});

it.effect("caches metadata tokens across expiry and refreshes after 401 responses", () => {
  let tokenSequence = 0;
  let forceUnauthorized = false;
  const authHeaders: Array<string | undefined> = [];
  const client = HttpClient.make((request) => {
    if (EffectString.includes(request.url, "metadata.google.internal")) {
      tokenSequence += 1;
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(`{"access_token":"token-${String(tokenSequence)}","expires_in":120}`, {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
    }
    authHeaders.push(request.headers["authorization"]);
    if (forceUnauthorized) {
      forceUnauthorized = false;
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, new Response("{}", { status: 401 })),
      );
    }
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 })));
  });

  return Effect.gen(function* () {
    const delivery = yield* LineupDelivery;
    const runId = yield* Schema.decodeEffect(LineupRunId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a2");
    const deliveryId = yield* Schema.decodeEffect(LineupId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a3");

    yield* delivery.enqueueMany([{ delivery: deliveryId, runs: [runId], attempt: 1 }]);
    yield* delivery.enqueueMany([{ delivery: deliveryId, runs: [runId], attempt: 2 }]);
    assert.strictEqual(tokenSequence, 1);

    yield* TestClock.adjust("70 seconds");
    yield* delivery.enqueueMany([{ delivery: deliveryId, runs: [runId], attempt: 3 }]);
    assert.strictEqual(tokenSequence, 2);

    forceUnauthorized = true;
    const retried = yield* delivery.enqueueMany([
      { delivery: deliveryId, runs: [runId], attempt: 4 },
    ]);
    assert.deepStrictEqual(retried, [{ delivery: deliveryId, status: "enqueued" }]);
    assert.strictEqual(tokenSequence, 3);
    assert.deepStrictEqual(authHeaders, [
      "Bearer token-1",
      "Bearer token-1",
      "Bearer token-2",
      "Bearer token-2",
      "Bearer token-3",
    ]);
  }).pipe(
    layerTools.provide(
      LineupDeliveryCloudTasks.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient)(client)),
        Layer.provide(cloudTasksConfigLayer),
      ),
    ),
  );
});

it.effect("reports per-delivery outcomes without failing healthy deliveries in the batch", () => {
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      if (EffectString.includes(request.url, "metadata.google.internal")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response('{"access_token":"metadata-token"}', {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      const body = someBody(request);
      const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(TaskRequest))(body);
      const status = EffectString.includes(decoded.task.name, "64a4") ? 400 : 200;
      return HttpClientResponse.fromWeb(request, new Response("{}", { status }));
    }).pipe(Effect.orDie),
  );

  return Effect.gen(function* () {
    const delivery = yield* LineupDelivery;
    const runId = yield* Schema.decodeEffect(LineupRunId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a2");
    const goodId = yield* Schema.decodeEffect(LineupId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a3");
    const badId = yield* Schema.decodeEffect(LineupId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a4");

    const outcomes = yield* delivery.enqueueMany([
      { delivery: goodId, runs: [runId], attempt: 1 },
      { delivery: badId, runs: [runId], attempt: 1 },
    ]);

    assert.strictEqual(outcomes.length, 2);
    assert.deepStrictEqual(outcomes[0], { delivery: goodId, status: "enqueued" });
    assert.strictEqual(outcomes[1]?.delivery, badId);
    assert.strictEqual(outcomes[1]?.status, "failed");
    if (outcomes[1]?.status === "failed") {
      assert.strictEqual(outcomes[1].error.reason, "rejected");
    }
  }).pipe(
    layerTools.provide(
      LineupDeliveryCloudTasks.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient)(client)),
        Layer.provide(cloudTasksConfigLayer),
      ),
    ),
  );
});

it.effect(
  "derives the worker audience and URL from RequestContext when LINEUP_WORKER_URL is unset",
  () => {
    const captured: Array<{ readonly url: string; readonly body: unknown }> = [];
    const client = HttpClient.make((request) => {
      captured.push({ url: request.url, body: request.body });
      if (EffectString.includes(request.url, "metadata.google.internal")) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response('{"access_token":"metadata-token"}', {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          ),
        );
      }
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 })),
      );
    });

    return Effect.gen(function* () {
      const delivery = yield* LineupDelivery;
      const runId = yield* Schema.decodeEffect(LineupRunId)("018f79ea-7d86-7c18-9b4a-8b4d0c9164a2");
      const deliveryId = yield* Schema.decodeEffect(LineupId)(
        "018f79ea-7d86-7c18-9b4a-8b4d0c9164a3",
      );

      const outcomes = yield* delivery.enqueueMany([{ delivery: deliveryId, runs: [runId] }]);
      assert.deepStrictEqual(outcomes, [{ delivery: deliveryId, status: "enqueued" }]);
      const taskRequest = EffectArray.findFirst(captured, (entry) =>
        EffectString.endsWith(entry.url, "/tasks"),
      );
      if (taskRequest._tag !== "Some") {
        assert.fail("Expected Cloud Tasks creation request");
        return;
      }
      const body = someBody(taskRequest.value);
      const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(TaskRequest))(body);
      assert.strictEqual(
        decoded.task.httpRequest.url,
        "https://worker.example.run.app/api/internal/lineup-worker",
      );
      assert.strictEqual(
        decoded.task.httpRequest.oidcToken.audience,
        "https://worker.example.run.app",
      );
    }).pipe(
      layerTools.provide(
        Layer.mergeAll(
          LineupDeliveryCloudTasks.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient)(client)),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                  LINEUP_CLOUD_TASKS_QUEUE: "projects/p/locations/us-central1/queues/lineup",
                  LINEUP_QUEUE_SERVICE_ACCOUNT: "queue@example.test",
                }),
              ),
            ),
          ),
          requestContextLayer({
            request: new Request("http://127.0.0.1:8080/api/internal/lineup-worker", {
              headers: {
                "x-forwarded-proto": "https",
                "x-forwarded-host": "worker.example.run.app",
              },
            }),
            requestId: "worker-origin-test",
          }),
        ),
      ),
    );
  },
);
