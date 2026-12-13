import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { typeClass } from "#ui/shared-ui/type.ts";

export function Badge<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly tone?: "accent" | "neutral" | undefined;
    readonly reserveLabel?: string | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  const toneClass = options.tone === "accent" ? "text-action" : "text-ink-soft";
  const settledClass =
    "[[data-settled=true]_&]:border-rule [[data-settled=true]_&]:bg-canvas [[data-settled=true]_&]:text-ink-soft";
  const pill = h.span
    .class(
      "inline-flex items-center border-2 border-rule-strong bg-paper px-2 py-1 uppercase",
      typeClass.badge,
      toneClass,
      settledClass,
      options.reserveLabel !== undefined && "col-start-1 row-start-1",
    )
    .children(options.children);
  if (options.reserveLabel === undefined) {
    return pill;
  }
  return h.span
    .class("inline-grid items-center justify-items-end")
    .children(
      h.span
        .attr("aria-hidden", "true")
        .class(
          "col-start-1 row-start-1 invisible pointer-events-none inline-flex items-center border-2 border-rule-strong bg-paper px-2 py-1 uppercase",
          typeClass.badge,
          toneClass,
          settledClass,
        )
        .children(options.reserveLabel),
      pill,
    );
}
