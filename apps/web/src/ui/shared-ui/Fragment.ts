import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function Fragment<M, C extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: { readonly children?: C | undefined } = {},
): View.Content<M, View.Requirements<C>> {
  return h.div.class("contents").children(options.children);
}
