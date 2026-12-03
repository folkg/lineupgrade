import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";

export function Notice<
  M,
  CT extends View.Input<M, unknown>,
  CB extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly id?: string | undefined;
    readonly tone: "danger" | "neutral";
    readonly title: CT;
    readonly items?: ReadonlyArray<string> | undefined;
    readonly children?: CB | undefined;
  },
): View.Content<M, View.Requirements<CT> | View.Requirements<CB>> {
  return h.div
    .attrs({ id: options.id })
    .class(
      cx(
        "grid max-w-[42.5rem] select-text gap-1.5 border-s-2 ps-4",
        options.tone === "danger" ? "border-danger" : "border-rule-strong",
      ),
    )
    .children(
      h.p
        .class(cx("text-label uppercase", options.tone === "danger" ? "text-danger" : "text-ink"))
        .children(options.title),
      options.items !== undefined &&
        h.ul.class("grid gap-1").children(
          options.items.map((item, index) =>
            h.li
              .key(`${String(index)}:${item}`)
              .class(cx("text-meta", options.tone === "danger" ? "text-danger" : "text-ink-soft"))
              .children(item),
          ),
        ),
      options.children,
    );
}
