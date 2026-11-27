import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { iconButtonClass, iconButtonFrameClass } from "#ui/shared-ui/Button.ts";

export function IconNavLink<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly href: string;
    readonly label: string;
    readonly title?: string | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.a
    .attrs({
      href: options.href,
      "aria-label": options.label,
      title: options.title ?? options.label,
    })
    .class(iconButtonClass)
    .children(
      h.span.attr("aria-hidden", "true").class(iconButtonFrameClass),
      h.span.class("relative").children(options.children),
    );
}
