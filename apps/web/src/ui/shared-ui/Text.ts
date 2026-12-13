import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { type TextType, typeClass } from "#ui/shared-ui/type.ts";

const toneClass: Record<TextTone, string> = {
  default: "",
  muted: "text-ink-soft",
  faint: "text-ink-faint opacity-75",
  action: "text-action",
  danger: "text-danger",
  spot: "text-spot",
};

export type TextTone = "default" | "muted" | "faint" | "action" | "danger" | "spot";

export type TextProps<C> = {
  readonly type?: Extract<TextType, "body" | "body-strong" | "meta" | "label"> | undefined;
  readonly id?: string | undefined;
  readonly role?: "status" | undefined;
  readonly live?: "polite" | undefined;
  readonly tone?: TextTone | undefined;
  readonly emphasis?: "strong" | undefined;
  readonly selectable?: boolean | undefined;
  readonly wrap?: "words" | "preserve" | undefined;
  readonly truncate?: boolean | undefined;
  readonly nowrap?: boolean | undefined;
  readonly reserve?: "two-lines" | undefined;
  readonly srOnly?: boolean | undefined;
  readonly as?: "p" | "span" | undefined;
  readonly numeric?: boolean | undefined;
  readonly children: C;
};

export function Text<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: TextProps<C>,
): View.Content<M, View.Requirements<C>> {
  const tag = options.as === "span" ? h.span : h.p;
  return tag
    .attrs({
      id: options.id,
      role: options.role,
      "aria-live": options.live,
    })
    .class(
      cx(
        "max-w-[42.5rem] text-pretty",
        typeClass[options.type ?? "body"],
        options.emphasis === "strong" && "font-extrabold",
        options.type === "label" && "uppercase",
        toneClass[options.tone ?? "default"],
        options.numeric === true && "tabular-nums",
        options.selectable === true && "select-text",
        options.wrap === "words" && "break-words",
        options.wrap === "preserve" && "break-words whitespace-pre-wrap",
        options.truncate === true && "truncate",
        options.nowrap === true && "whitespace-nowrap",
        options.reserve === "two-lines" && "min-h-[2lh]",
        options.srOnly === true && "sr-only",
      ),
    )
    .children(options.children);
}
