import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

const frameClass = "border-2 border-rule-strong bg-paper";
const settledFrameClass = "border-2 border-rule bg-canvas text-ink-soft";
const headerClass =
  "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 border-b-2 border-rule-strong bg-action-soft px-4 py-3";
const settledHeaderClass =
  "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 border-b-2 border-rule bg-canvas px-4 py-3";
const bodyClass = "grid gap-3 px-4 py-3";
const footerClass =
  "flex flex-wrap items-center gap-x-4 gap-y-2 border-t-2 border-rule-strong px-4 py-3 max-[559px]:flex-col max-[559px]:items-stretch [&>form]:w-full";
const settledFooterClass =
  "flex flex-wrap items-center gap-x-4 gap-y-2 border-t-2 border-rule px-4 py-3 max-[559px]:flex-col max-[559px]:items-stretch [&>form]:w-full";

export function Card<
  M,
  CH extends View.Input<M, unknown>,
  CM extends View.Input<M, unknown> = undefined,
  CBadge extends View.Input<M, unknown> = undefined,
  CF extends View.Input<M, unknown> = undefined,
  CBody extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly as?: "section" | "li" | undefined;
    readonly labelledBy?: string | undefined;
    readonly settled?: boolean | undefined;
    readonly header: CH;
    readonly meta?: CM | undefined;
    readonly badge?: CBadge | undefined;
    readonly footer?: CF | undefined;
    readonly children: CBody;
  },
): View.Content<
  M,
  | View.Requirements<CH>
  | View.Requirements<CM>
  | View.Requirements<CBadge>
  | View.Requirements<CF>
  | View.Requirements<CBody>
> {
  const baseTag = options.as === "li" ? h.li : h.section;
  const tag = options.key === undefined ? baseTag : baseTag.key(options.key);
  const settled = options.settled === true;
  return tag
    .attrs({
      "aria-labelledby": options.labelledBy,
      "data-card": "",
      "data-settled": settled ? "true" : undefined,
    })
    .class(settled ? settledFrameClass : frameClass)
    .children(
      h.header
        .attr("data-card-header", "")
        .class(settled ? settledHeaderClass : headerClass)
        .children(
          h.div
            .class("grid min-w-0 gap-1")
            .children(
              options.header,
              options.meta !== undefined &&
                h.div.attr("data-card-meta", "").class("grid gap-1").children(options.meta),
            ),
          options.badge !== undefined &&
            h.span.attr("data-card-badge", "").class("justify-self-end").children(options.badge),
        ),
      h.div.attr("data-card-body", "").class(bodyClass).children(options.children),
      options.footer !== undefined &&
        h.footer
          .attr("data-card-footer", "")
          .class(settled ? settledFooterClass : footerClass)
          .children(options.footer),
    );
}

export function CardNote<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: { readonly children: C },
): View.Content<M, View.Requirements<C>> {
  return h.div.class("border-t border-rule pt-3").children(options.children);
}
