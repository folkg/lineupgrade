import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function Split<M, CA extends View.Input<M, unknown>, CB extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly aside: CA;
    readonly children: CB;
  },
): View.Content<M, View.Requirements<CA> | View.Requirements<CB>> {
  return h.div
    .class("grid items-start gap-8 min-[640px]:grid-cols-[minmax(0,1fr)_13rem]")
    .children(
      h.div.class("min-w-0 min-[640px]:order-2").children(options.aside),
      h.div.class("min-w-0 min-[640px]:order-1").children(options.children),
    );
}
