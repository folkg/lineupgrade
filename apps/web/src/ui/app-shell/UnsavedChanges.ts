import { Router, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { ConfirmDialog } from "#ui/shared-ui/ConfirmDialog.ts";

export const UnsavedChangesMessage = UiSchema.TaggedEnum({
  ChangedDirty: { hasUnsavedChanges: Schema.Boolean },
});

export const UnsavedChangesProvider = Html.component({
  name: "UnsavedChangesProvider",
  model: Schema.Struct({ hasUnsavedChanges: Schema.Boolean }),
  message: UnsavedChangesMessage,
  shares: {
    value: ({ model }) => ({ hasUnsavedChanges: model.hasUnsavedChanges }),
    schema: Schema.Struct({ hasUnsavedChanges: Schema.Boolean }),
    collects: {
      schema: Schema.Boolean,
      onChange: (collected) =>
        UnsavedChangesMessage.ChangedDirty({
          hasUnsavedChanges: collected.includes(true),
        }),
    },
  },
  restore: false,
}).make({
  init: () => ({ hasUnsavedChanges: false }),
  update: (_$, message) =>
    UnsavedChangesMessage.match(message, {
      ChangedDirty: ({ hasUnsavedChanges }) => ({ hasUnsavedChanges }),
    }),
  subscriptions: ({ model }) =>
    model.hasUnsavedChanges ? [Router.blocked("unsaved-changes")] : [],
});

export function UnsavedNavigationDialog<M>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly open: boolean;
    readonly onStay: NoInfer<M>;
    readonly onLeave: NoInfer<M>;
  },
): View.Content<M> {
  return ConfirmDialog(h, {
    ...(options.key === undefined ? {} : { key: options.key }),
    open: options.open,
    onRequestedClose: options.onStay,
    onConfirm: options.onLeave,
    title: "Discard unfinished work?",
    description: "Your unsubmitted input will be lost. A request already sent may still complete.",
    cancelLabel: "Keep editing",
    confirmLabel: "Discard and leave",
  });
}
