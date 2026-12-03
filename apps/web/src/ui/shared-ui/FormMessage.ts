import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function FormMessage<M, C extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: {
    readonly tone?: "danger" | "neutral" | undefined;
    readonly children?: C | undefined;
  } = {},
): View.Content<M, View.Requirements<C>> {
  return h.p
    .attr("role", "status")
    .class(
      "select-text text-meta",
      options.children === undefined ? "sr-only" : "min-h-[18px]",
      options.tone === "danger" ? "text-danger" : "text-ink-soft",
    )
    .children(options.children);
}
