import { assert, it } from "@effect/vitest";
import { makeTelemetryTest } from "@lineupkeep/backend/runtime/internal/TelemetryTest";
import layerTools from "@lineupkeep/backend/runtime/ProvideLayer";
import {
  type RequestContext,
  requestContextLayer,
} from "@lineupkeep/backend/runtime/RequestContext";
import { Effect, Exit, Layer, Tracer, Logger } from "effect";
import { Array as EffectArray, String as EffectString } from "effect";
import { TestClock } from "effect/testing";

import {
  handleTelemetryRequest,
  recordClientReport,
  recordServerFailure,
  recordSlowBoundary,
  isExpectedHttpOutcome,
  makeReportBudget,
} from "./telemetryServer.ts";

const request = new Request("http://localhost/telemetry", {
  method: "POST",
  headers: { "x-request-id": "request-telemetry-1" },
});

function provideTestContext<A, E>(
  program: Effect.Effect<A, E, RequestContext>,
): Effect.Effect<A, E, never> {
  return program.pipe(
    layerTools.provide(requestContextLayer({ request, requestId: "request-telemetry-1" })),
    Effect.withSpan("telemetry-test"),
    Effect.scoped,
  );
}

function readAttribute(span: Tracer.Span, key: string): unknown {
  return span.attributes.get(key);
}

it.effect("accepts a client error report with the request id as ref", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 10, windowMs: 60_000 });

    const { result, span } = yield* recordClientReport(
      {
        kind: "client_error",
        message: "Cannot read properties of undefined",
        thrownIn: "<App> › <AccountPage> › <ConnectionList>",
        caughtBy: "<App> › <AccountPage> › <Errored>",
        pathname: "/account",
        clientTraceId: "0af7651916cd43dd8448eb211c80319c",
      },
      budget,
    ).pipe(
      Effect.zipWith(Effect.currentSpan, (result, span) => ({ result, span })),
      provideTestContext,
    );

    assert.deepStrictEqual(result, { ref: "request-telemetry-1" });
    assert.strictEqual(readAttribute(span, "app.outcome"), "failure");
    assert.strictEqual(readAttribute(span, "error.type"), "ui.boundary_caught");
    assert.isUndefined(readAttribute(span, "error.message"));
    assert.isUndefined(readAttribute(span, "ui.thrown_in"));
    assert.isUndefined(readAttribute(span, "ui.pathname"));
    assert.strictEqual(readAttribute(span, "client.trace_id"), "0af7651916cd43dd8448eb211c80319c");
  }),
);

it.effect("sheds reports past the budget without logging", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 1, windowMs: 60_000 });
    const input = { kind: "client_error", message: "First", pathname: "/" };
    yield* recordClientReport(input, budget).pipe(Effect.asVoid, provideTestContext, Effect.ignore);

    const { result, span } = yield* recordClientReport(input, budget).pipe(
      Effect.zipWith(Effect.currentSpan, (result, span) => ({ result, span })),
      provideTestContext,
    );

    assert.deepStrictEqual(result, { ref: "request-telemetry-1" });
    assert.strictEqual(readAttribute(span, "telemetry.report"), "dropped");
  }),
);

it.effect("records server errors with site and paths", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 10, windowMs: 60_000 });

    const { result, span } = yield* recordServerFailure(
      {
        kind: "render",
        handling: "fallback",
        ownerPath: "<App> › <AccountPage>",
        boundaryPath: "<App> › <Errored>",
      },
      budget,
    ).pipe(
      Effect.zipWith(Effect.currentSpan, (result, span) => ({ result, span })),
      provideTestContext,
    );

    assert.deepStrictEqual(result, { ref: "request-telemetry-1" });
    assert.strictEqual(readAttribute(span, "error.type"), "ui.server_render");
    assert.strictEqual(readAttribute(span, "ui.site"), "render/fallback");
    assert.strictEqual(readAttribute(span, "ui.caught_by"), "<App> › <Errored>");
  }),
);

it.effect("records slow SSR boundaries with wait facts", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 10, windowMs: 60_000 });
    const { result, span } = yield* recordSlowBoundary(
      {
        ownerPath: "<App> › <AccountPage> › <Loading>",
        durationMs: 640.4,
        outcome: "settled",
        passes: 2,
      },
      budget,
    ).pipe(
      Effect.zipWith(Effect.currentSpan, (result, span) => ({ result, span })),
      provideTestContext,
    );

    assert.deepStrictEqual(result, { ref: "request-telemetry-1" });
    assert.strictEqual(readAttribute(span, "app.outcome"), "success");
    assert.strictEqual(readAttribute(span, "ui.wait_ms"), 640);
    assert.strictEqual(readAttribute(span, "ui.render_passes"), 2);
  }),
);

it("treats expected HTTP outcomes as non-failures", () => {
  const notFound = new Response("Not Found", { status: 404 });
  const serverError = new Response("Failure", { status: 500 });

  const expected = isExpectedHttpOutcome(notFound);
  const unexpected = isExpectedHttpOutcome(serverError);
  const thrown = isExpectedHttpOutcome(new Error("Failure"));

  assert.isTrue(expected);
  assert.isFalse(unexpected);
  assert.isFalse(thrown);
});

it.effect("exports client reports without any caller-controlled text", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 10, windowMs: 60_000 });
    const reports = [
      {
        kind: "client_error",
        message: "private-exception",
        thrownIn: "private-owner",
        caughtBy: "private-boundary",
        pathname: "/private-path",
        clientTraceId: "private-trace",
      },
      {
        kind: "slow_interaction",
        name: "private-interaction",
        target: "private-target",
        settledMs: 500,
        holds: [{ blockers: "private-blocker", holdMs: 400, acknowledged: false }],
      },
      {
        kind: "slow_call",
        id: "private-function",
        durationMs: 1000,
        method: "POST",
        outcome: "error",
        status: 503,
      },
    ];
    const program = Effect.forEach(
      reports,
      (report) =>
        recordClientReport(report, budget).pipe(Effect.withSpan("telemetry.client_report")),
      { concurrency: 1 },
    ).pipe(
      layerTools.provide(
        Layer.mergeAll(
          requestContextLayer({
            request: new Request("https://app.test/api/telemetry"),
            requestId: "client-report-test",
          }),
          Logger.layer([Logger.tracerLogger]),
        ),
      ),
    );

    const telemetry = makeTelemetryTest();
    const exit = yield* Effect.exit(program).pipe(layerTools.provide(telemetry.layer));
    const { payloads, spans } = telemetry.read();

    assert.isTrue(Exit.isSuccess(exit));
    assert.strictEqual(spans.length, 3);
    assert.include(EffectArray.join(payloads, ""), "ui.boundary_caught");
    assert.include(EffectArray.join(payloads, ""), "ui.slow_interaction");
    assert.include(EffectArray.join(payloads, ""), "ui.slow_call");
    assert.include(EffectArray.join(payloads, ""), "ui.wait_ms");
    assert.notInclude(EffectArray.join(payloads, ""), "private-");
  }),
);

it.effect("allows reports up to the limit within the window", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 2, windowMs: 60_000 });

    const first = yield* budget.check;
    const second = yield* budget.check;
    const third = yield* budget.check;

    assert.isTrue(first);
    assert.isTrue(second);
    assert.isFalse(third);
  }),
);

it.effect("resets the allowance after the window passes", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 1, windowMs: 60_000 });
    const yielded1 = yield* budget.check;
    assert.isTrue(yielded1);
    const yielded2 = yield* budget.check;
    assert.isFalse(yielded2);

    yield* TestClock.adjust(60_001);
    const afterWindow = yield* budget.check;

    assert.isTrue(afterWindow);
  }),
);

it.effect("rejects oversized telemetry payloads with 413 before JSON parsing", () =>
  Effect.promise(async () => {
    const oversizedBody = new Request("https://app.test/api/telemetry", {
      method: "POST",
      body: EffectString.repeat(16_385)("x"),
    });
    const headerOversized = new Request("https://app.test/api/telemetry", {
      method: "POST",
      headers: { "content-length": "20000" },
      body: "{}",
    });

    assert.strictEqual((await handleTelemetryRequest(oversizedBody)).status, 413);
    assert.strictEqual((await handleTelemetryRequest(headerOversized)).status, 413);
  }),
);

it.effect("rejects slow_interaction reports with more than 20 holds", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 10, windowMs: 60_000 });
    const tooManyHolds = EffectArray.makeBy(21, () => ({
      blockers: "pending-read",
      holdMs: 10,
      acknowledged: false,
    }));

    const exit = yield* Effect.exit(
      recordClientReport(
        {
          kind: "slow_interaction",
          name: "save",
          settledMs: 500,
          holds: tooManyHolds,
        },
        budget,
      ).pipe(provideTestContext),
    );

    assert.isTrue(Exit.isFailure(exit));
  }),
);

it.effect("enforces the budget on recordSlowBoundary", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 1, windowMs: 60_000 });
    const first = yield* recordSlowBoundary(
      { durationMs: 400, outcome: "settled", passes: 1 },
      budget,
    ).pipe(
      Effect.zipWith(Effect.currentSpan, (result, span) => ({ result, span })),
      provideTestContext,
    );
    const second = yield* recordSlowBoundary(
      { durationMs: 400, outcome: "settled", passes: 1 },
      budget,
    ).pipe(
      Effect.zipWith(Effect.currentSpan, (result, span) => ({ result, span })),
      provideTestContext,
    );

    assert.strictEqual(readAttribute(first.span, "app.outcome"), "success");
    assert.strictEqual(readAttribute(second.span, "app.outcome"), "dropped");
    assert.strictEqual(readAttribute(second.span, "telemetry.report"), "dropped");
  }),
);

it.effect("enforces report budget atomically under concurrent requests", () =>
  Effect.gen(function* () {
    const budget = yield* makeReportBudget({ limit: 5, windowMs: 60_000 });
    const results = yield* Effect.all(
      EffectArray.makeBy(25, () => budget.check),
      { concurrency: "unbounded" },
    );

    const granted = EffectArray.filter(results, (allowed) => allowed).length;
    assert.strictEqual(granted, 5);
  }),
);
