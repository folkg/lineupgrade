import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { type TextType, typeClass } from "#ui/shared-ui/type.ts";

const layoutClass = {
  display: "max-w-[19ch] text-balance",
  "page-title": "max-w-[28ch] text-balance uppercase",
  "name-title": "text-pretty",
  "section-title": "text-pretty",
  "card-title": "break-words text-pretty",
  "body-strong": "break-words",
} as const;

export type HeadingType = Extract<
  TextType,
  "display" | "page-title" | "name-title" | "section-title" | "card-title" | "body-strong"
>;

export function Heading<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly level: 1 | 2 | 3 | 4;
    readonly type: HeadingType;
    readonly id?: string | undefined;
    readonly focusable?: boolean | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  const tag =
    options.level === 1 ? h.h1 : options.level === 2 ? h.h2 : options.level === 3 ? h.h3 : h.h4;
  return tag
    .attrs({
      id: options.id,
      tabindex: options.focusable === true ? "-1" : undefined,
    })
    .class(cx(layoutClass[options.type], typeClass[options.type]))
    .children(options.children);
}
