import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function BrandMark<M>(h: Html.H<M>): View.Content<M> {
  return h.svg
    .attrs({
      "aria-hidden": "true",
      viewBox: "0 0 64 64",
    })
    .class("size-5 shrink-0 text-on-accent")
    .children(
      h.rect.attrs({
        fill: "var(--theme-accent)",
        height: "64",
        width: "64",
      }),
      h.path.attrs({
        d: "M14 12v32M14 44h12M34 22v16a6 6 0 0 0 6 6h8V22",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "6",
      }),
    );
}
