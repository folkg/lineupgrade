import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { Text } from "#ui/shared-ui/Text.ts";

export type TableColumn = {
  readonly label: string;
  readonly align?: "end" | undefined;
  readonly width?: string | undefined;
};

function cellClass(align: "end" | undefined): string {
  return align === "end" ? "px-2 py-2 text-right sm:px-3" : "px-2 py-2 sm:px-3";
}

export function Table<
  M,
  CCell extends View.Input<M, unknown>,
  CFooter extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly label: string;
    readonly columns: ReadonlyArray<TableColumn>;
    readonly rows: ReadonlyArray<ReadonlyArray<CCell>>;
    readonly footer?: CFooter | undefined;
  },
): View.Content<M, View.Requirements<CCell> | View.Requirements<CFooter>> {
  return h.div.class("w-full overflow-x-auto").children(
    h.table
      .attr("aria-label", options.label)
      .class("w-full min-w-[18rem] table-fixed border-collapse border border-rule text-left")
      .children(
        h.colgroup.children(
          options.columns.map((column, index) => h.col.key(String(index)).class(column.width)),
        ),
        h.thead.children(
          h.tr.class("border-b border-rule").children(
            options.columns.map((column, index) =>
              h.th
                .key(`${String(index)}:${column.label}`)
                .attr("scope", "col")
                .class(
                  column.align === "end" ? "px-2 py-2 text-right sm:px-3" : "px-2 py-2 sm:px-3",
                )
                .children(Text(h, { type: "label", tone: "muted", children: column.label })),
            ),
          ),
        ),
        h.tbody.children(
          options.rows.map((row, rowIndex) =>
            h.tr
              .key(String(rowIndex))
              .class("border-b border-rule last:border-b-0")
              .children(
                row.map((cell, cellIndex) =>
                  h.td
                    .key(String(cellIndex))
                    .class(cellClass(options.columns[cellIndex]?.align))
                    .children(cell),
                ),
              ),
          ),
        ),
        options.footer !== undefined &&
          h.tfoot.children(
            h.tr
              .class("border-t border-rule-strong")
              .children(
                h.td
                  .attr("colspan", String(options.columns.length))
                  .class("px-2 py-2 sm:px-3")
                  .children(options.footer),
              ),
          ),
      ),
  );
}
