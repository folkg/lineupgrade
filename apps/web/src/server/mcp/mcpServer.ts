import { productName } from "@lineupgrade/brand/product";
import { Layer } from "effect";
import { McpProtocol, McpServer, Toolkit } from "effect/ai";
import { dual } from "effect/Function";
import { HttpRouter } from "effect/http";

import { runBackend } from "#server/backendEntry.ts";

import { connectionToolHandlers, connectionTools } from "./connectionTools";
import { fantasyQueryToolHandlers, fantasyQueryTools } from "./fantasyQueryTools";
import { feedbackToolHandlers, feedbackTools } from "./feedbackTools";
import { lineupToolHandlers, lineupTools } from "./lineupTools";
import { createMcpEndpoint } from "./mcpEndpoint";
import { proposalToolHandlers, proposalTools } from "./proposalTools";
import { snapshotToolHandlers, snapshotTools } from "./snapshotTools";
import { teamToolHandlers, teamTools } from "./teamTools";

export const applicationTools = Toolkit.merge(
  connectionTools,
  fantasyQueryTools,
  proposalTools,
  snapshotTools,
  lineupTools,
  teamTools,
  feedbackTools,
);
const applicationHandlers = Layer.mergeAll(
  connectionToolHandlers,
  fantasyQueryToolHandlers,
  proposalToolHandlers,
  snapshotToolHandlers,
  lineupToolHandlers,
  teamToolHandlers,
  feedbackToolHandlers,
);
const applicationRegistrations = McpServer.toolkit(applicationTools).pipe(
  Layer.provide(applicationHandlers),
);
const applicationIdentity = { name: productName, version: "1.0.0" } as const;
const applicationEndpoint = createMcpEndpoint({
  toolkit: applicationTools,
  application: applicationIdentity,
  compile: (path) =>
    HttpRouter.toHttpEffect(
      McpServer.layerHttpRequestScoped({
        ...applicationIdentity,
        path,
        protocols: [McpProtocol.v2026_07_28],
        registrations: applicationRegistrations,
      }),
    ),
});

export const handleMcpRequest: {
  (
    run?: (
      request: Request,
      operation: "mcp.request",
      program: ReturnType<typeof applicationEndpoint.handle>,
    ) => Promise<Response>,
  ): (request: Request) => Promise<Response>;
  (
    request: Request,
    run?: (
      request: Request,
      operation: "mcp.request",
      program: ReturnType<typeof applicationEndpoint.handle>,
    ) => Promise<Response>,
  ): Promise<Response>;
} = dual(
  (args) => typeof args[0] !== "function",
  (
    request: Request,
    run: (
      request: Request,
      operation: "mcp.request",
      program: ReturnType<typeof applicationEndpoint.handle>,
    ) => Promise<Response> = runBackend,
  ): Promise<Response> =>
    run(request, "mcp.request", applicationEndpoint.handle(request)).catch(() =>
      Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal error" } },
        { status: 500 },
      ),
    ),
);
