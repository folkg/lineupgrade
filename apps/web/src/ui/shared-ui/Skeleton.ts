import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { cx } from "#ui/shared-ui/cx.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { RuleList, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Table, type TableColumn } from "#ui/shared-ui/Table.ts";
import { type TextType, typeClass } from "#ui/shared-ui/type.ts";

export type SkeletonTextType = Extract<
  TextType,
  "card-title" | "section-title" | "body" | "body-strong" | "meta" | "label"
>;

export function TextSkeleton<M>(
  h: Html.H<M>,
  options: {
    readonly type: SkeletonTextType;
    readonly width?: string | undefined;
    readonly reserve?: "two-lines" | undefined;
  },
): View.Content<M> {
  return h.span
    .attr("aria-hidden", "true")
    .class(
      cx(
        "relative block max-w-full",
        typeClass[options.type],
        options.width ?? "w-24",
        options.reserve === "two-lines" && "min-h-[2lh]",
      ),
    )
    .children(
      h.span.class("invisible whitespace-nowrap").children("Aa"),
      h.span.class(
        cx(
          "absolute inset-x-0 h-[0.62em] animate-pulse bg-rule motion-reduce:animate-none",
          options.reserve === "two-lines" ? "top-[0.19em]" : "top-1/2 -translate-y-1/2",
        ),
      ),
    );
}

export function TableSkeleton<M>(
  h: Html.H<M>,
  options: {
    readonly label: string;
    readonly columns: ReadonlyArray<TableColumn>;
    readonly rows: number;
    readonly footerLabel?: string | undefined;
  },
): View.Content<M> {
  return Table(h, {
    label: options.label,
    columns: options.columns,
    rows: Array.from({ length: options.rows }, () =>
      options.columns.map((column, columnIndex) =>
        TextSkeleton(h, {
          type: "body",
          width: columnIndex === 0 ? "w-28" : column.align === "end" ? "w-full" : "w-20",
        }),
      ),
    ),
    ...(options.footerLabel === undefined
      ? {}
      : {
          footer: Inline(h, {
            gap: "sm",
            justify: "between",
            fullWidth: true,
            children: [
              TextSkeleton(h, { type: "body-strong", width: "w-24" }),
              TextSkeleton(h, { type: "body-strong", width: "w-12" }),
            ],
          }),
        }),
  });
}

export function ListSkeleton<M>(
  h: Html.H<M>,
  options: {
    readonly count: number;
    readonly label: string;
    readonly fade?: boolean | undefined;
  },
): View.Content<M> {
  const rows = Math.min(options.count, 3);
  return h.div
    .attrs({
      "aria-label": options.label,
      role: "status",
    })
    .class(options.fade === true && "relative")
    .children(
      RuleList(h, {
        busy: true,
        children: Array.from({ length: rows }, (_unused, index) =>
          RuleListItem(h, {
            key: String(index),
            layout: "stack",
            dense: true,
            children: Stack(h, {
              gap: "2xs",
              children: [
                Inline(h, {
                  gap: "sm",
                  align: "start",
                  nowrap: true,
                  fullWidth: true,
                  children: [
                    h.span.class(
                      "size-5 shrink-0 animate-pulse bg-rule motion-reduce:animate-none",
                    ),
                    TextSkeleton(h, { type: "body-strong", width: "w-3/4" }),
                  ],
                }),
                TextSkeleton(h, { type: "meta", width: "w-1/2" }),
                TextSkeleton(h, { type: "meta", width: "w-2/3" }),
                TextSkeleton(h, { type: "meta", width: "w-1/2" }),
              ],
            }),
          }),
        ),
      }),
      options.fade === true &&
        rows > 0 &&
        h.div
          .attr("aria-hidden", "true")
          .class("fade-to-canvas pointer-events-none absolute inset-x-0 bottom-0 h-16"),
    );
}

export function BadgeSkeleton<M>(h: Html.H<M>): View.Content<M> {
  return h.span
    .attr("aria-hidden", "true")
    .class("block h-6 w-20 animate-pulse bg-rule motion-reduce:animate-none");
}

export function SwitchSkeleton<M>(
  h: Html.H<M>,
  options: { readonly compact?: boolean | undefined } = {},
): View.Content<M> {
  return h.span
    .attr("aria-hidden", "true")
    .class("inline-flex min-h-tap-target items-center gap-2.5")
    .children(
      options.compact !== true && TextSkeleton(h, { type: "meta", width: "w-24" }),
      h.span.class("h-6 w-11 shrink-0 animate-pulse bg-rule motion-reduce:animate-none"),
    );
}

export function IconButtonSkeleton<M>(h: Html.H<M>): View.Content<M> {
  return h.span
    .attr("aria-hidden", "true")
    .class("inline-flex -me-2 size-tap-target shrink-0 items-center justify-center")
    .children(h.span.class("size-7 animate-pulse bg-rule motion-reduce:animate-none"));
}
