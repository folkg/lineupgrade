import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { WorkMark } from "#ui/shared-ui/ActionMarks.ts";
import { Heading } from "#ui/shared-ui/Heading.ts";
import { Text } from "#ui/shared-ui/Text.ts";

export function NavigationProgress<M>(h: Html.H<M>): View.Content<M> {
  return h.div
    .attr("aria-hidden", "true")
    .class("pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-transparent")
    .children(
      WorkMark(h, {
        trackClass: "inset-0",
        barClass: "inset-y-0 w-[34%] bg-action",
      }),
    );
}

export function RouteLoadError<M>(
  h: Html.H<M>,
  options: {
    readonly title: string;
    readonly message: string;
  },
): View.Content<M> {
  return h.main
    .class("mx-auto grid max-w-3xl gap-2 px-6 py-16")
    .children(
      Heading(h, { level: 1, type: "section-title", children: options.title }),
      Text(h, { type: "body", tone: "muted", children: options.message }),
    );
}
