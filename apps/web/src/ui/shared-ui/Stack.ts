import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { type Space, gapClass } from "#ui/shared-ui/space.ts";

export function Stack<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly gap: Space;
    readonly align?: "start" | undefined;
    readonly as?: "div" | "section" | undefined;
    readonly hide?: "phone" | "wide" | undefined;
    readonly id?: string | undefined;
    readonly hidden?: boolean | undefined;
    readonly label?: string | undefined;
    readonly labelledBy?: string | undefined;
    readonly measure?: "control" | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  const baseTag = options.as === "section" ? h.section : h.div;
  const tag = options.key === undefined ? baseTag : baseTag.key(options.key);
  return tag
    .attrs({
      id: options.id,
      hidden: options.hidden === true ? "" : undefined,
      "aria-label": options.label,
      "aria-labelledby": options.labelledBy,
    })
    .class(
      cx(
        "grid",
        gapClass[options.gap],
        options.align === "start" && "justify-items-start",
        options.measure === "control" && "max-w-[24rem]",
        options.hide === "phone" && "max-sm:hidden",
        options.hide === "wide" && "sm:hidden",
      ),
    )
    .children(options.children);
}
