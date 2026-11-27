import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function ActionBar<
  M,
  CP extends View.Input<M, unknown> = undefined,
  CS extends View.Input<M, unknown> = undefined,
  CT extends View.Input<M, unknown> = undefined,
  CD extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly primary?: CP | undefined;
    readonly secondary?: CS | undefined;
    readonly tertiary?: CT | undefined;
    readonly destructive?: CD | undefined;
    readonly disabled?: boolean | undefined;
  },
): View.Content<
  M,
  View.Requirements<CP> | View.Requirements<CS> | View.Requirements<CT> | View.Requirements<CD>
> {
  return h.fieldset
    .disabled(options.disabled === true)
    .class(
      "m-0 grid w-full grid-flow-col auto-cols-fr items-stretch gap-2 border-0 p-0 max-[559px]:[&_button]:w-full max-[559px]:[&_button]:min-w-0 max-[559px]:[&_button]:px-2 min-[560px]:flex min-[560px]:flex-wrap min-[560px]:items-center min-[560px]:justify-end min-[560px]:gap-3",
    )
    .children(
      options.destructive !== undefined &&
        h.div.class("max-[559px]:grid min-[560px]:me-auto").children(options.destructive),
      options.tertiary !== undefined && h.div.class("max-[559px]:grid").children(options.tertiary),
      options.secondary !== undefined &&
        h.div.class("max-[559px]:grid").children(options.secondary),
      options.primary !== undefined && h.div.class("max-[559px]:grid").children(options.primary),
    );
}
