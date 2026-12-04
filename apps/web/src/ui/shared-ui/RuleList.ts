import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";

export function RuleList<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly settling?: boolean | undefined;
    readonly busy?: boolean | undefined;
    readonly surface?: "rules" | "cards" | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.ol
    .attrs({
      "aria-busy": options.busy === true ? "true" : undefined,
      "data-motion": options.settling === true ? "settle" : undefined,
      "data-state": options.busy === true ? "working" : undefined,
    })
    .class(options.surface === "cards" ? "grid w-full gap-6" : "w-full")
    .children(options.children);
}

export function RuleListItem<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly layout?: "stack" | "columns" | "leading" | undefined;
    readonly dense?: boolean | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  const li = options.key === undefined ? h.li : h.li.key(options.key);
  return li
    .class("grid border-b border-rule last:border-b-0")
    .children(
      h.div
        .class(
          cx(
            "grid min-h-0 gap-3",
            options.dense === true ? "py-3" : "py-4",
            options.dense !== true &&
              (options.layout === "columns" || options.layout === "leading") &&
              "md:py-5",
            options.layout === "columns" &&
              "min-[560px]:grid-cols-[minmax(0,1fr)_auto] min-[560px]:items-start min-[560px]:gap-x-4",
            options.layout === "leading" &&
              "md:grid-cols-[8.5rem_minmax(0,1fr)] md:items-start md:gap-6",
          ),
        )
        .children(options.children),
    );
}

export function RuleListFooter<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.div
    .class(
      "grid min-h-0 gap-3 border-t border-rule py-3 min-[560px]:grid-cols-[minmax(0,1fr)_auto] min-[560px]:items-center min-[560px]:gap-x-4",
    )
    .children(options.children);
}
