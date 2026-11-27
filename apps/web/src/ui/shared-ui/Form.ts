import { Command, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { cx } from "#ui/shared-ui/cx.ts";
import { type Space, gapClass } from "#ui/shared-ui/space.ts";

const FormReadyMessage = UiSchema.TaggedEnum({
  Mounted: {},
});

const MarkFormReady = Command.make("MarkFormReady", {}, () =>
  Effect.succeed(FormReadyMessage.Mounted()),
);

export const FormReadyScope = Html.component({
  name: "FormReadyScope",
  model: Schema.Struct({ ready: Schema.Boolean }),
  message: FormReadyMessage,
  restore: false,
}).make({
  init: ($) => $.set({ ready: false }).run(MarkFormReady.make({})),
  update: {
    Mounted: () => ({ ready: true }),
  },
  parts: (p, model) => ({
    form: p.part("form", (b) => b.attr("method", "dialog")),
    fieldset: p.part("fieldset", (b) => b.disabled(!model.ready)),
  }),
});

export function Form<M, const C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly gap: Space;
    readonly novalidate?: boolean | undefined;
    readonly onSubmit: NoInfer<M>;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return FormReadyScope(h, {
    ...(options.key === undefined ? {} : { key: options.key }),
    view: (parts) =>
      parts
        .form(h.form)
        .attr("novalidate", options.novalidate === true ? "" : undefined)
        .on("submit", options.onSubmit)
        .children(
          parts
            .fieldset(h.fieldset)
            .class(cx("m-0 grid min-w-0 border-0 p-0", gapClass[options.gap]))
            .children(options.children),
        ),
  });
}
