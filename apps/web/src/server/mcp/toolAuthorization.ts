import type { AuthenticatedAgent } from "@lineupgrade/backend/auth/Auth";
import type { AuthorizationScope } from "@lineupgrade/backend/auth/AuthorizationScopes";
import type { ToolCallClass } from "@lineupgrade/backend/toolCalls/ToolCallQuota";
import { Context, Effect } from "effect";
import { Tool } from "effect/ai";

export class RequiredScope extends Context.Service<RequiredScope, AuthorizationScope>()(
  "@lineupgrade/web/server/mcp/toolAuthorization/RequiredScope",
) {}

export const CurrentMcpAgent = Context.Reference<AuthenticatedAgent | undefined>(
  "@lineupgrade/web/server/mcp/toolAuthorization/CurrentMcpAgent",
  { defaultValue: () => undefined },
);

export const requireMcpAgent: Effect.Effect<AuthenticatedAgent> = Effect.gen(function* () {
  const agent = yield* CurrentMcpAgent;
  if (agent === undefined) {
    return yield* Effect.die(
      new Error("Authenticated MCP agent is missing from the request context"),
    );
  }
  return agent;
});

export function toolCallClass(tool: Tool.Any | undefined): ToolCallClass {
  if (tool === undefined) {
    return "write";
  }
  if (Context.get(tool.annotations, Tool.Destructive)) {
    return "destructive";
  }
  return Context.get(tool.annotations, Tool.Readonly) ? "read" : "write";
}
