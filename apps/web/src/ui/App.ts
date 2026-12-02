import { Head, Router, UiSchema } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { productName } from "@lineupkeep/brand/product";
import { Schema } from "effect";

import { AppShell } from "#ui/app-shell/AppShell.ts";
import { AccountErasedPage } from "#ui/pages/AccountErasedPage.ts";
import { AccountPage } from "#ui/pages/AccountPage.ts";
import { AuthPage } from "#ui/pages/AuthPage.ts";
import { ConnectionsPage } from "#ui/pages/ConnectionsPage.ts";
import { ConsentPage } from "#ui/pages/ConsentPage.ts";
import { FeedbackPage } from "#ui/pages/FeedbackPage.ts";
import { LandingPage } from "#ui/pages/LandingPage.ts";
import { RunDetailPage } from "#ui/pages/RunDetailPage.ts";
import { TeamDetailPage } from "#ui/pages/TeamDetailPage.ts";
import { TeamsPage } from "#ui/pages/TeamsPage.ts";
import { TransactionsPage } from "#ui/pages/TransactionsPage.ts";
import { AppRoute } from "#ui/routes.ts";
import { Page } from "#ui/shared-ui/Page.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextLink } from "#ui/shared-ui/TextLink.ts";

const AppMessage = UiSchema.TaggedEnum({
  RouteChanged: { route: AppRoute },
});

function currentRawSearch(): string {
  return typeof globalThis.location === "undefined" ? "" : globalThis.location.search;
}

export const App = Html.component({
  name: "LineupgradeApp",
  props: Schema.Struct({
    route: AppRoute,
  }),
  model: Schema.Struct({
    route: AppRoute,
  }),
  message: AppMessage,
}).make({
  init: ({ props }) => ({ route: props.route }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.RouteChanged({ route })),
  ],
  head: () => [
    Head.title(`${productName}: your fantasy lineup, checked every hour`),
    HtmlHead.lang("en"),
  ],
  update: ($, message) =>
    AppMessage.match(message, {
      RouteChanged: ({ route }) => $.evolve({ route }),
    }),
  view: (h, model) => {
    switch (model.route._tag) {
      case "Landing":
        return LandingPage(h, { key: "page-landing" });
      case "Auth": {
        const search = model.route.search;
        return AuthPage(h, {
          key: "page-auth",
          props: {
            rawQuery: currentRawSearch(),
            ...(search.redirect === undefined ? {} : { redirect: search.redirect }),
            ...(search.error === undefined ? {} : { googleError: search.error }),
          },
        });
      }
      case "Consent": {
        const raw = currentRawSearch();
        return ConsentPage(h, {
          key: "page-consent",
          props: { query: raw.startsWith("?") ? raw.slice(1) : raw },
        });
      }
      case "Erased":
        return AccountErasedPage(h, { key: "page-erased" });
      case "Connections": {
        const provider = model.route.search.connect;
        if (provider === undefined) {
          return AccountPage(h, { key: "page-account" });
        }
        return ConnectionsPage(h, {
          key: `page-connections-${provider}`,
          props: {
            provider,
            ...(model.route.search.connection === undefined
              ? {}
              : { connectionId: model.route.search.connection }),
          },
        });
      }
      case "Account":
        return AccountPage(h, { key: "page-account" });
      case "Feedback": {
        const search = model.route.search;
        return FeedbackPage(h, {
          key: "page-feedback",
          props: {
            ...(search.surface === undefined ? {} : { surface: search.surface }),
            ...(search.team === undefined ? {} : { team: search.team }),
            ...(search.teamName === undefined ? {} : { teamName: search.teamName }),
          },
        });
      }
      case "Teams":
        return TeamsPage(h, { key: "page-teams" });
      case "TeamDetail":
        return TeamDetailPage(h, {
          key: `page-team-${model.route.params.teamId}`,
          props: { teamId: model.route.params.teamId },
        });
      case "RunDetail":
        return RunDetailPage(h, {
          key: `page-run-${model.route.params.runId}`,
          props: { runId: model.route.params.runId },
        });
      case "Transactions":
        return TransactionsPage(h, { key: "page-transactions" });
      case "NotFound":
        return AppShell(h, {
          key: "page-not-found",
          props: { route: model.route, hideFooter: true },
          slots: {
            body: Page(h, {
              title: "Page not found",
              lede: "That page does not exist in Lineupgrade.",
              children: Text(h, {
                children: [
                  "Return to ",
                  TextLink(h, { href: AppRoute.print(AppRoute.Landing()), children: "home" }),
                  ".",
                ],
              }),
            }),
          },
        });
    }
  },
});
