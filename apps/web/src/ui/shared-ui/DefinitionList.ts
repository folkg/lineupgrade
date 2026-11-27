import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { Text } from "#ui/shared-ui/Text.ts";

export function DefinitionList<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly children: C;
    readonly compact?: boolean | undefined;
    readonly paired?: boolean | undefined;
  },
): View.Content<M, View.Requirements<C>> {
  return h.dl
    .class(
      cx(
        "grid gap-x-8 border-t border-rule",
        options.paired === true ? "grid-cols-2 gap-x-4" : "sm:grid-cols-2",
        options.compact === true ? "gap-y-1 pt-3" : "gap-y-3 pt-4",
      ),
    )
    .children(options.children);
}

export function Definition<M>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly term: string;
    readonly value: string;
    readonly compact?: boolean | undefined;
    readonly wide?: boolean | undefined;
  },
): View.Content<M> {
  const baseDiv = options.key === undefined ? h.div : h.div.key(options.key);
  return baseDiv
    .class(
      cx(
        options.compact === true ? "grid gap-0" : "grid gap-1",
        options.wide === true && "col-span-2 sm:col-span-1",
      ),
    )
    .children(
      h.dt.children(Text(h, { type: "meta", tone: "muted", children: options.term })),
      h.dd.class("min-w-0 break-words").children(
        Text(h, {
          type: "body",
          children: options.value
            .split(/(\d+)/u)
            .map((part) =>
              /^\d+$/u.test(part) ? h.span.class("tabular-nums").children(part) : part,
            ),
        }),
      ),
    );
}
