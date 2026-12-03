import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";

const toneClass = {
  action: "text-action",
  danger: "text-danger",
  muted: "text-ink-soft",
} as const;

export function StatusIcon<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly label: string;
    readonly tone: keyof typeof toneClass;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.span
    .attrs({
      "aria-label": options.label,
      role: "img",
      title: options.label,
    })
    .class(cx("mt-0.5 inline-flex shrink-0", toneClass[options.tone]))
    .children(options.children);
}
