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
    .class(
      "mx-auto flex min-h-svh w-full max-w-[42.5rem] flex-col ps-(--gutter-start) pe-(--gutter-end) text-ink",
    )
    .children(
      h.header
        .class(
          "sticky top-0 z-20 flex flex-wrap items-end gap-x-6 border-b-section bg-canvas pb-1 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-gradient-to-b after:from-canvas after:to-transparent",
        )
        .children(
          h.div.class("flex h-header items-center").children(options.brand),
          h.div
            .class("ms-auto min-w-0 max-sm:ms-0 max-sm:w-full empty:hidden")
            .children(options.navigation),
        ),
      h.main.class("flex min-h-0 flex-1 flex-col").children(options.children),
      options.footer !== undefined &&
        h.footer.class("border-t border-rule py-3").children(options.footer),
    );
}
