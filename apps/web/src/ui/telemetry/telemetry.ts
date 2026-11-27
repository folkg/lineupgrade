import { Array as EffectArray, String as EffectString } from "effect";

import type { TelemetryHold, TelemetryReportData } from "#contracts/telemetry/telemetryContract.ts";

export function buildClientErrorReport(
  _error: unknown,
  context: ErrorContext,
  location: { readonly pathname: string },
  traceId: string | undefined,
): TelemetryReportData {
  return {
    kind: "client_error",
    message: "ui.boundary_caught",
    thrownIn: EffectString.slice(0, 300)(joinPath(context.ownerPath)),
    caughtBy: EffectString.slice(0, 300)(joinPath(context.boundaryPath)),
    pathname: EffectString.slice(0, 200)(location.pathname),
    ...(traceId === undefined ? {} : { clientTraceId: traceId }),
  };
}

export function buildSlowInteractionReport(event: SlowInteraction): TelemetryReportData {
  return {
    kind: "slow_interaction",
    name: EffectString.slice(0, 100)(event.name),
    ...(event.target === undefined ? {} : { target: EffectString.slice(0, 100)(event.target) }),
    settledMs: event.settledMs,
    holds: EffectArray.map(event.holds, toTelemetryHold),
  };
}

export function createSendBudget(limit: number, windowMs: number, now: () => number): SendBudget {
  let count = 0;
  let windowStart = now();
  return {
    take: () => {
      const current = now();
      if (current - windowStart >= windowMs) {
        count = 1;
        windowStart = current;
        return true;
      }
      if (count >= limit) {
        return false;
      }
      count += 1;
      return true;
    },
  };
}

export function parseTraceId(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const segments = EffectString.split("-")(EffectString.trim(value));
  if (segments.length < 4) {
    return undefined;
  }
  const [, traceId] = segments;
  if (traceId === undefined || !/^[0-9a-f]{32}$/.test(traceId)) {
    return undefined;
  }
  return traceId;
}

export function sendTelemetryBeacon(data: TelemetryReportData): void {
  if (typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") {
    return;
  }
  navigator.sendBeacon(
    "/api/telemetry",
    new Blob([JSON.stringify(data)], { type: "application/json" }),
  );
}

function toTelemetryHold(hold: SlowHold): TelemetryHold {
  return {
    blockers: EffectString.slice(0, 300)(EffectArray.join(hold.blockers, ", ")),
    holdMs: hold.holdMs,
    acknowledged: hold.acknowledgements.length > 0,
  };
}

function joinPath(path: ReadonlyArray<string> | undefined): string {
  return path === undefined ? "unknown" : EffectArray.join(path, " › ");
}

export type SendBudget = {
  readonly take: () => boolean;
};

type ErrorContext = {
  readonly ownerPath?: ReadonlyArray<string> | undefined;
  readonly boundaryPath?: ReadonlyArray<string> | undefined;
};

type SlowInteraction = {
  readonly name: string;
  readonly target?: string | undefined;
  readonly settledMs: number;
  readonly holds: ReadonlyArray<SlowHold>;
};

type SlowHold = {
  readonly blockers: ReadonlyArray<string>;
  readonly holdMs: number;
  readonly acknowledgements: ReadonlyArray<unknown>;
};
