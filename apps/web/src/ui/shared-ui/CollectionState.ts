import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { WorkMark } from "#ui/shared-ui/ActionMarks.ts";

const stateClass =
  "grid min-h-[96px] content-center justify-items-start gap-1.5 border-t border-rule py-5 text-body text-ink-soft";

export function EmptyState<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly title: string;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.div
    .class(stateClass)
    .children(
      h.strong.class("text-body-strong text-ink").children(options.title),
      h.span.children(options.children),
    );
}

export function LoadingState<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly label: string;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.div
    .attrs({
      "aria-label": options.label,
      role: "status",
    })
    .class(stateClass)
    .children(
      h.span
        .attr("aria-hidden", "true")
        .class("relative block h-1 w-[120px] overflow-hidden bg-rule")
        .children(WorkMark(h, { trackClass: "inset-0", barClass: "inset-y-0 w-[34%] bg-action" })),
      h.span.children(options.children),
    );
}
