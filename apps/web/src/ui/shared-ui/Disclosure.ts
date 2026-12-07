import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { ChevronRightIcon } from "#ui/shared-ui/icons.ts";

const disclosureSummaryClass = cx(
  "inline-flex w-fit cursor-pointer list-none items-start gap-2 text-body-strong text-ink",
  "[[data-settled=true]_&]:text-ink-soft",
  "underline decoration-2 underline-offset-4",
  "[&::-webkit-details-marker]:hidden",
  "focus-visible:outline-none focus-visible:shadow-focus",
);

export function Disclosure<
  M,
  CSummary extends View.Input<M, unknown>,
  CBody extends View.Input<M, unknown>,
>(
  h: Html.H<M>,
  options: {
    readonly summary: CSummary;
    readonly open?: boolean | undefined;
    readonly onToggle?: ((open: boolean) => NoInfer<M> | undefined) | undefined;
    readonly children: CBody;
  },
): View.Content<M, View.Requirements<CSummary> | View.Requirements<CBody>> {
  const detailsWithOpen = options.open === undefined ? h.details : h.details.open(options.open);
  const details =
    options.onToggle === undefined
      ? detailsWithOpen
      : detailsWithOpen.on("toggle", (payload) => options.onToggle?.(payload.newState === "open"));
  return details.class("group").children(
    h.summary.class(disclosureSummaryClass).children(
      ChevronRightIcon(h, {
        class:
          "mt-0.5 shrink-0 transition-transform duration-quick ease-out-cubic motion-reduce:transition-none group-open:rotate-90",
        size: "sm",
      }),
      h.span.class("min-w-0").children(options.summary),
    ),
    h.div.class("pt-2").children(options.children),
  );
}
