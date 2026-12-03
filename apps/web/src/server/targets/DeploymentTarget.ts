import type {
  BackendRuntime,
  WorkerBackendServices,
} from "@lineupkeep/backend/runtime/BackendRuntime";

import type { HostedBrowserFactory } from "#server/hostedLinking/HostedBrowser.ts";

export type DeploymentTarget = {
  readonly backend: BackendRuntime;
  readonly workerBackend: BackendRuntime<WorkerBackendServices>;

  readonly hostedBrowser?: HostedBrowserFactory | undefined;

  readonly install: () => void;
};
