import { rejects } from "node:assert/strict";

import { assert, it } from "@effect/vitest";
import { Array as EffectArray, Effect, Option, Schema, Tracer } from "effect";
import { expect, it as vitestIt } from "vitest";

import { BackendRuntime } from "./BackendRuntime.ts";
import { RequestContext } from "./RequestContext.ts";

it.effect("runs a backend program with context derived from its request", () =>
  withTestRuntime((runtime) =>
    Effect.gen(function* () {
      const request = new Request("http://localhost/connections", {
        headers: { "x-request-id": "request-1" },
      });

      const result = yield* Effect.promise(() =>
        runtime.run(readRequestId(), request, "connections.list"),
      );

      assert.strictEqual(result, "request-1");
    }),
  ),
);

it.effect("creates an operation span with request context", () =>
  withTestRuntime((runtime) =>
    Effect.gen(function* () {
      const request = new Request("http://localhost/connections", {
        method: "POST",
        headers: {
          traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01",
          "x-request-id": "request-1",
        },
      });

      const span = yield* Effect.promise(() =>
        runtime.run(Effect.currentSpan, request, "connections.update"),
      );

      assert.strictEqual(span.name, "connections.update");
      assert.strictEqual(span.kind, "server");
      assert.strictEqual(span.traceId, "0af7651916cd43dd8448eb211c80319c");
      assert.strictEqual(Option.getOrThrow(span.parent).spanId, "b7ad6b7169203331");
      assert.strictEqual(span.attributes.get("request.id"), "request-1");
      assert.strictEqual(span.attributes.get("app.operation"), "connections.update");
      assert.strictEqual(span.attributes.get("app.outcome"), "success");
      assert.isFalse(span.attributes.has("http.request.method"));
      assert.isFalse(span.attributes.has("url.path"));
      assert.strictEqual(span.status._tag, "Ended");
    }),
  ),
);

it.effect("continues the Cloud Run trace context when no W3C parent is provided", () =>
  withTestRuntime((runtime) =>
    Effect.gen(function* () {
      const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
      const request = new Request("http://localhost/connections", {
        headers: {
          "x-cloud-trace-context": `${traceId}/1234567890123456;o=1`,
          "x-request-id": "request-1",
        },
      });

      const operationSpan = yield* Effect.promise(() =>
        runtime.run(Effect.currentSpan, request, "connections.list"),
      );

      assert.strictEqual(operationSpan.traceId, traceId);
      const cloudRunSpan = operationSpan.parent.pipe(Option.getOrThrow);
      assert.strictEqual(cloudRunSpan.spanId, "000462d53c8abac0");
    }),
  ),
);

it.effect("parents backend operations to the enclosing HTTP request span", () =>
  withTestRuntime((runtime) =>
    Effect.gen(function* () {
      const request = new Request("http://localhost/connections");
      let operationSpan: Tracer.Span | undefined;

      const response = yield* Effect.promise(() =>
        runtime.runHttpHandler(request, async (tracedRequest) => {
          operationSpan = await runtime.run(Effect.currentSpan, tracedRequest, "connections.list");
          return new Response(undefined, { status: 204 });
        }),
      );

      assert.strictEqual(response.status, 204);
      assert.isDefined(operationSpan);
      assert.strictEqual(
        operationSpan.parent.pipe(Option.getOrThrow).traceId,
        operationSpan.traceId,
      );
    }),
  ),
);

it.effect("rejects the promise when the backend program fails", () =>
  withTestRuntime((runtime) =>
    Effect.gen(function* () {
      const request = new Request("http://localhost/connections");
      const program = Effect.fail(BackendRuntimeTestError.make({}));

      const assertion = rejects(
        runtime.run(program, request, "connections.list"),
        BackendRuntimeTestError,
      );

      yield* Effect.promise(() => assertion);
    }),
  ),
);

it.effect("hands after-response work to the platform once the response is ready", () =>
  Effect.gen(function* () {
    const extended: Array<Promise<unknown>> = [];
    const completed: Array<string> = [];
    const request = new Request("http://localhost/connections");

    const response = yield* withTestRuntime(
      (runtime) =>
        Effect.gen(function* () {
          const response = yield* Effect.promise(() =>
            runtime.runHttpHandler(request, () => {
              completed.push("response");
              return Promise.resolve(new Response("ok"));
            }),
          );
          yield* awaitPromises(extended);
          return response;
        }),
      {
        waitUntil: (promise) => extended.push(promise),
        afterResponse: Effect.sync(() => completed.push("after response")),
      },
    );

    assert.strictEqual(response.status, 200);
    assert.strictEqual(extended.length, 1);
    assert.deepStrictEqual(completed, ["response", "after response"]);
  }),
);

it.effect("finishes in-flight requests before releasing resources on dispose", () =>
  Effect.gen(function* () {
    const events: Array<string> = [];
    const handler = Promise.withResolvers<Response>();
    const runtime = yield* Effect.acquireRelease(
      Effect.sync(() => BackendRuntime.makeTest()),
      (runtime) =>
        Effect.promise(async () => {
          handler.resolve(new Response("ok"));
          await runtime.dispose();
        }),
    );
    const request = new Request("http://localhost/connections");
    const response = runtime.runHttpHandler(request, () => handler.promise);

    const disposed = runtime.dispose().then(() => events.push("disposed"));
    events.push("response sent");
    handler.resolve(new Response("ok"));
    yield* awaitPromises<unknown>([response, disposed]);

    assert.deepStrictEqual(events, ["response sent", "disposed"]);
  }),
);

it.effect("extends platform lifetime for reports and drains them before disposal", () =>
  Effect.gen(function* () {
    const extended: Array<Promise<unknown>> = [];
    const events: Array<string> = [];
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const runtime = yield* Effect.acquireRelease(
      Effect.sync(() =>
        BackendRuntime.makeTest({
          waitUntil: (work) => extended.push(work),
          afterResponse: Effect.sync(() => events.push("flushed")),
        }),
      ),
      (runtime) =>
        Effect.gen(function* () {
          finish.resolve();
          yield* Effect.promise(() => runtime.dispose());
          yield* awaitPromises(extended);
        }),
    );
    runtime.runBackground(
      Effect.gen(function* () {
        started.resolve();
        yield* Effect.promise(() => finish.promise);
        events.push("reported");
      }),
      new Request("https://example.test/"),
      "telemetry.server_error",
    );

    yield* Effect.promise(() => started.promise);
    const disposed = runtime.dispose().then(() => events.push("disposed"));
    assert.strictEqual(extended.length, 1);
    assert.deepStrictEqual(events, []);

    finish.resolve();
    yield* awaitPromises([disposed, ...extended]);

    assert.deepStrictEqual(events, ["reported", "flushed", "disposed"]);
  }),
);

it.effect("owns a failed background report without rejecting platform work", () =>
  Effect.gen(function* () {
    const extended: Array<Promise<unknown>> = [];
    const runtime = yield* Effect.acquireRelease(
      Effect.sync(() => BackendRuntime.makeTest({ waitUntil: (work) => extended.push(work) })),
      (runtime) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => runtime.dispose());
          yield* awaitPromises(extended);
        }),
    );
    runtime.runBackground(
      Effect.fail(BackendRuntimeTestError.make({})),
      new Request("https://example.test/"),
      "telemetry.server_error",
    );

    yield* Effect.promise(() => runtime.dispose());
    yield* awaitPromises(extended);

    assert.strictEqual(extended.length, 1);
  }),
);

vitestIt("interrupts an in-flight program when the request signal aborts", async () => {
  const runtime = BackendRuntime.makeTest();
  try {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    let interrupted = false;
    const request = new Request("http://localhost/connections", {
      headers: { "x-request-id": "abort-1" },
      signal: controller.signal,
    });

    const execution = runtime.run(
      Effect.sync(() => started.resolve()).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            interrupted = true;
          }),
        ),
      ),
      request,
      "connections.list",
    );
    const rejection = rejects(execution);

    await started.promise;
    controller.abort();
    await rejection;

    expect(interrupted).toBe(true);
  } finally {
    await runtime.dispose();
  }
});

vitestIt(
  "rejects without entering the program when the request signal is already aborted",
  async () => {
    const runtime = BackendRuntime.makeTest();
    try {
      const controller = new AbortController();
      controller.abort();
      let entered = false;
      const request = new Request("http://localhost/connections", {
        headers: { "x-request-id": "abort-2" },
        signal: controller.signal,
      });

      await rejects(
        runtime.run(
          Effect.sync(() => {
            entered = true;
            return "done";
          }),
          request,
          "connections.list",
        ),
      );

      expect(entered).toBe(false);
    } finally {
      await runtime.dispose();
    }
  },
);

vitestIt("keeps background work running when the request signal aborts", async () => {
  const extended: Array<Promise<unknown>> = [];
  const finish = Promise.withResolvers<void>();
  const runtime = BackendRuntime.makeTest({ waitUntil: (work) => extended.push(work) });
  try {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    let completed = false;
    const request = new Request("https://example.test/", {
      headers: { "x-request-id": "abort-bg" },
      signal: controller.signal,
    });

    runtime.runBackground(
      Effect.gen(function* () {
        started.resolve();
        yield* Effect.promise(() => finish.promise);
        completed = true;
      }),
      request,
      "telemetry.server_error",
    );

    await started.promise;
    controller.abort();
    finish.resolve();
    await runtime.dispose();
    await Promise.all(extended);

    expect(completed).toBe(true);
  } finally {
    finish.resolve();
    await runtime.dispose();
    await Promise.allSettled(extended);
  }
});

function awaitPromises<A>(promises: ReadonlyArray<Promise<A>>): Effect.Effect<ReadonlyArray<A>> {
  return Effect.all(
    EffectArray.map(promises, (promise) => Effect.promise(() => promise)),
    { concurrency: "unbounded" },
  );
}

function withTestRuntime<A, E>(
  use: (runtime: BackendRuntime<never>) => Effect.Effect<A, E>,
  options?: Parameters<typeof BackendRuntime.makeTest>[0],
): Effect.Effect<A, E> {
  return Effect.acquireUseRelease(
    Effect.sync(() => BackendRuntime.makeTest(options)),
    use,
    (runtime) => Effect.promise(() => runtime.dispose()),
  );
}

function readRequestId(): Effect.Effect<string, never, RequestContext> {
  return Effect.gen(function* () {
    const requestContext = yield* RequestContext;

    return requestContext.requestId;
  });
}

class BackendRuntimeTestError extends Schema.TaggedError<
  BackendRuntimeTestError,
  { readonly brand: unique symbol }
>()("BackendRuntimeTestError", {}) {}
