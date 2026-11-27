import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function IntroPanel<
  M,
  CTitle extends View.Input<M, unknown>,
  CBody extends View.Input<M, unknown>,
>(
  h: Html.H<M>,
  options: {
    readonly title: CTitle;
    readonly cue: string;
    readonly children: CBody;
  },
): View.Content<M, View.Requirements<CTitle> | View.Requirements<CBody>> {
  return h.div
    .class("grid gap-4")
    .children(
      h.div.class("grid gap-4").children(options.title, options.children),
      h.p.class("text-meta text-ink-soft").children(options.cue),
    );
}
