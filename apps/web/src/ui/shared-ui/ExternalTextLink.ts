import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { type TextType, typeClass } from "#ui/shared-ui/type.ts";

export function ExternalTextLink<
  M,
  CBody extends View.Input<M, unknown>,
  CIcon extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly href: string;
    readonly label: string;
    readonly type?: Extract<TextType, "body-strong" | "meta"> | undefined;
    readonly tone?: "action" | "quiet" | undefined;
    readonly trailingIcon?: CIcon | undefined;
    readonly children: CBody;
  },
): View.Content<M, View.Requirements<CBody> | View.Requirements<CIcon>> {
  return h.a
    .attrs({
      "aria-label": options.label,
      href: options.href,
      rel: "noreferrer",
      target: "_blank",
      title: options.label,
    })
    .class(
      cx(
        "justify-self-start underline decoration-2 underline-offset-4 focus-visible:outline-none focus-visible:shadow-focus",
        options.trailingIcon !== undefined && "inline-flex items-center gap-1.5",
        typeClass[options.type ?? "meta"],
        options.tone === "quiet"
          ? "text-ink-soft hover:text-ink"
          : "text-action hover:text-action-hover",
      ),
    )
    .children(options.children, options.trailingIcon);
}
