import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function PageShell<
  M,
  CBrand extends View.Input<M, unknown>,
  CNav extends View.Input<M, unknown>,
  CFooter extends View.Input<M, unknown> = undefined,
  CBody extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly brand: CBrand;
    readonly navigation: CNav;
    readonly footer?: CFooter | undefined;
    readonly children: CBody;
  },
): View.Content<
  M,
  | View.Requirements<CBrand>
  | View.Requirements<CNav>
  | View.Requirements<CFooter>
  | View.Requirements<CBody>
> {
  return h.div
    .class("flex min-h-svh w-full flex-col text-ink")
    .children(
      h.header
        .class("sticky top-0 z-20 w-full border-b-section bg-canvas")
        .children(
          h.div
            .class(
              "mx-auto flex w-full max-w-[42.5rem] flex-wrap items-end gap-x-6 ps-(--gutter-start) pe-(--gutter-end) pb-1",
            )
            .children(
              h.div.class("flex h-header items-center").children(options.brand),
              h.div
                .class("ms-auto min-w-0 max-sm:ms-0 max-sm:w-full empty:hidden")
                .children(options.navigation),
            ),
        ),
      h.main
        .class(
          "mx-auto flex min-h-0 w-full max-w-[42.5rem] flex-1 flex-col ps-(--gutter-start) pe-(--gutter-end)",
        )
        .children(options.children),
      options.footer !== undefined &&
        h.footer
          .class("mx-auto w-full max-w-[42.5rem] ps-(--gutter-start) pe-(--gutter-end)")
          .children(h.div.class("border-t border-rule py-3").children(options.footer)),
    );
}
