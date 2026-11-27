import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { ConfirmedMark, WorkMark } from "#ui/shared-ui/ActionMarks.ts";
import type { ActionState } from "#ui/shared-ui/actionState.ts";
import { type ButtonOptions, buttonClass } from "#ui/shared-ui/Button.ts";
import { cx } from "#ui/shared-ui/cx.ts";

export function ButtonLink<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: ButtonOptions & {
    readonly href: string;
    readonly class?: string | undefined;
    readonly actionState?: ActionState | undefined;
    readonly confirmed?: boolean | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  const state: ActionState = options.actionState ?? "idle";
  const working = state === "working";
  return h.a
    .attrs({
      href: options.href,
      "data-state": state,
      "aria-busy": working ? "true" : undefined,
      "aria-disabled": working ? "true" : undefined,
    })
    .class(
      cx(
        buttonClass(options),
        options.confirmed === true && "ps-9 pe-9",
        working && "pointer-events-none",
        options.class,
      ),
    )
    .children(
      options.children,
      working && WorkMark(h, { class: "inset-x-0 bottom-0 w-[34%]" }),
      state === "done" &&
        options.confirmed === true &&
        ConfirmedMark(h, { class: "start-3 top-1/2 -translate-y-1/2" }),
    );
}
