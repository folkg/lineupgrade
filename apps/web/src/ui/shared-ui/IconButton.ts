import type { View } from "@effect/ui";
import { type ButtonElement, Button as UiKitButton } from "@effect/ui-kit";
import type { Html } from "@effect/ui/html";

import { ConfirmedMark, WorkMark } from "#ui/shared-ui/ActionMarks.ts";
import type { ActionState } from "#ui/shared-ui/actionState.ts";
import { iconButtonClass, iconButtonFrameClass } from "#ui/shared-ui/Button.ts";

export type IconButtonProps<M, R = never, C extends View.Input<M, unknown> = undefined> = {
  readonly element?: ButtonElement<M, R> | undefined;
  readonly label: string;
  readonly title?: string | undefined;
  readonly state?: ActionState | undefined;
  readonly confirmed?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly expanded?: boolean | undefined;
  readonly onPress: NoInfer<M>;
  readonly children: C;
};

export function IconButton<M, R, const C extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: IconButtonProps<M, R, C> & { readonly element: ButtonElement<M, R> },
): View.Content<M, R | View.Requirements<C>>;
export function IconButton<M, const C extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: Omit<IconButtonProps<M, never, C>, "element"> & { readonly element?: undefined },
): View.Content<M, View.Requirements<C>>;
export function IconButton<M, R = never, const C extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: IconButtonProps<M, R, C>,
): View.Content<M, R | View.Requirements<C>> {
  const state: ActionState = options.state ?? "idle";
  const working = state === "working";
  const disabled = !working && options.disabled === true;
  const title = options.title ?? options.label;

  return h.span
    .attr("title", title)
    .class("inline-flex")
    .children(
      UiKitButton(h, {
        ...(options.element === undefined ? {} : { element: options.element }),
        props: {
          disabled: working || disabled,
          focusableWhenDisabled: disabled,
          type: "button",
        },
        onPress: options.onPress,
      })
        .attrs({
          "aria-busy": working ? "true" : undefined,
          "aria-expanded":
            options.expanded === true ? "true" : options.expanded === false ? "false" : undefined,
          "aria-label": options.label,
          "data-confirmation": options.confirmed === true ? "tick" : undefined,
          "data-state": state,
          title,
        })
        .class(iconButtonClass)
        .children(
          h.span.attr("aria-hidden", "true").class(iconButtonFrameClass),
          h.span.attr("data-action-glyph", "").class("relative").children(options.children),
          working &&
            h.span
              .class(
                "pointer-events-none absolute inset-x-2 bottom-[calc(0.5rem+1px)] h-px overflow-hidden",
              )
              .children(WorkMark(h, { class: "start-0 top-0 w-[34%]" })),
          state === "done" &&
            options.confirmed === true &&
            ConfirmedMark(h, { class: "tick-alone inset-0 grid place-items-center" }),
        ),
    );
}
