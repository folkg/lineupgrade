import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function Nav<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly label: string;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.nav
    .attr("aria-label", options.label)
    .class("flex flex-wrap items-center gap-x-5 gap-y-0 max-sm:gap-x-4")
    .children(options.children);
}
