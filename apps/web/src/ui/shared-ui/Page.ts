import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { Heading } from "#ui/shared-ui/Heading.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { typeClass } from "#ui/shared-ui/type.ts";

export type TitleVariant = "page" | "name" | "display";

function renderPageTitle<M>(h: Html.H<M>, variant: TitleVariant, title: string): View.Content<M> {
  return Heading(h, {
    level: 1,
    type: variant === "name" ? "name-title" : variant === "display" ? "display" : "page-title",
    children: title,
  });
}

export function Page<
  M,
  CBack extends View.Input<M, unknown> = undefined,
  CKicker extends View.Input<M, unknown> = undefined,
  CAside extends View.Input<M, unknown> = undefined,
  CLede extends View.Input<M, unknown> = undefined,
  CBody extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly back?: CBack | undefined;
    readonly kicker?: CKicker | undefined;
    readonly title: string;
    readonly titleAside?: CAside | undefined;
    readonly titleVariant?: TitleVariant | undefined;
    readonly lede?: CLede | undefined;
    readonly children: CBody;
  },
): View.Content<
  M,
  | View.Requirements<CBack>
  | View.Requirements<CKicker>
  | View.Requirements<CAside>
  | View.Requirements<CLede>
  | View.Requirements<CBody>
> {
  const variant: TitleVariant = options.titleVariant ?? "page";
  return h.section
    .class("w-full pt-8 pb-[max(48px,env(safe-area-inset-bottom))] max-sm:pt-6")
    .children(
      options.back !== undefined && h.div.class("mb-4").children(options.back),
      h.header
        .class("mb-8 grid max-w-[42.5rem] gap-3")
        .children(
          options.titleAside !== undefined
            ? h.div
                .class("flex flex-nowrap items-baseline gap-2")
                .children(renderPageTitle(h, variant, options.title), options.titleAside)
            : renderPageTitle(h, variant, options.title),
          options.kicker !== undefined &&
            h.div.class(`${typeClass.meta} text-ink-soft`).children(options.kicker),
          options.lede !== undefined &&
            (typeof options.lede === "string"
              ? Text(h, { type: "body", tone: "muted", children: options.lede })
              : h.div.class(`${typeClass.body} text-ink-soft`).children(options.lede)),
        ),
      options.children,
    );
}

export function PageSections<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  return h.div.class("grid gap-10 max-sm:gap-8").children(options.children);
}
