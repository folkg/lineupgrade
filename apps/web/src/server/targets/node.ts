import { existsSync } from "node:fs";
import { createRequire } from "node:module";

import { longRunningProcess } from "@lineupgrade/backend/runtime/BackendPlatform";

import { BackendRuntime } from "#backend-runtime";
import { cloudRunIdentityToken } from "#server/hostedLinking/cloudRunIdentity.ts";
import type { HostedBrowserFactory } from "#server/hostedLinking/HostedBrowser.ts";
import {
  createRemoteHostedBrowser,
  usesLocalHostedBrowserTransport,
} from "#server/hostedLinking/remoteHostedBrowser.ts";

import type { DeploymentTarget } from "./DeploymentTarget";

const platform = longRunningProcess();
const backend = BackendRuntime.make(platform);
const workerBackend = BackendRuntime.makeWorker(platform);

const localPlaywrightHostedBrowser: HostedBrowserFactory = {
  open: async (session, callbacks) => {
    const mod = await import("#server/hostedLinking/playwrightHostedBrowser.ts");
    return mod.playwrightHostedBrowser.open(session, callbacks);
  },
  closeAll: async () => {
    try {
      const mod = await import("#server/hostedLinking/playwrightHostedBrowser.ts");
      await mod.playwrightHostedBrowser.closeAll();
    } catch {
      return;
    }
  },
};

function isExecutablePathFn(value: unknown): value is () => unknown {
  return typeof value === "function";
}

function isLocalChromiumInstalled(): boolean {
  try {
    const require = createRequire(import.meta.url);
    const pw: unknown = require("playwright");
    if (typeof pw === "object" && pw !== null && "chromium" in pw) {
      const chromium: unknown = pw.chromium;
      if (
        typeof chromium === "object" &&
        chromium !== null &&
        "executablePath" in chromium &&
        isExecutablePathFn(chromium.executablePath)
      ) {
        const path = chromium.executablePath();
        return typeof path === "string" && existsSync(path);
      }
    }
    return false;
  } catch {
    return false;
  }
}

export const deploymentTarget: DeploymentTarget = {
  backend,
  workerBackend,
  hostedBrowser: hostedBrowserFactory(),
  install: () => {
    process.once("SIGINT", stopProcess);
    process.once("SIGTERM", stopProcess);
  },
};

function hostedBrowserFactory(): HostedBrowserFactory | undefined {
  const url = process.env["HOSTED_BROWSER_URL"];
  if (url === undefined || url === "") {
    return isLocalChromiumInstalled() ? localPlaywrightHostedBrowser : undefined;
  }
  const descriptorKey = process.env["HOSTED_BROWSER_DESCRIPTOR_KEY"];
  if (descriptorKey === undefined || descriptorKey === "") {
    throw new Error("HOSTED_BROWSER_DESCRIPTOR_KEY is required when HOSTED_BROWSER_URL is set");
  }
  return createRemoteHostedBrowser({
    url,
    descriptorKey,
    ...(usesLocalHostedBrowserTransport(url) ? {} : { identityToken: cloudRunIdentityToken }),
  });
}

function stopProcess(): void {
  const closed = deploymentTarget.hostedBrowser?.closeAll() ?? Promise.resolve();
  void closed
    .catch(() => undefined)
    .then(() => Promise.all([backend.dispose(), workerBackend.dispose()]))
    .then(
      () => process.exit(0),
      () => process.exit(1),
    );
}
