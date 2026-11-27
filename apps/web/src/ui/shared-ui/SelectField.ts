import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { Field, fieldControlClass } from "#ui/shared-ui/Field.ts";

export type SelectOption = {
  readonly value: string;
  readonly label: string;
};

type SelectFieldControl<M> = {
  readonly key?: string | undefined;
  readonly id?: string | undefined;
  readonly name?: string | undefined;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly options: ReadonlyArray<SelectOption>;
  readonly disabled?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly description?: string | undefined;
  readonly error?: string | undefined;
  readonly onUpdate?: ((event: { readonly value: string }) => NoInfer<M> | undefined) | undefined;
};

export type SelectFieldProps<M> = SelectFieldControl<M> &
  (
    | { readonly ariaLabel?: undefined; readonly label: string }
    | { readonly ariaLabel: string; readonly label?: undefined }
  );

export function SelectField<M>(h: Html.H<M>, options: SelectFieldProps<M>): View.Content<M> {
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
      const select = parts
        .control(h.select)
        .value(options.value)
        .disabled(options.disabled === true)
        .attrs({
          "aria-label": options.ariaLabel,
          name: options.name,
          required: options.required === true ? "" : undefined,
        })
        .class(
          cx(
            "min-h-field pr-8",
            fieldControlClass({
              invalid: options.error !== undefined,
            }),
          ),
        )
        .children(
          options.placeholder !== undefined &&
            h.option.attr("value", "").children(options.placeholder),
          options.options.map((option) =>
            h.option.key(option.value).attr("value", option.value).children(option.label),
          ),
        );
      return options.onUpdate === undefined || options.disabled === true
        ? select
        : select.on("change", ({ value }) => options.onUpdate?.({ value }));
    },
  });
}
