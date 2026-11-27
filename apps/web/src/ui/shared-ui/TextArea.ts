import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { Field, fieldControlClass } from "#ui/shared-ui/Field.ts";

type TextAreaControl<M> = {
  readonly key?: string | undefined;
  readonly id?: string | undefined;
  readonly name?: string | undefined;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly maxlength?: number | undefined;
  readonly rows?: number | undefined;
  readonly disabled?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly description?: string | undefined;
  readonly error?: string | undefined;
  readonly onUpdate?: ((event: { readonly value: string }) => NoInfer<M> | undefined) | undefined;
};

export type TextAreaProps<M> = TextAreaControl<M> &
  (
    | { readonly ariaLabel?: undefined; readonly label: string }
    | { readonly ariaLabel: string; readonly label?: undefined }
  );

export function TextArea<M>(h: Html.H<M>, options: TextAreaProps<M>): View.Content<M> {
  const key = options.key ?? options.name ?? options.label ?? options.ariaLabel;
  return Field(h, {
    key,
    id: options.id,
    label: options.label,
    description: options.description,
    error: options.error,
    disabled: options.disabled,
    filled: options.value !== "",
    children: (parts) => {
      const textarea = parts
        .control(h.textarea)
        .value(options.value)
        .disabled(options.disabled === true)
        .attrs({
          "aria-label": options.ariaLabel,
          maxlength: options.maxlength === undefined ? undefined : String(options.maxlength),
          name: options.name,
          placeholder: options.placeholder,
          readonly: options.readOnly === true ? "" : undefined,
          required: options.required === true ? "" : undefined,
          rows: options.rows === undefined ? undefined : String(options.rows),
        })
        .class(
          cx(
            "min-h-[9rem] resize-y py-2.5",
            fieldControlClass({
              invalid: options.error !== undefined,
            }),
          ),
        );
      return options.onUpdate === undefined ||
        options.disabled === true ||
        options.readOnly === true
        ? textarea
        : textarea.on("input", ({ value }) => options.onUpdate?.({ value }));
    },
  });
}
