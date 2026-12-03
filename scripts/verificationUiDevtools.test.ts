import { describe, expect, it } from "vitest";

import { summarizeUiDevtools } from "#e2e/verify/uiDevtools.ts";

describe("summarizeUiDevtools", () => {
  it("counts lifecycle tags, component mounts, and flags anomalies", () => {
    const summary = summarizeUiDevtools({
      entries: [
        { _tag: "Mounted", component: "AppShell" },
        { _tag: "Mounted", component: "TeamsPage" },
        { _tag: "QueryChanged", component: "TeamsPage" },
        { _tag: "Update", component: "TeamsPage" },
        { _tag: "Mounted", component: "AppShell" },
        { _tag: "CommandDropped", component: "TeamsPage" },
        { _tag: "Failed", component: "TeamsPage" },
      ],
      slowPhases: [{ phase: "flush", durationMs: 24.5 }],
    });

    expect(summary).toEqual({
      totalEntries: 7,
      countsByTag: {
        Mounted: 3,
        QueryChanged: 1,
        Update: 1,
        CommandDropped: 1,
        Failed: 1,
      },
      mountsByComponent: {
        AppShell: 2,
        TeamsPage: 1,
      },
      anomalies: {
        failedCount: 1,
        droppedCount: 1,
        appShellRemounts: 1,
        slowPhaseCount: 1,
      },
    });
  });

  it("reports zero anomalies for a healthy single-shell session", () => {
    const summary = summarizeUiDevtools({
      entries: [
        { _tag: "Mounted", component: "AppShell" },
        { _tag: "Mounted", component: "TeamsPage" },
        { _tag: "QueryChanged", component: "TeamsPage" },
      ],
      slowPhases: [],
    });

    expect(summary.anomalies).toEqual({
      failedCount: 0,
      droppedCount: 0,
      appShellRemounts: 0,
      slowPhaseCount: 0,
    });
  });
});
