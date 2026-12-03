import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";

export function WorkMark<M>(
  h: Html.H<M>,
  options: {
    readonly trackClass?: string | undefined;
    readonly barClass?: string | undefined;
  } = {},
): View.Content<M> {
  return h.span
    .attrs({
      "aria-hidden": "true",
      "data-action-track": "",
    })
    .class(cx("pointer-events-none absolute overflow-hidden", options.trackClass ?? "inset-0"))
    .children(
      h.span
        .attr("data-action-mark", "work")
        .class(cx("absolute start-0", options.barClass ?? "bottom-0 h-[2px] w-[34%] bg-current")),
    );
}

export function ConfirmedMark<M>(
  h: Html.H<M>,
  options: { readonly class?: string | undefined } = {},
): View.Content<M> {
  return h.span
    .attrs({
      "aria-hidden": "true",
      "data-action-mark": "tick",
    })
    .class(cx("pointer-events-none absolute", options.class))
    .children(
      h.svg
        .attrs({
          fill: "none",
          height: "12",
          viewBox: "0 0 14 14",
          width: "12",
        })
        .children(
          h.path.attrs({
            d: "M2.5 7.4 5.6 10.4 11.4 3.4",
            stroke: "currentColor",
            "stroke-linecap": "square",
            "stroke-width": "1.7",
          }),
        ),
    );
}
