import type { View } from "@effect/ui";
import { type ButtonElement, Button as UiKitButton } from "@effect/ui-kit";
import type { Html } from "@effect/ui/html";

import { ConfirmedMark, WorkMark } from "#ui/shared-ui/ActionMarks.ts";
import type { ActionState } from "#ui/shared-ui/actionState.ts";
import { cx } from "#ui/shared-ui/cx.ts";
import { CheckIcon } from "#ui/shared-ui/icons.ts";

type ButtonVariant = "primary" | "secondary" | "quiet" | "google";
type ButtonVariantWithTone = Exclude<ButtonVariant, "google">;
type ButtonTone = "neutral" | "danger";
type ButtonStyleKey = `${ButtonVariantWithTone}:${ButtonTone}` | "google:neutral";

export type ButtonOptions =
  | {
      readonly tone?: ButtonTone | undefined;
      readonly variant?: ButtonVariantWithTone | undefined;
    }
  | {
      readonly tone?: "neutral" | undefined;
      readonly variant: "google";
    };

const buttonBase =
  "relative inline-flex items-center justify-center gap-2 overflow-hidden border-0 no-underline focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50";

const filledShape = "min-h-button max-sm:min-h-tap-target px-4 text-label uppercase";
const quietShape = "min-h-button max-sm:min-h-tap-target px-2 text-label uppercase";
const quietNeutral = "text-ink-soft hover:text-action";

export const iconButtonClass = cx(
  buttonBase,
  "group -me-2 size-tap-target shrink-0 border-transparent bg-transparent text-ink",
  "hover:text-action aria-disabled:opacity-40",
);

export const iconButtonFrameClass =
  "pointer-events-none absolute inset-2 border-2 border-rule-strong group-hover:border-action group-focus-visible:border-action";

const buttonStyles: Record<ButtonStyleKey, string> = {
  "google:neutral":
    "relative inline-flex min-h-button items-center justify-center gap-2.5 overflow-hidden border border-google-stroke bg-google-fill px-3 font-google text-google font-medium text-google-ink no-underline focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
  "primary:danger": cx(
    buttonBase,
    filledShape,
    "border-2 border-danger bg-danger text-on-action hover:bg-danger-hover",
  ),
  "primary:neutral": cx(
    buttonBase,
    filledShape,
    "border-2 border-rule-strong bg-action text-on-action hover:bg-action-hover",
  ),
  "quiet:danger": cx(
    buttonBase,
    quietShape,
    "text-danger hover:bg-danger-soft hover:text-danger-hover",
  ),
  "quiet:neutral": cx(buttonBase, quietShape, quietNeutral),
  "secondary:danger": cx(
    buttonBase,
    filledShape,
    "border-2 border-danger bg-transparent text-danger hover:border-danger-hover hover:text-danger-hover",
  ),
  "secondary:neutral": cx(
    buttonBase,
    filledShape,
    "border-2 border-rule-strong bg-transparent text-ink hover:border-action hover:text-action",
  ),
};

export function buttonClass(options: ButtonOptions = {}): string {
  if (options.variant === "google") {
    return buttonStyles["google:neutral"];
  }
  return buttonStyles[`${options.variant ?? "primary"}:${options.tone ?? "neutral"}`];
}

type ButtonOwnProps<M, C> = ButtonOptions & {
  readonly type?: "button" | "submit" | "reset" | undefined;
  readonly disabled?: boolean | undefined;
  readonly focusableWhenDisabled?: boolean | undefined;
  readonly state?: ActionState | undefined;
  readonly confirmed?: boolean | undefined;
  readonly completed?: boolean | undefined;
  readonly hidden?: boolean | undefined;
  readonly onPress?: NoInfer<M> | undefined;
  readonly class?: string | undefined;
  readonly children: C;
};

export type ButtonProps<
  M,
  R = never,
  C extends View.Input<M, unknown> = undefined,
> = ButtonOwnProps<M, C> & {
  readonly element?: ButtonElement<M, R> | undefined;
};

export function Button<M, R, const C extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: ButtonOwnProps<M, C> & { readonly element: ButtonElement<M, R> },
): ButtonElement<M, R | View.Requirements<C>>;
export function Button<M, const C extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: ButtonOwnProps<M, C> & { readonly element?: undefined },
): ButtonElement<M, View.Requirements<C>>;
export function Button<M, R = never, const C extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: ButtonProps<M, R, C>,
): ButtonElement<M, R | View.Requirements<C>> {
  const state: ActionState = options.state ?? "idle";
  const working = state === "working";
  const completed = options.completed === true;
  const hidden = options.hidden === true;
  const disabled = working || completed || hidden || options.disabled === true;
  return UiKitButton(h, {
    ...(options.element === undefined ? {} : { element: options.element }),
    props: {
      disabled,
      focusableWhenDisabled: options.focusableWhenDisabled,
      type: options.type,
    },
    onPress: options.onPress,
  })
    .attrs({
      "aria-busy": working ? "true" : undefined,
      "aria-hidden": hidden ? "true" : undefined,
      "data-confirmation": options.confirmed === true ? "tick" : undefined,
      "data-state": completed ? "completed" : state,
    })
    .class(cx(buttonClass(options), hidden && "invisible pointer-events-none", options.class))
    .children(
      completed
        ? h.span
            .class("invisible inline-flex items-center justify-center gap-2")
            .children(options.children)
        : options.confirmed === true
          ? h.span
              .attr("data-action-glyph", "")
              .class("inline-flex items-center justify-center gap-2")
              .children(options.children)
          : options.children,
      working &&
        WorkMark(h, {
          trackClass: options.variant === "quiet" ? "inset-0" : "inset-[2px]",
          barClass: "bottom-0 h-[2px] w-[34%] bg-current",
        }),
      completed &&
        h.span
          .attr("aria-hidden", "true")
          .class("pointer-events-none absolute inset-0 grid place-items-center")
          .children(CheckIcon(h, { size: "md" })),
      !completed &&
        state === "done" &&
        options.confirmed === true &&
        ConfirmedMark(h, { class: "tick-alone inset-0 grid place-items-center" }),
    );
}
