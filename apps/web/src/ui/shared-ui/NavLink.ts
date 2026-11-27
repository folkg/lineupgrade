import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";

const navLinkClass =
  "relative inline-flex min-h-tap-target items-center text-label uppercase text-ink-soft transition-[color] duration-quick ease-out-cubic after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-transparent after:content-[''] hover:text-ink focus-visible:outline-none focus-visible:shadow-focus data-[status=active]:text-ink data-[status=active]:after:bg-rule-strong data-[status=active]:hover:text-ink";

export function NavLink<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly href: string;
    readonly active?: boolean | undefined;
    readonly class?: string | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.a
    .attrs({
      href: options.href,
      "aria-current": options.active === true ? "page" : undefined,
      "data-status": options.active === true ? "active" : undefined,
    })
    .class(cx(navLinkClass, options.class))
    .children(options.children);
}
