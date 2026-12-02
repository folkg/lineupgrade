import { defineConfig } from "vitest/config";

const maxWorkers = "70%";
const hangGuardTimeoutMs = 30_000;

const chromiumTests = [
  "apps/hosted-browser/src/server.test.ts",
  "apps/web/src/server/hostedLinking/playwrightHostedBrowser.test.ts",
];

const nodeExclude = [
  "infra/local/*.safety.test.ts",
  "infra/local/*.container-safety.test.ts",
  "node_modules/**",
  "**/node_modules/**",
  "**/dist/**",
  ...chromiumTests,
];
if (process.env["VITEST_NODE_MAIN"] === "1") {
  nodeExclude.push("scripts/dependencyCruiser.test.ts", "scripts/oxlint.test.ts");
}

const nodeProject = {
  mode: "production",
  resolve: {
    conditions: ["import", "module", "node"],
  },
  test: {
    deps: {
      optimizer: {
        ssr: { enabled: false },
      },
    },
  },
};

export default defineConfig({
  test: {
    projects: [
      ...(process.env["INFRA_SAFETY_MANIFEST"] === undefined
        ? []
        : [
            {
              test: {
                name: "safety-node",
                include: ["infra/local/*.safety.test.ts"],
                fileParallelism: false,
                maxWorkers: 1,
                testTimeout: 180_000,
                hookTimeout: 120_000,
              },
            },
            {
              test: {
                name: "safety-container",
                include: ["infra/local/*.container-safety.test.ts"],
                fileParallelism: false,
                maxWorkers: 1,
                testTimeout: 180_000,
                hookTimeout: 120_000,
              },
            },
          ]),
      {
        ...nodeProject,
        test: {
          ...nodeProject.test,
          name: "node",
          maxWorkers,
          testTimeout: hangGuardTimeoutMs,
          hookTimeout: hangGuardTimeoutMs,
          sequence: { groupOrder: 0 },
          include: [
            "apps/**/*.test.ts",
            "packages/**/*.test.ts",
            "scripts/**/*.test.ts",
            "infra/**/*.test.ts",
          ],
          exclude: nodeExclude,
        },
      },
      {
        ...nodeProject,
        test: {
          ...nodeProject.test,
          name: "chromium",
          maxWorkers: 1,
          sequence: { groupOrder: 1 },
          include: chromiumTests,
          exclude: ["node_modules/**", "**/node_modules/**", "**/dist/**"],
        },
      },
    ],
  },
});
