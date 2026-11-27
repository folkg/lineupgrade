import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { buttonClass } from "#ui/shared-ui/Button.ts";
import { cx } from "#ui/shared-ui/cx.ts";

export function DownloadLink<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly href: string;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.a
    .attrs({
      download: "",
      href: options.href,
    })
    .class(cx(buttonClass({ variant: "secondary" }), "justify-self-start"))
    .children(options.children);
}
