import { Query, type Renderer, Router } from "@effect/ui";
import { BrowserHost, BrowserRouter, HtmlHydrate } from "@effect/ui/html";
import { Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

import { AppApi } from "#ui/api/AppApi.ts";
import { installScrollTracking, restoreInitialScroll } from "#ui/app-shell/scrollRestoration.ts";
import { verifyDevtoolsLayer } from "#ui/app-shell/verifyDevtools.ts";
import { App, preloadRoute } from "#ui/App.ts";
import { HostedBrowserClient } from "#ui/pages/hostedBrowserClient.ts";
import { AppRoute } from "#ui/routes.ts";
import { AuthClient } from "#ui/session/authClient.ts";
import { ExternalNavigation } from "#ui/session/externalNavigation.ts";

import "#web/styles.css";

const StateSchema = Schema.declare(
  (value: unknown): value is Renderer.State => typeof value === "object" && value !== null,
);

function readEmbeddedState(): Renderer.State | undefined {
  const element = document.getElementById("state");
  if (element === null || element.textContent === "") {
    return undefined;
  }
  const text = element.textContent.trim();
  if (text === "") {
    return undefined;
  }
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(StateSchema))(text);
  return decoded._tag === "Some" ? decoded.value : undefined;
}

function preserveServerTextareaValues(container: HTMLElement): void {
  for (const element of container.querySelectorAll("textarea")) {
    if (element.defaultValue !== "" && element.value === element.defaultValue) {
      element.value = element.defaultValue;
    }
  }
}

const container = document.getElementById("app");
if (container !== null) {
  const appLayers = Layer.mergeAll(
    Query.layer(),
    BrowserRouter.layer({ routes: AppRoute, scroll: false }),
    AppApi.layerHttp.pipe(Layer.provide(FetchHttpClient.layer)),
    AuthClient.layerLive,
    ExternalNavigation.layerLive,
    HostedBrowserClient.layerLive,
    verifyDevtoolsLayer(),
  );

  const state = readEmbeddedState();
  const initialRoute = AppRoute.parse(`${location.pathname}${location.search}`);
  installScrollTracking();
  const boot = Effect.gen(function* () {
    if (Option.isSome(initialRoute)) {
      yield* Effect.promise(() => preloadRoute(initialRoute.value));
    }
    if (state !== undefined) {
      preserveServerTextareaValues(container);
    }
    const rootLayer =
      state !== undefined
        ? HtmlHydrate.hydrate(App, Router.props(AppRoute), container, state).pipe(
            Layer.provide(appLayers),
          )
        : BrowserHost.mount(App, Router.props(AppRoute), container).pipe(Layer.provide(appLayers));
    restoreInitialScroll(location.pathname);
    return yield* Layer.launch(rootLayer);
  });

  Effect.runFork(boot);
}
