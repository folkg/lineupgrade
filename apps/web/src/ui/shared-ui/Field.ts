import type { View } from "@effect/ui";
import { Field as UiKitField } from "@effect/ui-kit";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";

export type FieldParts<Msg> = Parameters<
  Parameters<typeof UiKitField<Msg, View.Content<Msg>>>[1]["view"]
>[0];

export function fieldControlClass(
  options: { readonly invalid?: boolean | undefined } = {},
): string {
  const border = options.invalid === true ? "border-danger" : "border-rule-strong";
  const interaction =
    options.invalid === true
      ? "hover:border-danger focus:border-danger"
      : "hover:border-action focus:border-action";

  return cx(
    "w-full select-text border-2 bg-paper px-3 text-body text-ink transition-[border-color,box-shadow] duration-quick ease-out-cubic placeholder:text-ink-soft focus:outline-none focus-visible:shadow-focus",
    border,
    interaction,
  );
}

export function Field<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly id?: string | undefined;
    readonly label?: string | undefined;
    readonly description?: string | undefined;
    readonly error?: string | undefined;
    readonly disabled?: boolean | undefined;
    readonly filled?: boolean | undefined;
    readonly children: (parts: FieldParts<M>) => C;
  },
): View.Content<M, View.Requirements<C>> {
  return UiKitField(h, {
    ...(options.key === undefined ? {} : { key: options.key }),
    props: {
      ...(options.id === undefined ? {} : { id: options.id }),
      disabled: options.disabled,
      invalid: options.error !== undefined ? true : undefined,
      described: options.description !== undefined,
      filled: options.filled,
    },
    view: (parts) => {
      const control = options.children(parts);
      const descriptionNode =
        options.description !== undefined &&
        parts.description(h.span).class("text-meta text-ink-soft").children(options.description);
      const errorNode =
        options.error !== undefined &&
        parts.error(h.span)?.class("text-meta text-danger").children(options.error);
      const body =
        options.label !== undefined
          ? h.div
              .class("grid gap-2 text-ink")
              .children(
                parts.label(h.label).class("text-meta text-ink").children(options.label),
                control,
              )
          : control;
      return parts.root(h.div).class("contents").children(body, descriptionNode, errorNode);
    },
  });
}
