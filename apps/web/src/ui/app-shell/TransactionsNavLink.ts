import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { TransactionCountsQuery } from "#ui/queries/TransactionQueries.ts";
import { AppRoute } from "#ui/routes.ts";
import { NavLink } from "#ui/shared-ui/NavLink.ts";
import { Text } from "#ui/shared-ui/Text.ts";

export const TransactionsNavLink = Html.component({
  name: "TransactionsNavLink",
  props: Schema.Struct({
    active: Schema.Boolean,
  }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    counts: {
      query: TransactionCountsQuery,
      args: () => ({}),
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const openCount = h.queries.counts._tag === "Success" ? h.queries.counts.value.open : 0;
    return NavLink(h, {
      href: AppRoute.print(AppRoute.Transactions()),
      active: h.props.active,
      children: [
        "Transactions",
        openCount > 0 &&
          Text(h, {
            as: "span",
            type: "meta",
            tone: "muted",
            numeric: true,
            children: `\u00a0${String(openCount)}`,
          }),
        openCount > 0 &&
          Text(h, {
            as: "span",
            type: "meta",
            srOnly: true,
            children: openCount === 1 ? " open transaction" : " open transactions",
          }),
      ],
    });
  },
});
