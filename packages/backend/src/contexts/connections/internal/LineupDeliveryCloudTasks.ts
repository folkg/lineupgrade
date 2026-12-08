import {
  Clock,
  Config,
  DateTime,
  Effect,
  Layer,
  Option,
  Ref,
  Schema,
  Semaphore,
  String as EffectString,
} from "effect";
import { HttpBody, HttpClient, HttpClientResponse } from "effect/http";

import { LineupDelivery, LineupDeliveryFailed } from "#contexts/connections/LineupWork.ts";
import type {
  LineupDeliveryInput,
  LineupDeliveryOutcome,
  LineupDeliveryShape,
} from "#contexts/connections/LineupWork.ts";
import {
  TransactionScheduleDispatcher,
  type TransactionScheduleDispatchInput,
} from "#contexts/connections/TransactionPlans.ts";
import { RequestContext } from "#runtime/RequestContext.ts";

const metadataTokenUrl =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
const cloudTasksTasksUrl = "https://cloudtasks.googleapis.com/v2";
const MetadataToken = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.optional(Schema.Finite),
});
type CachedMetadataToken = {
  readonly token: string;
  readonly expiresAtMillis: number;
};
const DeliveryBody = Schema.Struct({
  action: Schema.Literal("deliver"),
  runs: Schema.Array(Schema.String),
});
const DeliveryBodyJson = Schema.fromJsonString(DeliveryBody);
const TransactionRunBody = Schema.Struct({
  action: Schema.Literal("run_transactions"),
  team: Schema.String,
});
const TransactionRunBodyJson = Schema.fromJsonString(TransactionRunBody);
const TaskRequestJson = Schema.fromJsonString(
  Schema.Struct({
    task: Schema.Struct({
      name: Schema.String,
      scheduleTime: Schema.optional(Schema.String),
      httpRequest: Schema.Struct({
        url: Schema.String,
        httpMethod: Schema.Literal("POST"),
        headers: Schema.Struct({ "content-type": Schema.Literal("application/json") }),
        body: Schema.String,
        oidcToken: Schema.Struct({
          serviceAccountEmail: Schema.String,
          audience: Schema.String,
        }),
      }),
    }),
  }),
);

export const LineupDeliveryCloudTasks = Layer.effect(
  LineupDelivery,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const queue = yield* Config.String("LINEUP_CLOUD_TASKS_QUEUE");
    const configuredWorkerUrl = yield* Config.option(Config.String("LINEUP_WORKER_URL"));
    const serviceAccount = yield* Config.String("LINEUP_QUEUE_SERVICE_ACCOUNT");
    const tokenCache = yield* Ref.make<CachedMetadataToken | undefined>(undefined);
    const tokenLock = Semaphore.makeUnsafe(1);

    const enqueueMany: LineupDeliveryShape["enqueueMany"] = (inputs) =>
      Effect.forEach(inputs, enqueueOutcome, { concurrency: 2 });

    const enqueueOutcome = (input: LineupDeliveryInput): Effect.Effect<LineupDeliveryOutcome> =>
      Effect.result(enqueue(input)).pipe(
        Effect.map((result) =>
          result._tag === "Success"
            ? { delivery: input.delivery, status: "enqueued" as const }
            : { delivery: input.delivery, status: "failed" as const, error: result.failure },
        ),
      );

    const enqueue = (input: LineupDeliveryInput): Effect.Effect<void, LineupDeliveryFailed> =>
      createTask(input).pipe(
        Effect.retry({
          times: 2,
          while: (failure) => failure.reason === "unavailable",
        }),
      );

    const createTask = (input: LineupDeliveryInput): Effect.Effect<void, LineupDeliveryFailed> =>
      Effect.gen(function* () {
        const workerUrl = Option.isSome(configuredWorkerUrl)
          ? trimTrailingSlashes(configuredWorkerUrl.value)
          : yield* Effect.map(Effect.serviceOption(RequestContext), (context) =>
              Option.isSome(context) ? requestOrigin(context.value.request) : undefined,
            );
        if (workerUrl === undefined) {
          return yield* LineupDeliveryFailed.make({ reason: "rejected" });
        }
        const accessToken = yield* tokenLock.withPermit(cachedAccessToken(http, tokenCache));
        const suffix = input.dedupeKey ?? `a${String(input.attempt ?? 1)}`;
        const taskName = `${queue}/tasks/deliveries-${input.delivery}-${suffix}`;
        const body = yield* Schema.encodeEffect(DeliveryBodyJson)({
          action: "deliver" as const,
          runs: input.runs,
        }).pipe(Effect.mapError(() => LineupDeliveryFailed.make({ reason: "rejected" })));
        const requestBody = yield* Schema.encodeEffect(TaskRequestJson)({
          task: {
            name: taskName,
            httpRequest: {
              url: `${workerUrl}/api/internal/lineup-worker`,
              httpMethod: "POST" as const,
              headers: { "content-type": "application/json" as const },
              body: btoa(body),
              oidcToken: {
                serviceAccountEmail: serviceAccount,
                audience: workerUrl,
              },
            },
          },
        }).pipe(Effect.mapError(() => LineupDeliveryFailed.make({ reason: "rejected" })));
        const response = yield* http
          .post(`${cloudTasksTasksUrl}/${queue}/tasks`, {
            headers: {
              authorization: `Bearer ${accessToken}`,
              "content-type": "application/json",
            },
            body: HttpBody.text(requestBody, "application/json"),
          })
          .pipe(Effect.mapError(() => LineupDeliveryFailed.make({ reason: "unavailable" })));
        if (response.status === 409) {
          return;
        }
        if (response.status === 401) {
          yield* Ref.set(tokenCache, undefined);
          return yield* LineupDeliveryFailed.make({ reason: "unavailable" });
        }
        if (response.status === 429 || response.status >= 500) {
          return yield* LineupDeliveryFailed.make({ reason: "unavailable" });
        }
        if (response.status < 200 || response.status >= 300) {
          return yield* LineupDeliveryFailed.make({ reason: "rejected" });
        }
      });

    return LineupDelivery.of({ enqueueMany });
  }),
);

export const TransactionScheduleCloudTasks = Layer.effect(
  TransactionScheduleDispatcher,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const queue = yield* Config.String("LINEUP_CLOUD_TASKS_QUEUE");
    const configuredWorkerUrl = yield* Config.option(Config.String("LINEUP_WORKER_URL"));
    const serviceAccount = yield* Config.String("LINEUP_QUEUE_SERVICE_ACCOUNT");
    const tokenCache = yield* Ref.make<CachedMetadataToken | undefined>(undefined);
    const tokenLock = Semaphore.makeUnsafe(1);

    const scheduleTeamRun = (input: TransactionScheduleDispatchInput): Effect.Effect<void> =>
      Effect.gen(function* () {
        const workerUrl = Option.isSome(configuredWorkerUrl)
          ? trimTrailingSlashes(configuredWorkerUrl.value)
          : yield* Effect.map(Effect.serviceOption(RequestContext), (context) =>
              Option.isSome(context) ? requestOrigin(context.value.request) : undefined,
            );
        if (workerUrl === undefined) {
          return;
        }
        const accessToken = yield* tokenLock.withPermit(cachedAccessToken(http, tokenCache));
        const safeDedupe = EffectString.replace(/[^A-Za-z0-9_-]/gu, "-")(input.dedupeKey);
        const taskName = `${queue}/tasks/tx-${input.team}-${safeDedupe}`;
        const body = yield* Schema.encodeEffect(TransactionRunBodyJson)({
          action: "run_transactions" as const,
          team: input.team,
        }).pipe(Effect.mapError(() => LineupDeliveryFailed.make({ reason: "rejected" })));
        const requestBody = yield* Schema.encodeEffect(TaskRequestJson)({
          task: {
            name: taskName,
            scheduleTime: DateTime.formatIso(input.runAt),
            httpRequest: {
              url: `${workerUrl}/api/internal/lineup-worker`,
              httpMethod: "POST" as const,
              headers: { "content-type": "application/json" as const },
              body: btoa(body),
              oidcToken: {
                serviceAccountEmail: serviceAccount,
                audience: workerUrl,
              },
            },
          },
        }).pipe(Effect.mapError(() => LineupDeliveryFailed.make({ reason: "rejected" })));
        const response = yield* http
          .post(`${cloudTasksTasksUrl}/${queue}/tasks`, {
            headers: {
              authorization: `Bearer ${accessToken}`,
              "content-type": "application/json",
            },
            body: HttpBody.text(requestBody, "application/json"),
          })
          .pipe(Effect.mapError(() => LineupDeliveryFailed.make({ reason: "unavailable" })));
        if (response.status === 409) {
          return;
        }
        if (response.status === 401) {
          yield* Ref.set(tokenCache, undefined);
          return yield* LineupDeliveryFailed.make({ reason: "unavailable" });
        }
        if (response.status < 200 || response.status >= 300) {
          return yield* LineupDeliveryFailed.make({ reason: "unavailable" });
        }
      }).pipe(
        Effect.withSpan("TransactionScheduleCloudTasks.scheduleTeamRun"),
        Effect.catch((cause) =>
          Effect.logWarning(
            "Failed to enqueue delayed transaction task; hourly tick will backstop",
            {
              team: input.team,
              runAt: DateTime.formatIso(input.runAt),
              cause,
            },
          ),
        ),
      );

    return { scheduleTeamRun };
  }),
);

function cachedAccessToken(
  http: HttpClient.HttpClient,
  cache: Ref.Ref<CachedMetadataToken | undefined>,
): Effect.Effect<string, LineupDeliveryFailed> {
  return Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const cached = yield* Ref.get(cache);
    if (cached !== undefined && cached.expiresAtMillis > now) {
      return cached.token;
    }
    const fetched = yield* metadataAccessToken(http);
    const expiresAtMillis = now + tokenValidityMillis(fetched.expires_in);
    yield* Ref.set(cache, { token: fetched.access_token, expiresAtMillis });
    return fetched.access_token;
  });
}

function tokenValidityMillis(expiresInSeconds: number | undefined): number {
  const rawMillis = (expiresInSeconds ?? 300) * 1000;
  return rawMillis > 60_000 ? rawMillis - 60_000 : Math.floor(rawMillis / 2);
}

function metadataAccessToken(
  http: HttpClient.HttpClient,
): Effect.Effect<typeof MetadataToken.Type, LineupDeliveryFailed> {
  return Effect.gen(function* () {
    const response = yield* http
      .get(metadataTokenUrl, { headers: { "Metadata-Flavor": "Google" } })
      .pipe(Effect.mapError(() => LineupDeliveryFailed.make({ reason: "unavailable" })));
    if (response.status < 200 || response.status >= 300) {
      return yield* LineupDeliveryFailed.make({ reason: "unavailable" });
    }
    return yield* HttpClientResponse.schemaBodyJson(MetadataToken)(response).pipe(
      Effect.mapError(() => LineupDeliveryFailed.make({ reason: "unavailable" })),
    );
  }).pipe(Effect.withSpan("LineupDeliveryCloudTasks.accessToken"));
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
