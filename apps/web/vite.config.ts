import { fileURLToPath } from "node:url";

import solidPlugin from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/solid-start/plugin/vite";
import { nitro } from "nitro/vite";
import Icons from "unplugin-icons/vite";
import { defineConfig, type PluginOption } from "vite";

import { clientBoundary } from "./deploy/verifyComposition.ts";
import type { PreparedHostedLinkingStream } from "./src/server/hostedLinking/hostedLinkingStream.ts";
import { attachHostedLinkingUpgrade } from "./src/server/hostedLinking/wsUpgrade.ts";

export default defineConfig(({ command }) => {
  assertNodeDeploymentTarget();
  return {
    envDir: process.env["BUILD_WITHOUT_DOTENV"] === "true" ? false : "../..",
    ...(command === "serve" && process.env["DEVELOPMENT_STACK"] === "true"
      ? {
          cacheDir: "../../.artifacts/development/vite-cache",
        }
      : {}),
    ssr: {
      noExternal: ["@solidjs/signals"],
    },
    plugins: [
      tanstackStart(),
      hostedBrowserStreamPlugin(),
      clientBoundary(),
      ...(command === "build"
        ? [
            nitro({
              preset: "node-server",
              features: { websocket: true },
              handlers: [
                {
                  route: "/api/linking/session/:sessionId/stream",
                  handler: fileURLToPath(
                    new URL("./src/server/hostedLinking/nitroStream.ts", import.meta.url),
                  ),
                },
              ],
            }),
          ]
        : []),
      tailwindcss(),
      solidPlugin({ ssr: true, observe: true }),
      Icons({
        compiler: "solid",
        iconCustomizer: (_collection, _icon, props) => {
          props["aria-hidden"] = "true";
        },
      }),
    ],
    resolve: {
      alias: {
        "solid-js/store": "solid-js",
        ...(process.env["E2E_TEST_COMPOSITION"] === "true"
          ? {
              "#backend-runtime": new URL("../../e2e/testRuntime.ts", import.meta.url).pathname,
              "#verification-route": new URL("../../e2e/serviceRoute.ts", import.meta.url).pathname,
              "#verification-programs": new URL(
                `../../${process.env["E2E_SERVICE_PROGRAMS"] ?? "e2e/scenarios/services.ts"}`,
                import.meta.url,
              ).pathname,
            }
          : {}),
        "#deployment-target": new URL("./src/server/targets/node.ts", import.meta.url).pathname,
      },
    },
  };
});
const hostedBrowserUpgradeServers = new WeakSet<object>();
function hostedBrowserStreamPlugin(): PluginOption {
  return {
    name: "lineupkeep:hosted-browser-stream",
    apply: "serve",
    configureServer(server) {
      const httpServer = server.httpServer;
      if (httpServer === null || hostedBrowserUpgradeServers.has(httpServer)) {
        return;
      }
      hostedBrowserUpgradeServers.add(httpServer);
      attachHostedLinkingUpgrade({
        httpServer,
        resolveStream: async (request, sessionId) => {
          const runner: unknown = Reflect.get(server.environments.ssr, "runner");
          if (!isRunner(runner)) {
            throw new Error("The SSR environment cannot load the hosted browser route");
          }
          const stream: unknown = await runner.import(
            "#server/hostedLinking/hostedLinkingStream.ts",
          );
          if (!isHostedLinkingStream(stream)) {
            throw new Error("The SSR environment cannot handle the hosted browser route");
          }
          return await stream.prepareHostedLinkingStream(request, sessionId);
        },
      });
    },
  };
}
type HostedLinkingStream = {
  readonly prepareHostedLinkingStream: (
    request: Request,
    sessionId: string,
  ) => Promise<PreparedHostedLinkingStream>;
};
type Runner = {
  readonly import: (id: string) => Promise<unknown>;
};
function isRunner(value: unknown): value is Runner {
  return isRecord(value) && typeof value["import"] === "function";
}
function isHostedLinkingStream(value: unknown): value is HostedLinkingStream {
  return isRecord(value) && typeof value["prepareHostedLinkingStream"] === "function";
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function assertNodeDeploymentTarget(): void {
  const name = process.env["DEPLOY_TARGET"];
  if (name !== undefined && name !== "" && name !== "node") {
    throw new Error(`Unknown DEPLOY_TARGET "${name}": node.`);
  }
}
