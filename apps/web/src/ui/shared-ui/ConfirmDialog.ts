import { UiSchema, type View } from "@effect/ui";
import { AlertDialog, type ButtonElement } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { ActionBar } from "#ui/shared-ui/ActionBar.ts";
import type { ActionState } from "#ui/shared-ui/actionState.ts";
import { Button, type ButtonOptions, buttonClass } from "#ui/shared-ui/Button.ts";
import { typeClass } from "#ui/shared-ui/type.ts";

const dialogContentClass =
  "animate-dialog-in fixed left-1/2 top-1/2 z-50 max-h-[calc(100svh-2rem)] w-[min(calc(100vw-2rem),26rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto border border-rule-strong bg-paper p-6 focus:outline-none";

export function ConfirmDialog<M>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly open: boolean;
    readonly title: string;
    readonly description: string;
    readonly confirmLabel: string;
    readonly cancelLabel?: string | undefined;
    readonly trigger?: ((element: ButtonElement<M>) => View.Content<M>) | undefined;
    readonly onRequestedOpen?: (() => NoInfer<M> | undefined) | undefined;
    readonly onRequestedClose: NoInfer<M>;
    readonly onConfirm: NoInfer<M>;
  },
): View.Content<M> {
  const cancelLabel = options.cancelLabel ?? "Cancel";
  return AlertDialog(h, {
    ...(options.key === undefined ? {} : { key: options.key }),
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => options.onRequestedOpen?.(),
      RequestedClose: () => options.onRequestedClose,
      Settled: () => undefined,
    },
    view: (alertDialog) =>
      h.span.class("contents").children(
        options.trigger !== undefined && options.trigger(alertDialog.trigger(h.button)),
        alertDialog.portal(h.dialog)?.children(
          alertDialog.backdrop(h.div.class("animate-overlay-in fixed inset-0 z-40 bg-scrim")),
          alertDialog.popup(h.div.class(dialogContentClass)).children(
            alertDialog
              .title(h.h2.class(`${typeClass["card-title"]} text-ink`))
              .children(options.title),
            alertDialog
              .description(h.p.class("mt-2 text-body text-ink-soft"))
              .children(options.description),
            h.div.class("mt-6").children(
              ActionBar(h, {
                secondary: alertDialog
                  .initialFocus(alertDialog.close(h.button))
                  .attr("aria-label", cancelLabel)
                  .class(buttonClass({ variant: "secondary" }))
                  .children(cancelLabel),
                primary: Button(h, {
                  tone: "danger",
                  variant: "primary",
                  onPress: options.onConfirm,
                  children: options.confirmLabel,
                }),
              }),
            ),
          ),
        ),
      ),
  });
}

const ConfirmPromptMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  PressedConfirm: {},
});

export const ConfirmPromptEvents = UiSchema.TaggedEnum({
  Confirmed: {},
  Cancelled: {},
});

const TriggerVariantSchema = Schema.Literals(["primary", "secondary", "quiet"]);
const TriggerToneSchema = Schema.Literals(["neutral", "danger"]);
const ActionStateSchema = Schema.Literals(["idle", "working", "done"]);

export const ConfirmPrompt = Html.component({
  name: "ConfirmPrompt",
  props: Schema.Struct({
    title: Schema.String,
    description: Schema.String,
    confirmLabel: Schema.String,
    cancelLabel: Schema.optional(Schema.String),
    triggerLabel: Schema.String,
    triggerVariant: Schema.optional(TriggerVariantSchema),
    triggerTone: Schema.optional(TriggerToneSchema),
    triggerDisabled: Schema.optional(Schema.Boolean),
    triggerState: Schema.optional(ActionStateSchema),
    triggerConfirmed: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ConfirmPromptMessage,
  events: ConfirmPromptEvents,
  restore: false,
}).make({
  init: () => ({ open: false }),
  update: ($, message) =>
    ConfirmPromptMessage.match(message, {
      RequestedOpen: () => ({ open: true }),
      RequestedClose: () => $.evolve({ open: false }).emit(ConfirmPromptEvents.Cancelled()),
      PressedConfirm: () => $.evolve({ open: false }).emit(ConfirmPromptEvents.Confirmed()),
    }),
  view: (h, model) => {
    const props = h.props;
    const buttonOptions: ButtonOptions = {
      variant: props.triggerVariant,
      tone: props.triggerTone,
    };
    const state: ActionState | undefined = props.triggerState;
    return ConfirmDialog(h, {
      open: model.open,
      title: props.title,
      description: props.description,
      confirmLabel: props.confirmLabel,
      cancelLabel: props.cancelLabel,
      trigger: (element) =>
        Button(h, {
          element,
          ...buttonOptions,
          disabled: props.triggerDisabled,
          state,
          confirmed: props.triggerConfirmed,
          children: props.triggerLabel,
        }),
      onRequestedOpen: () => ConfirmPromptMessage.RequestedOpen(),
      onRequestedClose: ConfirmPromptMessage.RequestedClose(),
      onConfirm: ConfirmPromptMessage.PressedConfirm(),
    });
  },
});
