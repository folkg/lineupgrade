import { Automation } from "@lineupgrade/backend/connections/Automation";
import { TeamId } from "@lineupgrade/backend/connections/FantasyTeam";
import { LineupRunId } from "@lineupgrade/backend/connections/LineupRun";
import { LineupDispatcher, LineupWorker } from "@lineupgrade/backend/connections/LineupWork";
import { Notifications } from "@lineupgrade/backend/connections/Notifications";
import { TransactionPlanService } from "@lineupgrade/backend/connections/TransactionPlans";
import { FeedbackRetention } from "@lineupgrade/backend/feedback/FeedbackRetention";
import type { RequestContext } from "@lineupgrade/backend/runtime/RequestContext";
import { Cause, Config, DateTime, Effect, Exit, Option, Schema } from "effect";
import { String as EffectString } from "effect";
import type { HttpClient } from "effect/http";

import { runWorkerBackend } from "./backendEntry.ts";
import {
  createGoogleOidcVerifier,
  type GoogleOidcJwksError,
  type LoadedGoogleJwks,
} from "./googleOidc.ts";

type LineupWorkerServices =
  | LineupWorker
  | LineupDispatcher
  | Automation
  | Notifications
  | FeedbackRetention
  | TransactionPlanService
  | HttpClient.HttpClient;

type LineupWorkerRunner = <A, E>(
  request: Request,
  program: Effect.Effect<A, E, LineupWorkerServices | RequestContext>,
) => Promise<A>;

const LineupWorkerRequest = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("deliver"),
    runs: Schema.Array(LineupRunId).pipe(
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    ),
  }),
  Schema.Struct({
    action: Schema.Literal("repair"),
    limit: Schema.optional(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
    ),
  }),
  Schema.Struct({
    action: Schema.Literal("tick"),
    limit: Schema.optional(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
    ),
  }),
  Schema.Struct({
    action: Schema.Literal("run_transactions"),
    team: TeamId,
  }),
]);
const LineupWorkerRequestJson = Schema.fromJsonString(LineupWorkerRequest);

class LineupWorkerRequestUnreadable extends Schema.TaggedError<
  LineupWorkerRequestUnreadable,
  { readonly brand: unique symbol }
>()("LineupWorkerRequestUnreadable", {
  cause: Schema.Unknown,
}) {}

export function makeLineupWorkerHandler(options?: {
  readonly loadJwks?: () => Effect.Effect<LoadedGoogleJwks, GoogleOidcJwksError>;
  readonly run?: LineupWorkerRunner;
}): (request: Request) => Promise<Response> {
  const verifyOidc = createGoogleOidcVerifier(
    options?.loadJwks === undefined ? undefined : { loadJwks: options.loadJwks },
  );
  const executeBackend: LineupWorkerRunner =
    options?.run ?? ((request, program) => runWorkerBackend(request, "lineup.worker", program));
  return (request: Request): Promise<Response> =>
    executeBackend(
      request,
      Effect.gen(function* () {
        const enabled = yield* Config.option(Config.String("LINEUP_WORKER_ENABLED"));
        if (Option.isNone(enabled) || enabled.value !== "true") {
          return new Response("Not found", { status: 404 });
        }
        const appEnv = yield* Config.option(Config.String("APP_ENV"));
        const serviceAccount = yield* Config.option(Config.String("LINEUP_QUEUE_SERVICE_ACCOUNT"));
        const configuredWorkerUrl = yield* Config.option(Config.String("LINEUP_WORKER_URL"));
        if (
          Option.isSome(serviceAccount) ||
          (Option.isSome(appEnv) && appEnv.value === "production")
        ) {
          if (Option.isNone(serviceAccount)) {
            yield* Effect.logError("Lineup worker service account missing in production");
            return new Response("Worker auth is misconfigured", { status: 503 });
          }
          const expectedAudience = Option.isSome(configuredWorkerUrl)
            ? trimTrailingSlashes(configuredWorkerUrl.value)
            : requestOrigin(request);
          if (expectedAudience === undefined) {
            return new Response("Unauthorized", { status: 403 });
          }
          const auth = yield* verifyOidc({
            authorizationHeader: request.headers.get("authorization"),
            expectedAudience,
            expectedEmail: serviceAccount.value,
          });
          if (!auth.ok) {
            yield* Effect.annotateCurrentSpan({
              "app.outcome": "rejected",
              "lineup.auth_failure": auth.reason,
            });
            return new Response("Unauthorized", { status: auth.status });
          }
        }
        const decoded = yield* Effect.tryPromise({
          try: () => request.text(),
          catch: (cause) => LineupWorkerRequestUnreadable.make({ cause }),
        }).pipe(
          Effect.flatMap((body) => Schema.decodeEffect(LineupWorkerRequestJson)(body)),
          Effect.option,
        );
        if (Option.isNone(decoded)) {
          return new Response("Invalid worker request", { status: 400 });
        }
        return yield* execute(decoded.value).pipe(
          Effect.catchTags({
            "lineup.persistence_failed": () =>
              Effect.succeed(
                new Response("The worker could not persist its result", { status: 503 }),
              ),
          }),
        );
      }),
    );
}

export const handleLineupWorkerRequest: (request: Request) => Promise<Response> =
  makeLineupWorkerHandler();

function execute(
  request: typeof LineupWorkerRequest.Type,
): Effect.Effect<
  Response,
  import("@lineupgrade/backend/connections/LineupRun").LineupPersistenceFailed,
  | LineupWorker
  | LineupDispatcher
  | Automation
  | Notifications
  | FeedbackRetention
  | TransactionPlanService
> {
  return Effect.gen(function* () {
    switch (request.action) {
      case "deliver": {
        const worker = yield* LineupWorker;
        const dispatcher = yield* LineupDispatcher;
        const report = yield* worker.deliver(request.runs);
        yield* dispatcher
          .dispatchPending(20)
          .pipe(
            Effect.catchTag("lineup.persistence_failed", (cause) =>
              Effect.logWarning("A waiting lineup run could not be started", cause),
            ),
          );
        return json({
          status: report.stopped.length === 0 ? "ok" : "incomplete",
          action: request.action,
          processed: request.runs.length,
          ...(report.stopped.length === 0 ? {} : { stopped: report.stopped }),
        });
      }
      case "repair": {
        const dispatcher = yield* LineupDispatcher;
        const summary = yield* dispatcher.repair(request.limit ?? 50);
        return json({ status: "ok", action: request.action, ...summary });
      }
      case "run_transactions": {
        const plans = yield* TransactionPlanService;
        const at = yield* DateTime.now;
        const result = yield* Effect.result(plans.runDueForTeam(request.team, at));
        if (result._tag === "Failure") {
          return new Response("The worker could not run scheduled transactions", { status: 503 });
        }
        return json({
          status: "ok",
          action: request.action,
          team: request.team,
          counts: result.success.counts,
        });
      }
      case "tick": {
        const automation = yield* Automation;
        const notifications = yield* Notifications;
        const feedbackRetention = yield* FeedbackRetention;
        const at = yield* DateTime.now;
        const limit = request.limit ?? 50;
        const automationExit = yield* runTickStage(automation.run(limit));
        const notificationsExit = yield* runTickStage(notifications.run(limit, at));
        const feedbackExit = yield* runTickStage(feedbackRetention.run(limit, at));
        const failedStages: Array<string> = [];
        if (Exit.isFailure(automationExit)) {
          failedStages.push("automation");
          yield* Effect.logError(
            "Lineup worker automation stage failed",
            Cause.pretty(automationExit.cause),
          );
        } else if (automationExit.value.failedStages !== undefined) {
          for (const stage of automationExit.value.failedStages) {
            failedStages.push(stage);
          }
        }
        if (Exit.isFailure(notificationsExit)) {
          failedStages.push("notifications");
          yield* Effect.logError(
            "Lineup worker notifications stage failed",
            Cause.pretty(notificationsExit.cause),
          );
        }
        if (Exit.isFailure(feedbackExit)) {
          failedStages.push("feedback");
          yield* Effect.logError(
            "Lineup worker feedback stage failed",
            Cause.pretty(feedbackExit.cause),
          );
        }
        return json(
          {
            status: failedStages.length === 0 ? "ok" : "partial_failure",
            action: request.action,
            ...(Exit.isSuccess(automationExit) ? automationExit.value : {}),
            ...(Exit.isSuccess(notificationsExit)
              ? { notifications: notificationsExit.value }
              : {}),
            ...(Exit.isSuccess(feedbackExit) ? { feedback: feedbackExit.value } : {}),
            ...(failedStages.length === 0 ? {} : { failedStages }),
          },
          failedStages.length === 0 ? 200 : 503,
        );
      }
    }
  });
}

function runTickStage<A, E>(effect: Effect.Effect<A, E>): Effect.Effect<Exit.Exit<A, E>> {
  return Effect.exit(effect).pipe(
    Effect.filterOrElse(
      (exit) => !(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)),
      () => Effect.interrupt,
    ),
  );
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { "cache-control": "no-store" } });
}

function trimTrailingSlashes(url: string): string {
  return EffectString.replace(/\/+$/u, "")(url);
}

function headerFirstValue(raw: string | null): string | undefined {
  if (raw === null) {
    return undefined;
  }
  const trimmed = EffectString.trim(EffectString.split(raw, ",")[0]);
  return trimmed === "" ? undefined : trimmed;
}

function fallbackProtocol(url: string): string {
  try {
    return EffectString.replace(/:$/u, "")(new URL(url).protocol);
  } catch {
    return "https";
  }
}

function requestOrigin(request: Request): string | undefined {
  const host =
    headerFirstValue(request.headers.get("x-forwarded-host")) ??
    headerFirstValue(request.headers.get("host"));
  if (host !== undefined) {
    const proto =
      headerFirstValue(request.headers.get("x-forwarded-proto")) ?? fallbackProtocol(request.url);
    return trimTrailingSlashes(`${proto}://${host}`);
  }
  try {
    return trimTrailingSlashes(new URL(request.url).origin);
  } catch {
    return undefined;
  }
}
