import { DateTime } from "effect";

import type { TransactionTimingPreference } from "#contexts/connections/TransactionPlans.ts";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function randomMinuteOfHour(): number {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return (bytes[0] ?? 0) % 60;
}

export function computeScheduledAt(input: {
  readonly runDay: string;
  readonly preference: TransactionTimingPreference;
  readonly providerTimeZone?: string | undefined;
  readonly minute?: number | undefined;
}): DateTime.Utc | undefined {
  if (!input.preference.enabled) {
    return undefined;
  }
  const minute = Math.min(59, Math.max(0, Math.trunc(input.minute ?? randomMinuteOfHour())));
  const windowStart = DateTime.toUtc(
    DateTime.makeZonedUnsafe(`${input.runDay}T${pad2(input.preference.windowStartHour)}:00:00`, {
      timeZone: input.preference.timeZone,
      adjustForTimeZone: true,
    }),
  );
  const candidate = DateTime.add(windowStart, { minutes: minute });
  if (input.providerTimeZone === undefined) {
    return candidate;
  }
  const providerDayStart = DateTime.toUtc(
    DateTime.makeZonedUnsafe(`${input.runDay}T00:00:00`, {
      timeZone: input.providerTimeZone,
      adjustForTimeZone: true,
    }),
  );
  if (DateTime.toEpochMillis(candidate) < DateTime.toEpochMillis(providerDayStart)) {
    return DateTime.add(providerDayStart, { minutes: minute });
  }
  return candidate;
}
