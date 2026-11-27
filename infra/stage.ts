import { EffectString } from "@lineupkeep/collections";
import type { Config, Layer } from "effect";

import { externalDatabase } from "./database/external.ts";
import { localPostgres } from "./database/localPostgres.ts";
import { neonDatabase } from "./database/neon.ts";
import { cloudRunHost } from "./hosts/cloudRun.ts";
import { localContainerHost } from "./hosts/localContainer.ts";
import { localNodeHost } from "./hosts/localNode.ts";
import { developmentDatabaseLayer } from "./local/developmentDatabase.ts";
import type { DatabaseDeployment } from "./services/DatabaseDeployment.ts";
import type {
  HostDeployment,
  HostEnvironment,
  LocalHostOptions,
} from "./services/HostDeployment.ts";

export function stageSpec(name: string): StageSpec {
  switch (name) {
    case "development":
      return { name, host: "local", database: "development" };
    case "local":
      return { name, host: "local", database: "local" };
    case "local-container":
      return { name, host: "container", database: "local" };
    case "production":
    case "cloud-run":
      return { name, host: "cloud-run", database: "neon" };
    case "local-external-db":
      return { name, host: "local", database: "external" };
    default:
      throw new Error(`Unknown stage "${name}". Add an explicit stage policy in infra/stage.ts.`);
  }
}

export function databaseLayer(
  stage: StageSpec,
): Layer.Layer<
  DatabaseDeployment,
  Config.ConfigError,
  Layer.Services<ReturnType<typeof localPostgres>>
> {
  switch (stage.database) {
    case "development":
      return developmentDatabaseLayer;
    case "local":
      return localPostgres(stage.name);
    case "external":
      return externalDatabase;
    case "neon":
      return neonDatabase;
  }
}

export function hostLayer(
  stage: StageSpec,
  environment: HostEnvironment,
  options: LocalHostOptions = {},
): Layer.Layer<HostDeployment, Config.ConfigError, HostRequirements> {
  switch (stage.host) {
    case "local":
      return localNodeHost(environment, options);
    case "container":
      return localContainerHost(environment, options);
    case "cloud-run":
      return cloudRunHost(environment);
  }
}

export function assertLocalStage(stage: StageSpec, local: boolean): void {
  if (local && (stage.database === "neon" || stage.host === "cloud-run")) {
    throw new Error(
      "Local mode requires a local/external database and a local Node/container host",
    );
  }
}

export function assertVerificationStage(stage: string, runId: string, databaseName: string): void {
  if (
    !EffectString.startsWith(stage, "verify-") ||
    databaseName !== `lineupkeep-test-${EffectString.replaceAll(runId, "-", "")}`
  ) {
    throw new Error("Verification requires a verify stage and its disposable run-owned database");
  }
}

export type StageSpec = {
  readonly name: string;
  readonly host: "local" | "container" | "cloud-run";
  readonly database: "local" | "external" | "neon" | "development";
};

type HostRequirements = Layer.Services<
  | ReturnType<typeof localContainerHost>
  | ReturnType<typeof localNodeHost>
  | ReturnType<typeof cloudRunHost>
>;
