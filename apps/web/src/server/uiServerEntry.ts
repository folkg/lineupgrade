import { Query, Router } from "@effect/ui";
import { HtmlServer } from "@effect/ui/html";
import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { document } from "virtual:@effect/ui/document";

import { makeApiRouterLayer } from "#server/apiRouter.ts";
import { readAuthSession } from "#server/appUseCases.ts";
import { prepareHostedLinkingStream } from "#server/hostedLinking/hostedLinkingStream.ts";
import { makeSsrAppApiLayer } from "#server/ssrAppApi.ts";

const hostedLinkingStreamKey = Symbol.for("@lineupgrade/web/prepareHostedLinkingStream");
Reflect.set(globalThis, hostedLinkingStreamKey, prepareHostedLinkingStream);
import { App } from "#ui/App.ts";
import { HostedBrowserClient } from "#ui/pages/hostedBrowserClient.ts";
import { AppRoute } from "#ui/routes.ts";
import { AuthClient } from "#ui/session/authClient.ts";
import { ExternalNavigation } from "#ui/session/externalNavigation.ts";
import { signInPathFor } from "#ui/session/signInRecovery.ts";

function requiresAuthentication(route: AppRoute): boolean {
  switch (route._tag) {
    case "Account":
    case "Connections":
    case "Feedback":
    case "Teams":
    case "TeamDetail":
    case "RunDetail":
    case "Transactions":
    case "Consent":
      return true;
    case "Landing":
    case "Auth":
    case "Erased":
    case "NotFound":
      return false;
  }
}

function toWebRequest(request: HttpServerRequest.HttpServerRequest): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    headers.set(key, value);
  }
  const host = headers.get("host") ?? "127.0.0.1";
  const proto = headers.get("x-forwarded-proto") ?? "http";
  const url = request.url.startsWith("http") ? request.url : `${proto}://${host}${request.url}`;
  return new Request(url, { method: request.method, headers });
}

const ssrPageLayer = HttpRouter.add(
  "GET",
  "*",
  Effect.gen(function* () {
    const httpRequest = yield* HttpServerRequest.HttpServerRequest;
    const webRequest = toWebRequest(httpRequest);
    const parsedUrl = new URL(webRequest.url);
    const pathAndSearch = `${parsedUrl.pathname}${parsedUrl.search}`;
    const matched = AppRoute.parse(pathAndSearch);
    const route = Option.isSome(matched)
      ? matched.value
      : AppRoute.NotFound({ params: { "*": parsedUrl.pathname.slice(1) } });

    if (route._tag === "Connections" && route.search.connect === undefined) {
      return HttpServerResponse.redirect("/account", { status: 302 });
    }

    if (requiresAuthentication(route)) {
      const session = yield* Effect.promise(() => readAuthSession(webRequest));
      if (session.status !== "authenticated") {
        return HttpServerResponse.redirect(signInPathFor(pathAndSearch), { status: 302 });
      }
    }

    const requestLayer = Layer.mergeAll(
      Query.layer(),
      Router.static({ routes: AppRoute, url: pathAndSearch }),
      makeSsrAppApiLayer(webRequest),
      AuthClient.layerTest(),
      ExternalNavigation.layerTest(),
      HostedBrowserClient.layerTest(),
    );

    const rendered = yield* HtmlServer.renderToHtml(App, { route }, { budget: "2 seconds" }).pipe(
      Effect.provide(requestLayer),
    );

    const status = route._tag === "NotFound" ? 404 : 200;
    return HttpServerResponse.text(document(rendered), {
      status,
      contentType: "text/html; charset=utf-8",
    });
  }),
);

export const prerender: ReadonlyArray<string> = [];

export default Layer.mergeAll(makeApiRouterLayer(), ssrPageLayer);
