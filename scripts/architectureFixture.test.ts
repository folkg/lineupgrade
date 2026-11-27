import { expect, it } from "vitest";

import { checkArchitecture, checkLint } from "./architectureFixture.ts";

it("isolates architecture fixtures with the same paths without changing the working directory", async () => {
  const cwd = process.cwd();
  const rejectedPath = "apps/web/src/server/foreign.ts";
  const acceptedPath = "apps/web/src/server/apiRouter.ts";

  const [rejected, accepted] = await Promise.all([
    checkArchitecture({
      [rejectedPath]: 'import "./mcp/tools.ts";',
      "apps/web/src/server/mcp/tools.ts": "export const value = 1;",
    }),
    checkArchitecture({
      [acceptedPath]: 'import "./mcp/tools.ts";',
      "apps/web/src/server/mcp/tools.ts": "export const value = 1;",
    }),
  ]);
  const repeated = await checkArchitecture({
    [rejectedPath]: 'import "./mcp/tools.ts";',
    "apps/web/src/server/mcp/tools.ts": "export const value = 1;",
  });

  expect(rejected.status).toBeGreaterThan(0);
  expect(rejected.output).toContain("mcp-only-used-by-protocol-route");
  expect(accepted.status, accepted.output).toBe(0);
  expect(repeated.status).toBeGreaterThan(0);
  expect(repeated.output).toContain("mcp-only-used-by-protocol-route");
  expect(process.cwd()).toBe(cwd);
});

it("checks fixture types as well as architecture rules", async () => {
  const result = await checkLint({
    "apps/web/src/browser/Foreign.ts":
      'import "@kobalte/core"; export const count: number = "invalid";',
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
  expect(result.output).toContain("Type 'string' is not assignable to type 'number'");
});
