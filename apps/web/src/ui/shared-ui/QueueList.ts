import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export function QueueList<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: { readonly children: C },
): View.Content<M, View.Requirements<C>> {
  return h.ol.children(options.children);
}

export function QueueListItem<
  M,
  CActions extends View.Input<M, unknown> = undefined,
  CDetails extends View.Input<M, unknown> = undefined,
  CBody extends View.Input<M, unknown> = undefined,
>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly number: number;
    readonly actions?: CActions | undefined;
    readonly details?: CDetails | undefined;
    readonly children: CBody;
  },
): View.Content<
  M,
  View.Requirements<CActions> | View.Requirements<CDetails> | View.Requirements<CBody>
> {
  const li = options.key === undefined ? h.li : h.li.key(options.key);
  return li
    .class("border-b border-rule last:border-b-0")
    .children(
      h.div
        .class("grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 py-3")
        .children(
          h.span
            .attr("aria-hidden", "true")
            .class("text-meta tabular-nums text-action")
            .children(String(options.number)),
          h.div
            .class("grid min-w-0 gap-2")
            .children(
              h.div
                .class(
                  "grid gap-2 min-[560px]:grid-cols-[minmax(0,1fr)_auto] min-[560px]:items-start",
                )
                .children(
                  h.div.class("grid gap-0.5").children(options.children),
                  options.actions !== undefined &&
                    h.div
                      .class(
                        "flex flex-wrap items-baseline justify-end gap-2 max-[559px]:justify-start",
                      )
                      .children(options.actions),
                ),
              options.details,
            ),
        ),
    );
}

export function QueueListNote<M, C extends View.Input<M, unknown>>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined;
    readonly children: C;
  },
): View.Content<M, View.Requirements<C>> {
  const li = options.key === undefined ? h.li : h.li.key(options.key);
  return li.class("border-b border-rule py-3 ps-8").children(options.children);
}
