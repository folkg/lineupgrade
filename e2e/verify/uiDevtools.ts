import type { Page, TestInfo } from "@playwright/test";

type SlowPhaseRecord = {
  readonly phase: "update" | "view" | "flush";
  readonly durationMs: number;
  readonly component?: string;
  readonly messageTag?: string;
};

type UiDevtoolsSnapshot = {
  readonly entries: ReadonlyArray<Record<string, unknown>>;
  readonly slowPhases: ReadonlyArray<SlowPhaseRecord>;
};

type UiDevtoolsSummary = {
  readonly totalEntries: number;
  readonly countsByTag: Readonly<Record<string, number>>;
  readonly mountsByComponent: Readonly<Record<string, number>>;
  readonly anomalies: {
    readonly failedCount: number;
    readonly droppedCount: number;
    readonly appShellRemounts: number;
    readonly slowPhaseCount: number;
  };
};

type VerifyWindow = Window & {
  __LINEUPGRADE_VERIFY_UI_LOG__?: boolean;
  __LINEUPGRADE_VERIFY_UI_DEVTOOLS__?: {
    readonly read: () => UiDevtoolsSnapshot;
  };
};

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

export function summarizeUiDevtools(snapshot: UiDevtoolsSnapshot): UiDevtoolsSummary {
  const countsByTag: Record<string, number> = {};
  const mountsByComponent: Record<string, number> = {};
  let failedCount = 0;
  let droppedCount = 0;

  for (const entry of snapshot.entries) {
    const tag = stringField(entry, "_tag") ?? "Unknown";
    countsByTag[tag] = (countsByTag[tag] ?? 0) + 1;
    if (tag === "Mounted") {
      const component = stringField(entry, "component");
      if (component !== undefined) {
        mountsByComponent[component] = (mountsByComponent[component] ?? 0) + 1;
      }
    } else if (tag === "Failed") {
      failedCount += 1;
    } else if (tag === "CommandDropped" || tag === "SendDropped") {
      droppedCount += 1;
    }
  }

  const appShellMounts = mountsByComponent["AppShell"] ?? 0;
  return {
    totalEntries: snapshot.entries.length,
    countsByTag,
    mountsByComponent,
    anomalies: {
      failedCount,
      droppedCount,
      appShellRemounts: appShellMounts > 1 ? appShellMounts - 1 : 0,
      slowPhaseCount: snapshot.slowPhases.length,
    },
  };
}

export async function enableUiDevtools(page: Page): Promise<void> {
  if (process.env["VERIFICATION_DIR"] === undefined) {
    return;
  }
  await page.addInitScript(() => {
    (window as VerifyWindow).__LINEUPGRADE_VERIFY_UI_LOG__ = true;
  });
}

export async function attachUiDevtools(
  page: Page,
  info: TestInfo,
  label = "primary",
): Promise<void> {
  if (process.env["VERIFICATION_DIR"] === undefined || page.isClosed()) {
    return;
  }
  let snapshot: UiDevtoolsSnapshot | undefined;
  try {
    snapshot = await page.evaluate(() => {
      const handle = (window as VerifyWindow).__LINEUPGRADE_VERIFY_UI_DEVTOOLS__;
      return handle?.read();
    });
  } catch {
    return;
  }
  if (snapshot === undefined) {
    return;
  }
  const summary = summarizeUiDevtools(snapshot);
  await info.attach(`ui-devtools-${label}.json`, {
    body: Buffer.from(JSON.stringify({ summary, ...snapshot }, null, 2)),
    contentType: "application/json",
  });
}
