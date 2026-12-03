import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { Heading } from "#ui/shared-ui/Heading.ts";

export function SectionTitle<
  M,
  CBody extends View.Input<M, unknown>,
  CAside extends View.Input<M, unknown> = undefined,
  CAction extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly id?: string | undefined;
    readonly level?: 2 | 3 | undefined;
    readonly focusable?: boolean | undefined;
    readonly aside?: CAside | undefined;
    readonly action?: CAction | undefined;
    readonly children: CBody;
  },
): View.Content<
  M,
  View.Requirements<CBody> | View.Requirements<CAside> | View.Requirements<CAction>
> {
  return h.div
    .class(
      "flex min-h-tap-target flex-wrap items-end justify-between gap-x-4 gap-y-1 border-b-section pb-2",
    )
    .children(
      h.div.class("flex flex-wrap items-baseline gap-x-3 gap-y-1").children(
        Heading(h, {
          id: options.id,
          level: options.level ?? 2,
          type: "section-title",
          focusable: options.focusable === true,
          children: options.children,
        }),
        options.aside,
      ),
      options.action,
    );
}
