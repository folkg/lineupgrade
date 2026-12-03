import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { ActionState } from "#ui/shared-ui/actionState.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { FormMessage } from "#ui/shared-ui/FormMessage.ts";

export type RecoveryAction<M> = {
  readonly label: string;
  readonly state?: ActionState | undefined;
  readonly onPress: NoInfer<M>;
};

export type ActionFeedbackState<M> =
  | { readonly type: "pending"; readonly message: string }
  | {
      readonly type: "success" | "attention";
      readonly message: string;
      readonly recovery?: RecoveryAction<M> | undefined;
    };

export function ActionFeedback<M>(
  h: Html.H<M>,
  options: {
    readonly recoveryDisabled?: boolean | undefined;
    readonly feedback?: ActionFeedbackState<M> | undefined;
  },
): View.Content<M> {
  const feedback = options.feedback;
  const recovery =
    feedback === undefined || feedback.type === "pending" ? undefined : feedback.recovery;
  return h.div
    .class(feedback === undefined ? "sr-only" : "flex flex-wrap items-center gap-x-3 gap-y-1")
    .children(
      FormMessage(h, {
        tone: feedback?.type === "attention" ? "danger" : "neutral",
        children: feedback?.message,
      }),
      recovery !== undefined &&
        Button(h, {
          disabled: options.recoveryDisabled,
          state: recovery.state,
          variant: "quiet",
          onPress: recovery.onPress,
          children: recovery.label,
        }),
    );
}
