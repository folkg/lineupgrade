import { assert, describe, it } from "@effect/vitest";
import { DateTime } from "effect";

import { defaultTransactionTimingPreference } from "#contexts/connections/TransactionPlans.ts";

import { computeScheduledAt } from "./TransactionTiming.ts";

describe("TransactionTiming.computeScheduledAt", () => {
  it("returns undefined when randomized timing is disabled", () => {
    const result = computeScheduledAt({
      runDay: "2026-12-08",
      preference: defaultTransactionTimingPreference,
      providerTimeZone: "America/Los_Angeles",
      minute: 23,
    });
    assert.isUndefined(result);
  });

  it("picks the exact minute inside the chosen 1-hour window in the user's timezone", () => {
    const result = computeScheduledAt({
      runDay: "2026-12-08",
      preference: {
        enabled: true,
        windowStartHour: 5,
        timeZone: "America/Chicago",
      },
      providerTimeZone: "America/Los_Angeles",
      minute: 23,
    });
    assert.isDefined(result);
    assert.strictEqual(DateTime.formatIso(result), "2026-12-08T11:23:00.000Z");
  });

  it("clamps against the provider's league day rollover when the user's hour is earlier", () => {
    const result = computeScheduledAt({
      runDay: "2026-12-08",
      preference: {
        enabled: true,
        windowStartHour: 0,
        timeZone: "America/New_York",
      },
      providerTimeZone: "America/Los_Angeles",
      minute: 23,
    });
    assert.isDefined(result);
    assert.strictEqual(DateTime.formatIso(result), "2026-12-08T08:23:00.000Z");
  });

  it("does not clamp when no provider timezone is supplied", () => {
    const result = computeScheduledAt({
      runDay: "2026-12-08",
      preference: {
        enabled: true,
        windowStartHour: 0,
        timeZone: "America/New_York",
      },
      minute: 23,
    });
    assert.isDefined(result);
    assert.strictEqual(DateTime.formatIso(result), "2026-12-08T05:23:00.000Z");
  });
});
