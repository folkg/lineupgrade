import { Command, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import {
  applyTheme,
  readStoredTheme,
  storeTheme,
  type ThemePreference,
  ThemePreferenceSchema,
} from "#ui/app-shell/theme.ts";

export const ThemeProviderMessage = UiSchema.TaggedEnum({
  SetPreference: { preference: ThemePreferenceSchema },
  LoadedPreference: { preference: ThemePreferenceSchema },
  SystemThemeChanged: {},
});

const PersistTheme = Command.make(
  "PersistTheme",
  { args: { preference: ThemePreferenceSchema } },
  ({ preference }) =>
    Effect.sync(() => {
      storeTheme(preference);
      applyTheme(preference);
    }),
);

const ApplySystemTheme = Command.make("ApplySystemTheme", {}, () =>
  Effect.sync(() => {
    applyTheme("system");
  }),
);

const SyncThemeSubscription = Subscription.make(
  "SyncTheme",
  Stream.callback<typeof ThemeProviderMessage.Type>(
    Effect.fnUntraced(function* (queue) {
      if (
        typeof window === "undefined" ||
        typeof document === "undefined" ||
        typeof window.matchMedia !== "function"
      ) {
        return;
      }
      const stored = readStoredTheme();
      applyTheme(stored ?? "system");
      if (stored !== undefined && stored !== "system") {
        Queue.offerUnsafe(queue, ThemeProviderMessage.LoadedPreference({ preference: stored }));
      }
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      const onChange = (): void => {
        Queue.offerUnsafe(queue, ThemeProviderMessage.SystemThemeChanged());
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          media.addEventListener("change", onChange);
        }),
        () =>
          Effect.sync(() => {
            media.removeEventListener("change", onChange);
          }),
      );
    }),
  ),
);

export const ThemeProvider = Html.component({
  name: "ThemeProvider",
  model: Schema.Struct({ preference: ThemePreferenceSchema }),
  message: ThemeProviderMessage,
  shares: {
    value: ({ model }): { readonly preference: ThemePreference } => ({
      preference: model.preference,
    }),
    schema: Schema.Struct({ preference: ThemePreferenceSchema }),
    receives: ["SetPreference"],
  },
  restore: false,
}).make({
  init: () => ({ preference: "system" as const }),
  update: ($, message) =>
    ThemeProviderMessage.match(message, {
      SetPreference: ({ preference }) =>
        $.evolve({ preference }).run(PersistTheme.make({ preference }).pipe(Command.asNoop)),
      LoadedPreference: ({ preference }) => $.evolve({ preference }),
      SystemThemeChanged: () =>
        $.model.preference === "system"
          ? $.run(ApplySystemTheme.make({}).pipe(Command.asNoop))
          : $.model,
    }),
  subscriptions: () => [SyncThemeSubscription],
});
