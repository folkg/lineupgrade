import { Component } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { productName } from "@lineupkeep/brand/product";
import { Layer, Schema } from "effect";

import { AppApi } from "#ui/api/AppApi.ts";
import { ThemeProvider } from "#ui/app-shell/ThemeProvider.ts";
import { TransactionsNavLink } from "#ui/app-shell/TransactionsNavLink.ts";
import { UnsavedChangesProvider } from "#ui/app-shell/UnsavedChanges.ts";
import { BrandLink } from "#ui/brand-ui/BrandLink.ts";
import { SessionQuery } from "#ui/queries/SessionQueries.ts";
import { TransactionCountsQuery } from "#ui/queries/TransactionQueries.ts";
import { AppRoute, routeMatchesNav } from "#ui/routes.ts";
import { Nav } from "#ui/shared-ui/Nav.ts";
import { NavLink } from "#ui/shared-ui/NavLink.ts";
import { PageShell } from "#ui/shared-ui/PageShell.ts";
import { TextLink } from "#ui/shared-ui/TextLink.ts";

export const AppShellQueryLayers = Layer.mergeAll(SessionQuery.layer, TransactionCountsQuery.layer);

export const AppShellNoDeps = Html.component({
  name: "AppShell",
  props: Schema.Struct({
    route: AppRoute,
    hideFooter: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    session: {
      query: SessionQuery,
      args: () => ({}),
    },
  },
  slots: ["body"],
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const signedIn =
      h.queries.session._tag === "Success" && h.queries.session.value.status === "authenticated";

    return ThemeProvider(h, {
      key: "theme",
      view: () =>
        UnsavedChangesProvider(h, {
          key: "unsaved",
          view: () =>
            PageShell(h, {
              brand: BrandLink(h, {
                ariaLabel: `${productName} home`,
                href: AppRoute.print(AppRoute.Landing()),
                children: productName,
              }),
              navigation:
                signedIn &&
                Nav(h, {
                  label: "Primary navigation",
                  children: [
                    NavLink(h, {
                      href: AppRoute.print(AppRoute.Teams()),
                      active: routeMatchesNav(h.props.route, "teams"),
                      children: "Teams",
                    }),
                    TransactionsNavLink(h, {
                      key: "transactions-nav",
                      props: {
                        active: routeMatchesNav(h.props.route, "transactions"),
                      },
                    }),
                    NavLink(h, {
                      href: AppRoute.print(AppRoute.Account()),
                      active: routeMatchesNav(h.props.route, "account"),
                      children: "Account",
                    }),
                  ],
                }),
              footer:
                h.props.hideFooter !== true && signedIn
                  ? TextLink(h, {
                      href: AppRoute.print(AppRoute.Feedback()),
                      type: "meta",
                      tone: "quiet",
                      children: "Feedback",
                    })
                  : undefined,
              children: h.slots.body,
            }),
        }),
    });
  },
});

export const AppShell = AppShellNoDeps.pipe(Component.provide(AppShellQueryLayers));

export const AppShellLive = AppShell.pipe(Component.provide(AppApi.layerHttp));
