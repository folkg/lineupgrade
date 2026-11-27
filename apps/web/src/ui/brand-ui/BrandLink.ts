import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { BrandMark } from "#ui/brand-ui/BrandMark.ts";
import { typeClass } from "#ui/shared-ui/type.ts";

export function BrandLink<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly href: string;
    readonly ariaLabel: string;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.a
    .attrs({
      "aria-label": options.ariaLabel,
      href: options.href,
    })
    .class(
      `inline-flex min-h-tap-target items-center gap-2.5 text-ink lowercase no-underline focus-visible:outline-none focus-visible:shadow-focus ${typeClass.label}`,
    )
    .children(BrandMark(h), h.span.children(options.children));
}
