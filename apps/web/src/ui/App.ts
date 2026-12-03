import { Command, Component, Head, Router, UiSchema, type View } from "@effect/ui";
import { Html, HtmlHead } from "@effect/ui/html";
import { productName } from "@lineupkeep/brand/product";
import { Effect, Schema } from "effect";

import { AppShell } from "#ui/app-shell/AppShell.ts";
import { ThemeProvider } from "#ui/app-shell/ThemeProvider.ts";
import { UnsavedChangesProvider } from "#ui/app-shell/UnsavedChanges.ts";
import { AppRoute } from "#ui/routes.ts";
import { WorkMark } from "#ui/shared-ui/ActionMarks.ts";
import { Heading } from "#ui/shared-ui/Heading.ts";
import { Page } from "#ui/shared-ui/Page.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextLink } from "#ui/shared-ui/TextLink.ts";

const LandingPage = Component.lazy("LandingPage", () =>
  import("#ui/pages/LandingPage.ts").then((module) => module.LandingPage),
);
const AuthPage = Component.lazy("AuthPage", () =>
  import("#ui/pages/AuthPage.ts").then((module) => module.AuthPage),
);
const ConsentPage = Component.lazy("ConsentPage", () =>
  import("#ui/pages/ConsentPage.ts").then((module) => module.ConsentPage),
);
const AccountErasedPage = Component.lazy("AccountErasedPage", () =>
  import("#ui/pages/AccountErasedPage.ts").then((module) => module.AccountErasedPage),
);
const ConnectionsPage = Component.lazy("ConnectionsPage", () =>
  import("#ui/pages/ConnectionsPage.ts").then((module) => module.ConnectionsPage),
);
const AccountPage = Component.lazy("AccountPage", () =>
  import("#ui/pages/AccountPage.ts").then((module) => module.AccountPage),
);
const FeedbackPage = Component.lazy("FeedbackPage", () =>
  import("#ui/pages/FeedbackPage.ts").then((module) => module.FeedbackPage),
);
const TeamsPage = Component.lazy("TeamsPage", () =>
  import("#ui/pages/TeamsPage.ts").then((module) => module.TeamsPage),
);
const TeamDetailPage = Component.lazy("TeamDetailPage", () =>
  import("#ui/pages/TeamDetailPage.ts").then((module) => module.TeamDetailPage),
);
const RunDetailPage = Component.lazy("RunDetailPage", () =>
  import("#ui/pages/RunDetailPage.ts").then((module) => module.RunDetailPage),
);
const TransactionsPage = Component.lazy("TransactionsPage", () =>
  import("#ui/pages/TransactionsPage.ts").then((module) => module.TransactionsPage),
);

export function preloadRoute(route: AppRoute): Promise<void> {
  switch (route._tag) {
    case "Landing":
      return LandingPage.preload();
    case "Auth":
      return AuthPage.preload();
    case "Consent":
      return ConsentPage.preload();
    case "Erased":
      return AccountErasedPage.preload();
    case "Connections":
      return route.search.connect === undefined ? AccountPage.preload() : ConnectionsPage.preload();
    case "Account":
      return AccountPage.preload();
    case "Feedback":
      return FeedbackPage.preload();
    case "Teams":
      return TeamsPage.preload();
    case "TeamDetail":
      return TeamDetailPage.preload();
    case "RunDetail":
      return RunDetailPage.preload();
    case "Transactions":
      return TransactionsPage.preload();
    case "NotFound":
      return Promise.resolve();
  }
}

class PreloadRouteCommand extends Command.Service<PreloadRouteCommand>()("app/PreloadRoute", {
  args: {
    route: AppRoute,
  },
  success: Schema.Void,
  error: Schema.String,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ route }) =>
      Effect.tryPromise({
        try: () => preloadRoute(route),
        catch: () => "Route chunk failed to load.",
      }),
    ),
  );
}

const AppMessage = UiSchema.TaggedEnum({
  RouteChanged: { route: AppRoute },
  RouteReady: { route: AppRoute },
  RouteFailed: { route: AppRoute },
});

function routeKey(route: AppRoute): string {
  return AppRoute.print(route);
}

function currentRawSearch(): string {
  return typeof globalThis.location === "undefined" ? "" : globalThis.location.search;
}

const AppRouteView = Html.component({
  name: "LineupgradeRouteView",
  props: Schema.Struct({
    route: AppRoute,
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const lazyFallback = (result: Component.Lazy.Result): View.Content<never> => {
      if (result._tag !== "Failure") {
        return h.div.class("contents");
      }
      return h.main
        .class("mx-auto grid max-w-3xl gap-2 px-6 py-16")
        .children(
          Heading(h, { level: 1, type: "section-title", children: "Could not load page" }),
          Text(h, { type: "body", tone: "muted", children: "Reload the page to try again." }),
        );
    };

    switch (h.props.route._tag) {
      case "Landing":
        return LandingPage(h, { key: "page-landing", fallback: lazyFallback });
      case "Auth": {
        const search = h.props.route.search;
        return AuthPage(h, {
          key: "page-auth",
          props: {
            rawQuery: currentRawSearch(),
            ...(search.redirect === undefined ? {} : { redirect: search.redirect }),
            ...(search.error === undefined ? {} : { googleError: search.error }),
          },
          fallback: lazyFallback,
        });
      }
      case "Consent": {
        const raw = currentRawSearch();
        return ConsentPage(h, {
          key: "page-consent",
          props: { query: raw.startsWith("?") ? raw.slice(1) : raw },
          fallback: lazyFallback,
        });
      }
      case "Erased":
        return AccountErasedPage(h, { key: "page-erased", fallback: lazyFallback });
      case "Connections": {
        const provider = h.props.route.search.connect;
        if (provider === undefined) {
          return AccountPage(h, { key: "page-account", fallback: lazyFallback });
        }
        return ConnectionsPage(h, {
          key: `page-connections-${provider}`,
          props: {
            provider,
            ...(h.props.route.search.connection === undefined
              ? {}
              : { connectionId: h.props.route.search.connection }),
          },
          fallback: lazyFallback,
        });
      }
      case "Account":
        return AccountPage(h, { key: "page-account", fallback: lazyFallback });
      case "Feedback": {
        const search = h.props.route.search;
        return FeedbackPage(h, {
          key: "page-feedback",
          props: {
            ...(search.surface === undefined ? {} : { surface: search.surface }),
            ...(search.team === undefined ? {} : { team: search.team }),
            ...(search.teamName === undefined ? {} : { teamName: search.teamName }),
          },
          fallback: lazyFallback,
        });
      }
      case "Teams":
        return TeamsPage(h, { key: "page-teams", fallback: lazyFallback });
      case "TeamDetail":
        return TeamDetailPage(h, {
          key: `page-team-${h.props.route.params.teamId}`,
          props: { teamId: h.props.route.params.teamId },
          fallback: lazyFallback,
        });
      case "RunDetail":
        return RunDetailPage(h, {
          key: `page-run-${h.props.route.params.runId}`,
          props: { runId: h.props.route.params.runId },
          fallback: lazyFallback,
        });
      case "Transactions":
        return TransactionsPage(h, { key: "page-transactions", fallback: lazyFallback });
      case "NotFound":
        return AppShell(h, {
          key: "page-not-found",
          props: { route: h.props.route, hideFooter: true },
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

const AppBase = Html.component({
  name: "LineupgradeApp",
  props: Schema.Struct({
    route: AppRoute,
  }),
  model: Schema.Struct({
    displayedRoute: AppRoute,
    pendingRoute: Schema.optional(AppRoute),
  }),
  message: AppMessage,
}).make({
  init: ({ props }) => ({ displayedRoute: props.route }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.pendingRoute ?? model.displayedRoute, (route) =>
      AppMessage.RouteChanged({ route }),
    ),
    Router.prefetch(AppRoute, {
      Landing: (route) => {
        void preloadRoute(route);
        return [];
      },
      Auth: (route) => {
        void preloadRoute(route);
        return [];
      },
      Consent: (route) => {
        void preloadRoute(route);
        return [];
      },
      Erased: (route) => {
        void preloadRoute(route);
        return [];
      },
      Connections: (route) => {
        void preloadRoute(route);
        return [];
      },
      Account: (route) => {
        void preloadRoute(route);
        return [];
      },
      Feedback: (route) => {
        void preloadRoute(route);
        return [];
      },
      Teams: (route) => {
        void preloadRoute(route);
        return [];
      },
      TeamDetail: (route) => {
        void preloadRoute(route);
        return [];
      },
      RunDetail: (route) => {
        void preloadRoute(route);
        return [];
      },
      Transactions: (route) => {
        void preloadRoute(route);
        return [];
      },
      NotFound: () => [],
    }),
  ],
  head: () => [
    Head.title(`${productName}: your fantasy lineup, checked every hour`),
    HtmlHead.lang("en"),
  ],
  update: ($, message) =>
    AppMessage.match(message, {
      RouteChanged: ({ route }) => {
        if (routeKey(route) === routeKey($.model.displayedRoute)) {
          return $.evolve({ pendingRoute: undefined });
        }
        return $.evolve({ pendingRoute: route }).run(
          PreloadRouteCommand.make({ route }).pipe(
            Command.match({
              onSuccess: () => AppMessage.RouteReady({ route }),
              onFailure: () => AppMessage.RouteFailed({ route }),
            }),
          ),
        );
      },
      RouteReady: ({ route }) =>
        $.model.pendingRoute !== undefined && routeKey($.model.pendingRoute) === routeKey(route)
          ? $.evolve({ displayedRoute: route, pendingRoute: undefined })
          : $.model,
      RouteFailed: ({ route }) =>
        $.model.pendingRoute !== undefined && routeKey($.model.pendingRoute) === routeKey(route)
          ? $.evolve({ displayedRoute: route, pendingRoute: undefined })
          : $.model,
    }),
  view: (h, model) =>
    ThemeProvider(h, {
      key: "theme",
      view: () =>
        UnsavedChangesProvider(h, {
          key: "unsaved",
          view: () =>
            h.div.class("contents").children(
              model.pendingRoute !== undefined &&
                h.div
                  .attr("aria-hidden", "true")
                  .class(
                    "pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-transparent",
                  )
                  .children(
                    WorkMark(h, {
                      trackClass: "inset-0",
                      barClass: "inset-y-0 w-[34%] bg-action",
                    }),
                  ),
              AppRouteView(h, {
                key: "route-view",
                props: { route: model.displayedRoute },
              }),
            ),
        }),
    }),
});

export const App = AppBase.pipe(Component.provide(PreloadRouteCommand.layer));
