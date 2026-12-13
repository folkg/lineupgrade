import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";

import { AppApi } from "#ui/api/AppApi.ts";

const warmThrottleMillis = 60_000;
let lastWarmAtMillis = 0;

export class WarmHostedBrowserCommand extends Command.Service<WarmHostedBrowserCommand>()(
  "connections/WarmHostedBrowserCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => {
      if (typeof document === "undefined") {
        return Effect.void;
      }
      const now = Date.now();
      if (now - lastWarmAtMillis < warmThrottleMillis) {
        return Effect.void;
      }
      lastWarmAtMillis = now;
      return api.warmHostedBrowser().pipe(Effect.ignore);
    }),
  );
}
