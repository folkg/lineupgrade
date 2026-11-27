import { Duration, Effect } from "effect";
import type { Config, Layer } from "effect";
import * as OtlpExporter from "effect/observability/OtlpExporter";

import { DatabaseConnection } from "#database/DatabaseConnection.ts";

import { BackgroundWork } from "./BackgroundWork.ts";
import { makeObservabilityLive } from "./Observability.ts";
import { publicInternetProcess } from "./public-internet/transport/node/PublicInternetProcess.ts";
import type { PublicInternet } from "./PublicInternet.ts";

export type BackendPlatform = {
  readonly database: Layer.Layer<DatabaseConnection, Config.ConfigError>;
  readonly background: Layer.Layer<BackgroundWork>;
  readonly observability: Layer.Layer<OtlpExporter.Flusher, Config.ConfigError>;
  readonly publicInternet: Layer.Layer<PublicInternet>;
  readonly afterResponse: Effect.Effect<void, never, OtlpExporter.Flusher>;
};

export function longRunningProcess(): BackendPlatform {
  return {
    database: DatabaseConnection.fromConfig({ idleTimeout: Duration.seconds(10) }),
    background: BackgroundWork.processLifetime,
    observability: makeObservabilityLive({ wideEvents: true }),
    publicInternet: publicInternetProcess,
    afterResponse: flushTelemetry,
  };
}

const flushTelemetry = Effect.flatMap(OtlpExporter.Flusher, (flusher) =>
  flusher.flush.pipe(
    Effect.timeoutOption(Duration.seconds(3)),
    Effect.catchCause(() => Effect.void),
  ),
);
