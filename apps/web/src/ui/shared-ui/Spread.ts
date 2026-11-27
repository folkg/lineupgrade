import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function Spread<M, CS extends View.Input<M, unknown>, CE extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly variant: "showcase" | "form";
    readonly start: CS;
    readonly end: CE;
  },
): View.Content<M, View.Requirements<CS> | View.Requirements<CE>> {
  return options.variant === "form"
    ? h.section
        .class(
          "grid w-full max-w-[42.5rem] items-start gap-10 py-[clamp(32px,7vh,72px)] md:grid-cols-2 md:gap-x-12",
        )
        .children(
          h.div.class("min-w-0").children(options.start),
          h.div.class("min-w-0").children(options.end),
        )
    : h.section
        .class("grid w-full max-w-[42.5rem] gap-14 py-[clamp(40px,8vh,88px)]")
        .children(h.div.class("min-w-0").children(options.start), options.end);
}
