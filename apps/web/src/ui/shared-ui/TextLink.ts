import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { type TextType, typeClass } from "#ui/shared-ui/type.ts";

export function TextLink<
  M,
  CBody extends View.Input<M, unknown>,
  CIcon extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly id?: string | undefined;
    readonly href: string;
    readonly type?: Extract<TextType, "card-title" | "body-strong" | "meta"> | undefined;
    readonly tone?: "action" | "quiet" | undefined;
    readonly leadingIcon?: CIcon | undefined;
    readonly children: CBody;
  },
): View.Content<M, View.Requirements<CBody> | View.Requirements<CIcon>> {
  return h.a
    .attrs({ id: options.id, href: options.href })
    .class(
      cx(
        "justify-self-start focus-visible:outline-none focus-visible:shadow-focus",
        options.leadingIcon !== undefined && "inline-flex items-center gap-1.5",
        options.type === "card-title"
          ? cx("break-words text-ink hover:text-action", typeClass["card-title"])
          : cx(
              "underline decoration-2 underline-offset-4",
              typeClass[options.type ?? "body-strong"],
              options.tone === "quiet"
                ? "text-ink-soft hover:text-ink"
                : "text-action hover:text-action-hover",
            ),
      ),
    )
    .children(options.leadingIcon, options.children);
}
