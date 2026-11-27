import { assert, it } from "@effect/vitest";
import { EffectString } from "@lineupkeep/collections";
import { Cause, Effect, Exit, Fiber, Option, Tracer } from "effect";
import { Array as EffectArray } from "effect";
import { Option as EffectOption } from "effect";
import { TestClock } from "effect/testing";

import layerTools from "#runtime/ProvideLayer.ts";

import { publicInternetProcess } from "./public-internet/transport/node/PublicInternetProcess.ts";
import { PublicInternet } from "./PublicInternet.ts";

function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

it.effect("rejects non-HTTPS and special-use destinations on process", () =>
  Effect.gen(function* () {
    const internet = yield* PublicInternet;
    for (const url of [
      "http://example.com/",
      "https://127.0.0.1/",
      "https://10.0.0.1/",
      "https://[::1]/",
      "https://169.254.169.254/",
      "https://192.0.2.1/",
      "https://[::ffff:127.0.0.1]/",
      "https://100.64.0.1/",
      "https://198.18.0.1/",
      "https://224.0.0.1/",
      "https://localhost/",
    ]) {
      const result = yield* Effect.exit(internet.request(new Request(url)));

      assert.isTrue(Exit.isFailure(result), url);
    }
  }).pipe(layerTools.provide(publicInternetProcess)),
);

it.effect("cancels before any connection on process", () =>
  Effect.gen(function* () {
    const internet = yield* PublicInternet;
    const request = new Request("https://example.com/", { signal: AbortSignal.abort() });

    const result = yield* Effect.exit(internet.request(request));

    assert.isTrue(Exit.isFailure(result));
  }).pipe(layerTools.provide(publicInternetProcess)),
);

it.effect(
  "records method, host and status without exporting private request or response data",
  () => {
    const spans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    const layer = PublicInternet.fromTransport((request) =>
      EffectString.includes(request.url, "failure")
        ? Promise.reject(new Error("private-query private-body private-header"))
        : Promise.resolve(
            new Response("private-response", {
              status: 201,
              headers: { "x-private": "private-response-header" },
            }),
          ),
    );
    return Effect.gen(function* () {
      const internet = yield* PublicInternet;

      const response = yield* internet.request(
        new Request("https://client.test/private-path?key=private-query", {
          method: "POST",
          headers: { authorization: "private-header" },
          body: "private-body",
        }),
      );
      yield* Effect.promise(() => response.text());
      yield* Effect.exit(
        internet.request(new Request("https://client.test/failure?key=private-query")),
      );

      const successful = EffectOption.getOrUndefined(
        EffectArray.findFirst(
          spans,
          (span) => span.attributes.get("http.response.status_code") === 201,
        ),
      );
      const parent = EffectOption.getOrUndefined(
        EffectArray.findFirst(spans, (span) => span.name === "provider.send"),
      );
      assert.isDefined(successful);
      assert.strictEqual(successful.name, "PublicInternet.request");
      assert.strictEqual(successful.kind, "client");
      assert.strictEqual(successful.attributes.get("http.request.method"), "POST");
      assert.strictEqual(successful.attributes.get("server.address"), "client.test");
      assert.strictEqual(Option.getOrUndefined(successful.parent)?.spanId, parent?.spanId);
      assert.deepEqual([...successful.attributes.keys()].sort(), [
        "http.request.method",
        "http.response.status_code",
        "server.address",
      ]);

      const exported = EffectArray.join(
        EffectArray.flatMap(spans, (span) => {
          const flatMapped1 = [
            span.name,
            ...EffectArray.map([...span.attributes].flat(), String),
            span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
              ? Cause.pretty(span.status.exit.cause)
              : "",
          ];
          return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
        }),
        "\n",
      );
      for (const secret of [
        "private-path",
        "private-query",
        "private-header",
        "private-body",
        "private-response",
      ]) {
        assert.notInclude(exported, secret);
      }
    }).pipe(layerTools.provide(layer), Effect.withSpan("provider.send"), Effect.withTracer(tracer));
  },
);

it.effect("refuses a redirect and says why it refused", () => {
  const layer = PublicInternet.fromTransport(() =>
    Promise.resolve(
      new Response(null, { status: 307, headers: { location: "https://elsewhere.test/next" } }),
    ),
  );
  return Effect.gen(function* () {
    const internet = yield* PublicInternet;

    const error = yield* Effect.flip(internet.request(new Request("https://client.test/move")));

    assert.strictEqual(error.reason, "blocked_redirect");
  }).pipe(layerTools.provide(layer));
});

it.effect("scrubs streamed failures before callers can export their causes", () =>
  Effect.gen(function* () {
    const internet = yield* PublicInternet;

    const response = yield* internet.request(new Request("https://client.test/body"));
    const error = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: (cause) => String(cause),
    }).pipe(Effect.flip);

    assert.include(error, "PublicInternetUnavailable");
    assert.notInclude(error, "private-body");
  }).pipe(
    layerTools.provide(
      PublicInternet.fromTransport(() =>
        Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.error(new Error("private-body private-query private-header"));
              },
            }),
          ),
        ),
      ),
    ),
  ),
);

it.effect("reads a response body inside its request scope", () =>
  Effect.gen(function* () {
    const internet = yield* PublicInternet;

    const response = yield* internet.request(new Request("https://client.test/body"));
    const text = yield* Effect.promise(() => response.text());

    assert.strictEqual(text, "inside");
  }).pipe(
    layerTools.provide(PublicInternet.fromTransport(() => Promise.resolve(new Response("inside")))),
  ),
);

it.effect("names a body read after its request scope closed", () =>
  Effect.gen(function* () {
    const internet = yield* PublicInternet;
    const response = yield* Effect.scoped(
      internet.request(new Request("https://client.test/outlived")),
    );

    const error = yield* readFailure(() => response.text());

    assert.include(error.message, "request scope closed");
    assert.notInclude(error.message, "abort");
    assert.strictEqual(tagOf(error), "PublicInternetBodyUnavailable");
  }).pipe(
    layerTools.provide(PublicInternet.fromTransport(() => Promise.resolve(new Response("late")))),
  ),
);

it.effect("cancels a response body inside its request scope without failing", () =>
  Effect.gen(function* () {
    const internet = yield* PublicInternet;

    const result = yield* Effect.exit(
      Effect.scoped(
        Effect.gen(function* () {
          const response = yield* internet.request(new Request("https://client.test/cancel"));
          yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
        }),
      ),
    );

    assert.isTrue(Exit.isSuccess(result));
  }).pipe(
    layerTools.provide(
      PublicInternet.fromTransport(() => Promise.resolve(new Response("cancelled"))),
    ),
  ),
);

it.effect("names a second read of a consumed body as already read", () =>
  Effect.gen(function* () {
    const internet = yield* PublicInternet;

    const [first, second] = yield* Effect.scoped(
      Effect.gen(function* () {
        const response = yield* internet.request(new Request("https://client.test/twice"));
        const first = yield* Effect.promise(() => response.text());
        const second = yield* readFailure(() => response.text());
        return [first, second] as const;
      }),
    );

    assert.strictEqual(first, "twice");
    assert.include(second.message, "already read");
    assert.strictEqual(tagOf(second), "PublicInternetBodyUnavailable");
  }).pipe(
    layerTools.provide(PublicInternet.fromTransport(() => Promise.resolve(new Response("twice")))),
  ),
);

it.effect("uses a 15-second deadline when the caller omits one", () => {
  const started = Promise.withResolvers<void>();
  const layer = PublicInternet.fromTransport(() => {
    started.resolve();
    return Promise.withResolvers<Response>().promise;
  });
  return Effect.gen(function* () {
    const internet = yield* PublicInternet;

    const pending = yield* internet
      .request(new Request("https://client.test/slow"))
      .pipe(Effect.forkChild);
    yield* Effect.promise(() => started.promise);
    yield* TestClock.adjust(15_000);
    const result = yield* Effect.exit(Fiber.join(pending));

    assert.isTrue(Exit.isFailure(result));
  }).pipe(layerTools.provide(layer));
});

it.effect("allows only empty responses with a zero-byte cap", () =>
  Effect.gen(function* () {
    const internet = yield* PublicInternet;

    const empty = yield* internet.request(new Request("https://client.test/empty"), {
      maxResponseBytes: 0,
    });
    const text = yield* Effect.promise(() => empty.text());
    const nonempty = yield* internet.request(new Request("https://client.test/bytes"), {
      maxResponseBytes: 0,
    });
    const error = yield* readFailure(() => nonempty.text());

    assert.strictEqual(text, "");
    assert.strictEqual(tagOf(error), "PublicInternetUnavailable");
  }).pipe(
    layerTools.provide(
      PublicInternet.fromTransport((request) =>
        Promise.resolve(new Response(EffectString.endsWith(request.url, "/empty") ? "" : "x")),
      ),
    ),
  ),
);

it.effect("rejects invalid limits before invoking a transport", () => {
  let connected = false;
  const layer = PublicInternet.fromTransport(() => {
    connected = true;
    return Promise.resolve(new Response());
  });
  return Effect.gen(function* () {
    const internet = yield* PublicInternet;
    for (const options of [
      { timeoutMs: 0 },
      { timeoutMs: Number.NaN },
      { timeoutMs: Number.POSITIVE_INFINITY },
      { maxResponseBytes: -1 },
      { maxResponseBytes: 1.5 },
      { maxResponseBytes: Number.POSITIVE_INFINITY },
    ]) {
      const result = yield* Effect.exit(
        internet.request(new Request("https://client.test/"), options),
      );

      assert.isTrue(Exit.isFailure(result));
      assert.isFalse(connected);
    }
  }).pipe(layerTools.provide(layer));
});

function readFailure(read: () => Promise<unknown>): Effect.Effect<Error> {
  return Effect.gen(function* () {
    const result = yield* Effect.exit(Effect.promise(read));
    if (Exit.isSuccess(result)) {
      throw new Error("the response body read was expected to fail");
    }
    const cause = Cause.squash(result.cause);
    return cause instanceof Error ? cause : new Error(String(cause));
  });
}

function tagOf(error: Error): string {
  return "_tag" in error ? String(error._tag) : "";
}
