import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function Time<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly datetime: string;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.time.attr("datetime", options.datetime).class("tabular-nums").children(options.children);
}
