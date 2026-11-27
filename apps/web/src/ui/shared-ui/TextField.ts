import type { View } from "@effect/ui";
import { Input as UiKitInput } from "@effect/ui-kit";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { Field, fieldControlClass } from "#ui/shared-ui/Field.ts";

type TextFieldControl<M> = {
  readonly key?: string | undefined;
  readonly id?: string | undefined;
  readonly name?: string | undefined;
  readonly type?: string | undefined;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly autocomplete?: string | undefined;
  readonly inputmode?: string | undefined;
  readonly maxlength?: number | undefined;
  readonly disabled?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly description?: string | undefined;
  readonly error?: string | undefined;
  readonly weight?: "normal" | "strong" | undefined;
  readonly onUpdate?: ((event: { readonly value: string }) => NoInfer<M> | undefined) | undefined;
};

export type TextFieldProps<M> = TextFieldControl<M> &
  (
    | { readonly ariaLabel?: undefined; readonly label: string }
    | { readonly ariaLabel: string; readonly label?: undefined }
  );

export function TextField<M>(h: Html.H<M>, options: TextFieldProps<M>): View.Content<M> {
  const key = options.key ?? options.name ?? options.label ?? options.ariaLabel;
  return Field(h, {
    key,
    id: options.id,
    label: options.label,
    description: options.description,
    error: options.error,
    disabled: options.disabled,
    filled: options.value !== "",
    children: (parts) =>
      UiKitInput(h, {
        element: parts.control(h.input),
        props: {
          value: options.value,
          disabled: options.disabled,
        },
        onUpdate: options.onUpdate,
      })
        .attrs({
          "aria-label": options.ariaLabel,
          autocomplete: options.autocomplete,
          inputmode: options.inputmode,
          maxlength: options.maxlength === undefined ? undefined : String(options.maxlength),
          name: options.name,
          placeholder: options.placeholder,
          readonly: options.readOnly === true ? "" : undefined,
          required: options.required === true ? "" : undefined,
          type: options.type,
        })
        .class(
          cx(
            "min-h-field",
            options.weight === "strong" ? "font-bold" : "",
            fieldControlClass({
              invalid: options.error !== undefined,
            }),
          ),
        ),
  });
}
