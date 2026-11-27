import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { typeClass } from "#ui/shared-ui/type.ts";

export function Badge<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly tone?: "accent" | "neutral" | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.span
    .class(
      "inline-flex items-center border-2 border-rule-strong bg-paper px-2 py-1 uppercase",
      typeClass.badge,
      options.tone === "accent" ? "text-action" : "text-ink-soft",
    )
    .children(options.children);
}
