import type { KnipConfig } from "knip";

export default ({ production }: { readonly production?: boolean }): KnipConfig => ({
  ignoreExportsUsedInFile: false,
  ignoreDependencies: ["@swc/core"],
  ignoreBinaries: ["ffmpeg", "ffprobe", "jj"],
  ignoreIssues: {
    "tsconfig.json": ["unlisted"],
    "packages/backend/package.json": ["subpaths"],
    ...(production === true ? productionTestSeams : {}),
  },
  workspaces: {
    ".": {
      playwright: false,
      entry: [
        ".dependency-cruiser.ts!",
        "scripts/coldStart.ts!",
        "e2e/playwright.config.ts",
        "e2e/mcpAccept.config.ts",
        "e2e/mcpAccept.local.ts",
        "e2e/mcpAccept.token.ts",
        "e2e/*.e2e.ts",
        "e2e/serviceRoute.ts",
        "e2e/testRuntime.ts",
        "e2e/scenarios/services.ts",
        "e2e/fakeResend.ts",
        "e2e/traceCollector.ts",
        "e2e/verify/doctor.ts",
        "e2e/verify/reporter.ts",
        "e2e/support.ts",
      ],
      project: ["**/*.{ts,tsx,mjs,cjs}", "!.agents/**", "!scripts/architectureFixture.ts!"],
    },
    infra: {
      entry: [
        "alchemy.run.ts!",
        "database.run.ts!",
        "platform.run.ts!",
        "build/run.ts!",
        "local/driver.ts!",
        "local/*.safety.test.ts",
        "local/*.container-safety.test.ts",
        "local/nodeEntry.ts!",
        "local/loopbackRelay.ts!",
        "state.ts!",
      ],
      project: ["**/*.ts"],
    },
    "apps/hosted-browser": {
      entry: ["src/main.ts!"],
      project: ["src/**/*.ts!", "deploy/**/*.ts"],
    },
    "packages/hosted-browser": {
      project: ["src/**/*.ts!"],
    },
    "apps/web": {
      ...(production === true ? { ignore: productionTestOnlyFiles } : {}),
      ignoreDependencies: [
        "@solidjs/diagnostics",
        "@solidjs/vite-plugin!",
        "@tailwindcss/vite!",
        ...(production === true ? ["@kobalte/core"] : []),
      ],
      project: ["src/**/*.ts!", "src/**/*.tsx!", "src/**/*.css!", "!src/**/*Test.ts!"],
      entry: ["src/server/targets/*.ts!", "deploy/**/*.ts"],
      vite: {
        config: [],
      },
    },
    "packages/backend": {
      drizzle: false,
      includeEntryExports: true,
      project: ["src/**/*.ts!", "scripts/**/*.ts", "!scripts/**/*.ts!", "!src/**/*Test.ts!"],
    },
    "packages/yahoo-sdk": {
      project: ["src/**/*.ts!", "!src/**/*Test.ts!"],
    },
  },
});

const productionTestOnlyFiles = [
  "src/browser/navigation/UnsavedChanges.tsx",
  "src/browser/navigation/useUnsavedChanges.ts",
  "src/browser/shared-ui/ConfirmDialog.tsx",
  "src/browser/shared-ui/SearchField.tsx",
  "src/browser/timing/delay.ts",
];

const productionTestSeams: Record<string, Array<"exports" | "types">> = {
  "tools/local-stack/*.ts": ["exports", "types"],
  "packages/backend/src/**/*Test.ts": ["exports", "types"],
  "packages/backend/src/contexts/connections/FantasyDay.ts": ["exports"],
  "packages/backend/src/contexts/connections/internal/ProfessionalTeamMap.ts": ["exports", "types"],
  "packages/backend/src/contexts/connections/internal/TransactionPlanEvaluation.ts": [
    "exports",
    "types",
  ],
  "packages/backend/src/contexts/connections/internal/TransactionPlanRepository.ts": [
    "exports",
    "types",
  ],
  "packages/backend/src/contexts/connections/internal/TransactionPlanService.ts": [
    "exports",
    "types",
  ],
  "packages/backend/src/contexts/connections/internal/TransactionMoveWorkflow.ts": [
    "exports",
    "types",
  ],
  "packages/backend/src/contexts/connections/internal/TransactionPlanTables.ts": ["exports"],
  "packages/backend/src/contexts/privacy/internal/AccountDataTables.ts": ["exports"],
  "packages/backend/src/contexts/privacy/internal/OwnedAccountSeedRepository.ts": ["exports"],
  "packages/backend/src/contexts/connections/internal/yahoo/YahooLineup.ts": ["exports", "types"],
  "packages/backend/src/database/dbUtilities.ts": ["exports"],
  "packages/backend/src/contexts/auth/User.ts": ["exports"],
  "packages/backend/src/contexts/auth/AuthorizationScopes.ts": ["exports"],
  "packages/backend/src/runtime/ApplicationScopes.ts": ["exports"],
  "packages/backend/src/runtime/GoogleCloudTelemetry.ts": ["exports"],
  "packages/backend/src/contexts/auth/AuthSession.ts": ["types"],
  "packages/backend/src/contexts/connections/Connection.ts": ["exports"],
  "apps/web/src/browser/session/authClient.ts": ["exports"],
  "apps/web/src/browser/teams/teamStatus.ts": ["exports"],
  "apps/web/src/browser/shared-ui/icons.tsx": ["exports"],
  "apps/web/src/browser/telemetry/telemetry.ts": ["exports", "types"],
  "apps/web/src/server/mcp/mcpServer.ts": ["exports"],
  "apps/web/src/server/telemetry/telemetryServer.ts": ["exports"],
  "apps/web/src/server/backendEntry.ts": ["exports"],
  "apps/hosted-browser/src/server.ts": ["types"],
  "infra/hosts/cloudRun.ts": ["exports"],
  "apps/web/src/server/lineupWorker.ts": ["exports"],
  "apps/web/src/server/googleOidc.ts": ["exports", "types"],
  "packages/backend/src/runtime/public-internet/transport/node/PublicInternetProcess.ts": [
    "exports",
  ],
};
