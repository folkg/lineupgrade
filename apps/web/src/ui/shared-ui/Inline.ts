import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { type Space, gapClass } from "#ui/shared-ui/space.ts";

export function Inline<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly as?: "div" | "span" | undefined;
    readonly gap: Space;
    readonly align?: "start" | "baseline" | undefined;
    readonly justify?: "between" | "end" | undefined;
    readonly fullWidth?: boolean | undefined;
    readonly fullWidthOnSmall?: boolean | undefined;
    readonly nowrap?: boolean | undefined;
    readonly growFirst?: boolean | undefined;
    readonly collapse?: boolean | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  const tag = options.as === "span" ? h.span : h.div;
  return tag
    .class(
      cx(
        options.as === "span" ? "inline-flex" : "flex",
        options.nowrap === true ? "flex-nowrap" : "flex-wrap",
        gapClass[options.gap],
        options.align === "start"
          ? "items-start"
          : options.align === "baseline"
            ? "items-baseline"
            : "items-center",
        options.justify === "between" && "justify-between",
        options.justify === "end" && "justify-end",
        options.growFirst === true && "[&>*:first-child]:min-w-0 [&>*:first-child]:flex-1",
        options.fullWidth === true && "w-full",
        options.fullWidthOnSmall === true &&
          "max-[559px]:col-span-2 max-[559px]:w-full max-[559px]:justify-start",
        options.collapse === true && "max-sm:grid max-sm:[&>*]:w-full",
      ),
    )
    .children(options.children);
}
