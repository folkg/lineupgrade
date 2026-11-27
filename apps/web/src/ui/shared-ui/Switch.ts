import type { View } from "@effect/ui";
import { Switch as UiKitSwitch } from "@effect/ui-kit";
import type { Html } from "@effect/ui/html";

import { WorkMark } from "#ui/shared-ui/ActionMarks.ts";
import type { ActionState } from "#ui/shared-ui/actionState.ts";
import { cx } from "#ui/shared-ui/cx.ts";

export function Switch<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly checked: boolean;
    readonly compact?: boolean | undefined;
    readonly disabled?: boolean | undefined;
    readonly name: string;
    readonly state?: ActionState | undefined;
    readonly onToggle?:
      | ((event: { readonly checked: boolean }) => NoInfer<M> | undefined)
      | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  const state: ActionState = options.state ?? "idle";
  const working = state === "working";
  const blocked = working || options.disabled === true;

  return UiKitSwitch(h, {
    props: {
      checked: options.checked,
      disabled: blocked,
    },
    onToggle: options.onToggle,
    view: (parts) =>
      parts
        .root(
          h.button
            .attrs({
              "aria-busy": working ? "true" : undefined,
              "aria-label": options.name,
              "data-state": state,
            })
            .class(
              "group inline-flex min-h-tap-target items-center gap-2.5 text-meta text-ink focus-visible:outline-none focus-visible:shadow-focus disabled:cursor-not-allowed disabled:opacity-70",
            ),
        )
        .children(
          h.span.class(options.compact === true && "sr-only").children(options.children),
          h.span
            .attr("aria-hidden", "true")
            .class(
              cx(
                "relative inline-flex h-[1.375rem] w-[2.5rem] shrink-0 items-center overflow-hidden p-[3px] ring-2 ring-rule-strong ring-inset transition-colors duration-quick ease-out-cubic",
                options.checked ? "bg-action" : "bg-paper",
              ),
            )
            .children(
              parts.thumb(
                h.span.class(
                  cx(
                    "size-4 transition-transform duration-quick ease-out-cubic",
                    options.checked
                      ? "translate-x-[1.125rem] bg-on-action"
                      : "translate-x-0 bg-ink",
                  ),
                ),
              ),
              working &&
                WorkMark(h, {
                  class: cx(
                    "inset-x-0 bottom-0 w-[34%]",
                    options.checked ? "bg-on-action" : "bg-rule-strong",
                  ),
                }),
            ),
        ),
  });
}
