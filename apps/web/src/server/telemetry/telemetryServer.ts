import { RequestContext } from "@lineupkeep/backend/runtime/RequestContext";
import { getRequestEvent, configureServerErrors } from "@solidjs/web";
import { Effect, Option, Schema, Clock, Ref } from "effect";
import { Array as EffectArray } from "effect";
import { dual } from "effect/Function";
import { OBSERVE } from "solid-js";

import type {
  TelemetryAccepted,
  TelemetryReportData,
} from "#contracts/telemetry/telemetryContract.ts";
import { deploymentTarget } from "#deployment-target";
import { runBackend } from "#server/backendEntry.ts";

function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(value: A, f: (value: A) => B): B;
function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(
  value: A | null | undefined,
  f: (value: A) => B,
): B | undefined;
function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(
  value: A | null | undefined,
  f: (value: A) => B,
): B | undefined {
  return value === undefined || value === null ? undefined : f(value);
}

class TelemetryBodyUnreadable extends Schema.TaggedError<
  TelemetryBodyUnreadable,
  { readonly brand: unique symbol }
>()("TelemetryBodyUnreadable", {
  cause: Schema.Unknown,
}) {}

const maximumTelemetryBodyBytes = 16_384;

export function handleTelemetryRequest(request: Request): Promise<Response> {
  return Effect.runPromise(readBoundedTelemetryText(request)).then((read) =>
    read.status === "too_large"
      ? new Response("Payload Too Large", { status: 413 })
      : runBackend(
          request,
          "telemetry.client_report",
          decodeTelemetryText(read.text).pipe(
            Effect.flatMap((input) => recordClientReport(input, clientReportBudget)),
          ),
        ).then((accepted) => Response.json(accepted, { status: 202 }), returnExpectedHttpOutcome),
  );
}

function readBoundedTelemetryText(
  request: Request,
): Effect.Effect<
  { readonly status: "too_large" } | { readonly status: "ok"; readonly text: string }
> {
  return Effect.gen(function* () {
    const headerLength = request.headers.get("content-length");
    if (headerLength !== null) {
      const parsedLength = Number(headerLength);
      if (Number.isFinite(parsedLength) && parsedLength > maximumTelemetryBodyBytes) {
        if (request.body !== null) {
          const headerBody = request.body;
          yield* Effect.tryPromise({
            try: () => headerBody.cancel(),
            catch: (cause) => TelemetryBodyUnreadable.make({ cause }),
          }).pipe(Effect.ignore);
        }
        return { status: "too_large" } as const;
      }
    }
    const body = request.body;
    if (body === null) {
      const buffer = yield* Effect.tryPromise({
        try: () => request.arrayBuffer(),
        catch: (cause) => TelemetryBodyUnreadable.make({ cause }),
      }).pipe(Effect.option);
      if (Option.isNone(buffer)) {
        return { status: "ok", text: "" } as const;
      }
      if (buffer.value.byteLength > maximumTelemetryBodyBytes) {
        return { status: "too_large" } as const;
      }
      return { status: "ok", text: new TextDecoder().decode(buffer.value) } as const;
    }
    const reader = body.getReader();
    const chunks: Array<Uint8Array> = [];
    let totalBytes = 0;
    for (;;) {
      const step = yield* Effect.tryPromise({
        try: () => reader.read(),
        catch: (cause) => TelemetryBodyUnreadable.make({ cause }),
      }).pipe(Effect.option);
      if (Option.isNone(step)) {
        return { status: "ok", text: "" } as const;
      }
      if (step.value.done) {
        break;
      }
      totalBytes += step.value.value.byteLength;
      if (totalBytes > maximumTelemetryBodyBytes) {
        yield* Effect.tryPromise({
          try: () => reader.cancel(),
          catch: (cause) => TelemetryBodyUnreadable.make({ cause }),
        }).pipe(Effect.ignore);
        return { status: "too_large" } as const;
      }
      chunks.push(step.value.value);
    }
    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { status: "ok", text: new TextDecoder().decode(combined) } as const;
  });
}

function decodeTelemetryText(text: string): Effect.Effect<unknown> {
  return Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text).pipe(
    Effect.catch(() => Effect.undefined),
  );
}

function reportServerError(request: Request, site: ServerErrorSite): void {
  deploymentTarget.backend.runBackground(
    recordServerFailure(site, serverErrorBudget),
    request,
    "telemetry.server_error",
  );
}

function reportSlowBoundary(request: Request, boundary: SlowBoundary): void {
  deploymentTarget.backend.runBackground(
    recordSlowBoundary(boundary, slowBoundaryBudget),
    request,
    "telemetry.slow_boundary",
  );
}

export const recordClientReport: {
  (
    budget: ReportBudget,
  ): (input: unknown) => Effect.Effect<TelemetryAccepted, never, RequestContext>;
  (input: unknown, budget: ReportBudget): Effect.Effect<TelemetryAccepted, never, RequestContext>;
} = dual(
  2,
  (input: unknown, budget: ReportBudget): Effect.Effect<TelemetryAccepted, never, RequestContext> =>
    Effect.gen(function* () {
      const { requestId } = yield* RequestContext;
      const report = yield* Schema.decodeUnknownEffect(TelemetryReportSchema)(input).pipe(
        Effect.mapError((cause) => TelemetryInputInvalid.make({ cause })),
        Effect.catchTag("TelemetryInputInvalid", () =>
          Effect.annotateCurrentSpan({
            "app.outcome": "rejected",
            "error.type": "telemetry.input_invalid",
          }).pipe(
            Effect.andThen(Effect.die(new Response("Invalid telemetry report", { status: 400 }))),
          ),
        ),
      );
      const allowed = yield* budget.check;
      if (!allowed) {
        yield* Effect.annotateCurrentSpan({
          "app.outcome": "dropped",
          "telemetry.report": "dropped",
        });
        return { ref: requestId };
      }
      yield* Effect.annotateCurrentSpan(reportAttributes(report));
      yield* Effect.logError("Telemetry client report received");
      return { ref: requestId };
    }),
);

export const recordServerFailure: {
  (
    budget: ReportBudget,
  ): (site: ServerErrorSite) => Effect.Effect<TelemetryAccepted, never, RequestContext>;
  (
    site: ServerErrorSite,
    budget: ReportBudget,
  ): Effect.Effect<TelemetryAccepted, never, RequestContext>;
} = dual(
  2,
  (
    site: ServerErrorSite,
    budget: ReportBudget,
  ): Effect.Effect<TelemetryAccepted, never, RequestContext> =>
    Effect.gen(function* () {
      const { requestId } = yield* RequestContext;
      const allowed = yield* budget.check;
      if (!allowed) {
        yield* Effect.annotateCurrentSpan({
          "app.outcome": "dropped",
          "telemetry.report": "dropped",
        });
        return { ref: requestId };
      }
      yield* Effect.annotateCurrentSpan({
        "app.outcome": "failure",
        "error.type": site.kind === "render" ? "ui.server_render" : "ui.server_function",
        "ui.site": `${site.kind}/${site.handling}`,
        ...(site.ownerPath === undefined ? {} : { "ui.thrown_in": site.ownerPath }),
        ...(site.boundaryPath === undefined ? {} : { "ui.caught_by": site.boundaryPath }),
        ...(site.functionId === undefined ? {} : { "ui.function_id": site.functionId }),
        ...(site.status === undefined ? {} : { "http.response.status_code": site.status }),
      });
      yield* Effect.logError("Telemetry server error recorded");
      return { ref: requestId };
    }),
);

export const recordSlowBoundary: {
  (
    budget: ReportBudget,
  ): (boundary: SlowBoundary) => Effect.Effect<TelemetryAccepted, never, RequestContext>;
  (
    boundary: SlowBoundary,
    budget: ReportBudget,
  ): Effect.Effect<TelemetryAccepted, never, RequestContext>;
} = dual(
  2,
  (
    boundary: SlowBoundary,
    budget: ReportBudget,
  ): Effect.Effect<TelemetryAccepted, never, RequestContext> =>
    Effect.gen(function* () {
      const { requestId } = yield* RequestContext;
      const allowed = yield* budget.check;
      if (!allowed) {
        yield* Effect.annotateCurrentSpan({
          "app.outcome": "dropped",
          "telemetry.report": "dropped",
        });
        return { ref: requestId };
      }
      yield* Effect.annotateCurrentSpan({
        "app.outcome": "success",
        "ui.wait_ms": Math.round(boundary.durationMs),
        "ui.boundary_outcome": boundary.outcome,
        "ui.render_passes": boundary.passes,
        ...(boundary.ownerPath === undefined ? {} : { "ui.thrown_in": boundary.ownerPath }),
      });
      return { ref: requestId };
    }),
);

function reportAttributes(report: TelemetryReportData): Record<string, string | number> {
  switch (report.kind) {
    case "client_error":
      return {
        "app.outcome": "failure",
        "error.type": "ui.boundary_caught",
        ...(report.clientTraceId !== undefined && /^[0-9a-f]{32}$/u.test(report.clientTraceId)
          ? { "client.trace_id": report.clientTraceId }
          : {}),
      };
    case "slow_interaction":
      return {
        "app.outcome": "failure",
        "error.type": "ui.slow_interaction",
        "ui.settled_ms": Math.round(report.settledMs),
        "ui.hold_count": report.holds.length,
        "ui.hold_ms": Math.round(
          EffectArray.reduce(report.holds, 0, (total, hold) => total + hold.holdMs),
        ),
      };
    case "slow_call":
      return {
        "app.outcome": "failure",
        "error.type": "ui.slow_call",
        "ui.wait_ms": Math.round(report.durationMs),
        "http.request.method": report.method,
        ...(report.status === undefined ? {} : { "http.response.status_code": report.status }),
      };
  }
}

const BoundedString = (maxLength: number): Schema.String =>
  Schema.String.pipe(Schema.check(Schema.isMaxLength(maxLength)));

const TelemetryReportSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("client_error"),
    message: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(500))),
    thrownIn: Schema.optional(BoundedString(300)),
    caughtBy: Schema.optional(BoundedString(300)),
    pathname: Schema.String.pipe(Schema.check(Schema.isMaxLength(200))),
    clientTraceId: Schema.optional(BoundedString(64)),
  }),
  Schema.Struct({
    kind: Schema.Literal("slow_interaction"),
    name: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(100))),
    target: Schema.optional(BoundedString(100)),
    settledMs: Schema.Finite,
    holds: Schema.Array(
      Schema.Struct({
        blockers: BoundedString(300),
        holdMs: Schema.Finite,
        acknowledged: Schema.Boolean,
      }),
    ).pipe(Schema.check(Schema.isMaxLength(20))),
  }),
  Schema.Struct({
    kind: Schema.Literal("slow_call"),
    id: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(200))),
    durationMs: Schema.Finite,
    method: Schema.Literals(["GET", "POST"]),
    outcome: Schema.Literals(["ok", "error"]),
    status: Schema.optional(Schema.Finite.pipe(Schema.check(Schema.isInt()))),
  }),
]);

class TelemetryInputInvalid extends Schema.TaggedError<
  TelemetryInputInvalid,
  { readonly brand: unique symbol }
>()("TelemetryInputInvalid", { cause: Schema.Defect() }) {}

const { clientReportBudget, serverErrorBudget, slowBoundaryBudget } = Effect.runSync(
  Effect.all(
    {
      clientReportBudget: makeReportBudget({ limit: 100, windowMs: 60_000 }),
      serverErrorBudget: makeReportBudget({ limit: 200, windowMs: 60_000 }),
      slowBoundaryBudget: makeReportBudget({ limit: 200, windowMs: 60_000 }),
    },
    { concurrency: 1 },
  ),
);

export function isExpectedHttpOutcome(error: unknown): boolean {
  return error instanceof Response && error.status < 500;
}

function returnExpectedHttpOutcome(error: unknown): Response {
  if (error instanceof Response && isExpectedHttpOutcome(error)) {
    return error;
  }
  throw error;
}

export function installServerTelemetry(): void {
  configureServerErrors({
    onError: (error, context) => {
      if (isExpectedHttpOutcome(error)) {
        return undefined;
      }
      const request = context.event?.request ?? getRequestEvent()?.request;
      if (request === undefined) {
        return undefined;
      }
      const ref = request.headers.get("x-request-id") ?? "unknown";
      reportServerError(request, {
        kind: context.kind,
        handling: context.handling,
        ownerPath: optionalArrayValue(context.ownerPath, (value) => EffectArray.join(value, " › ")),
        boundaryPath: optionalArrayValue(context.boundaryPath, (value) =>
          EffectArray.join(value, " › "),
        ),
        functionId: context.functionId,
        status: error instanceof Response ? error.status : undefined,
      });
      return new Error(`Something went wrong (ref ${ref})`);
    },
  });
  OBSERVE?.records.subscribe("boundary", (event) => {
    if (event.durationMs < 200) {
      return;
    }
    const request = getRequestEvent()?.request;
    if (request === undefined) {
      return;
    }
    reportSlowBoundary(request, {
      ownerPath: optionalArrayValue(event.ownerPath, (value) => EffectArray.join(value, " › ")),
      durationMs: event.durationMs,
      outcome: event.outcome,
      passes: event.passes,
    });
  });
}

export function makeReportBudget(options: ReportBudgetOptions): Effect.Effect<ReportBudget> {
  return Ref.make({ count: 0, windowStart: 0 }).pipe(
    Effect.map((state) => ({
      check: Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        return yield* Ref.modify(state, (current) => {
          if (now - current.windowStart >= options.windowMs) {
            return [true, { count: 1, windowStart: now }] as const;
          }
          if (current.count >= options.limit) {
            return [false, current] as const;
          }
          return [true, { count: current.count + 1, windowStart: current.windowStart }] as const;
        });
      }),
    })),
  );
}

type ServerErrorSite = {
  readonly kind: "render" | "request" | "server-function";
  readonly handling: string;
  readonly ownerPath?: string | undefined;
  readonly boundaryPath?: string | undefined;
  readonly functionId?: string | undefined;
  readonly status?: number | undefined;
};

type SlowBoundary = {
  readonly ownerPath?: string | undefined;
  readonly durationMs: number;
  readonly outcome: string;
  readonly passes: number;
};

type ReportBudget = {
  readonly check: Effect.Effect<boolean>;
};

type ReportBudgetOptions = {
  readonly limit: number;
  readonly windowMs: number;
};
