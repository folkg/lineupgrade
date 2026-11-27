import type { IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";

import { EffectString } from "@lineupkeep/collections";
import solidPlugin from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/solid-start/plugin/vite";
import nodeAdapter from "crossws/adapters/node";
import { Array as EffectArray } from "effect";
import { nitro } from "nitro/vite";
import Icons from "unplugin-icons/vite";
import { defineConfig, type PluginOption } from "vite";

import { clientBoundary } from "./deploy/verifyComposition.ts";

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
      const adapter = nodeAdapter({
        resolve: async (request) => {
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
          const pathname = new URL(request.url).pathname;
          const sessionId = EffectString.split(pathname, "/")[4];
          if (sessionId === undefined) {
            return {};
          }
          const hooks: unknown = await stream.hostedLinkingHooks(request, sessionId);
          return isRecord(hooks) ? hooks : {};
        },
      });
      httpServer.on(
        "upgrade",
        (request: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => {
          const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
          if (
            !EffectString.startsWith(pathname, "/api/linking/session/") ||
            !EffectString.endsWith(pathname, "/stream")
          ) {
            return;
          }
          void adapter.handleUpgrade(request, socket, head, upgradeRequest(request));
        },
      );
    },
  };
}
type HostedLinkingStream = {
  readonly hostedLinkingHooks: (
    request: Request,
    sessionId: string,
  ) => Promise<Record<string, unknown>>;
};
type Runner = {
  readonly import: (id: string) => Promise<unknown>;
};
function isRunner(value: unknown): value is Runner {
  return isRecord(value) && typeof value["import"] === "function";
}
function isHostedLinkingStream(value: unknown): value is HostedLinkingStream {
  return isRecord(value) && typeof value["hostedLinkingHooks"] === "function";
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function upgradeRequest(request: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) {
      headers.set(name, EffectArray.isArray(value) ? EffectArray.join(value, ", ") : value);
    }
  }
  return new Request(new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`), {
    method: request.method ?? "GET",
    headers,
  });
}
function assertNodeDeploymentTarget(): void {
  const name = process.env["DEPLOY_TARGET"];
  if (name !== undefined && name !== "" && name !== "node") {
    throw new Error(`Unknown DEPLOY_TARGET "${name}": node.`);
  }
}
