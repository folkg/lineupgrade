import { Query, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { AppApi } from "#ui/api/AppApi.ts";
import { AppShell } from "#ui/app-shell/AppShell.ts";
import { ThemeProvider, ThemeProviderMessage } from "#ui/app-shell/ThemeProvider.ts";
import { UnsavedChangesProvider } from "#ui/app-shell/UnsavedChanges.ts";
import { AppRoute } from "#ui/routes.ts";

const ShellHarness = Html.component({
  name: "ShellHarness",
  props: Schema.Struct({
    route: AppRoute,
    hideFooter: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    AppShell(h, {
      key: "shell",
      props: {
        route: h.props.route,
        ...(h.props.hideFooter === undefined ? {} : { hideFooter: h.props.hideFooter }),
      },
      slots: {
        body: h.p("Main content"),
      },
    }),
});

const ThemeReaderMessage = UiSchema.TaggedEnum({
  SetDark: {},
});

const ThemeReader = Html.component({
  name: "ThemeReader",
  model: Schema.Null,
  message: ThemeReaderMessage,
  reads: { theme: ThemeProvider },
}).make({
  init: () => null,
  update: ($, message) =>
    ThemeReaderMessage.match(message, {
      SetDark: () =>
        $.send(ThemeProvider, ThemeProviderMessage.SetPreference({ preference: "dark" })),
    }),
  view: (h) =>
    h.div.children(
      h.button
        .on("click", ThemeReaderMessage.SetDark())
        .children(`Theme:${h.reads.theme.preference}`),
    ),
});

const ThemeHost = Html.component({
  name: "ThemeHost",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    ThemeProvider(h, {
      key: "theme",
      view: () => ThemeReader(h, { key: "reader" }),
    }),
});

const DirtyChildMessage = UiSchema.TaggedEnum({
  ToggleDirty: {},
});

const DirtyChild = Html.component({
  name: "DirtyChild",
  model: Schema.Struct({
    dirty: Schema.Boolean,
  }),
  message: DirtyChildMessage,
  reads: {
    unsaved: {
      owner: UnsavedChangesProvider,
      optional: true,
      report: (model) => model.dirty,
    },
  },
}).make({
  init: () => ({ dirty: true }),
  update: ($, message) =>
    DirtyChildMessage.match(message, {
      ToggleDirty: () => $.evolve({ dirty: (d) => !d }),
    }),
  view: (h, model) =>
    h.div.children(
      h.button
        .on("click", DirtyChildMessage.ToggleDirty())
        .children(`Dirty:${String(model.dirty)}`),
    ),
});

const UnsavedHost = Html.component({
  name: "UnsavedHost",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    UnsavedChangesProvider(h, {
      key: "unsaved",
      view: () => DirtyChild(h, { key: "dirty-child" }),
    }),
});

function makeShellLayer(input: {
  readonly authenticated: boolean;
  readonly openMoves: number;
}): Layer.Layer<Query.Cache | AppApi | TestHost.TestHost | Router.Services> {
  return Layer.mergeAll(
    Query.layer(),
    AppApi.layerTest({
      readSession: () =>
        Effect.succeed(
          input.authenticated
            ? { status: "authenticated", userId: "user-1" }
            : { status: "anonymous" },
        ),
      readTransactionCounts: () =>
        Effect.succeed({
          type: "success",
          data: { open: input.openMoves, today: input.openMoves, saved: 0, ended: 0 },
        }),
    }),
    TestHost.layer(),
    Router.memory({ routes: AppRoute, url: "/teams" }),
  );
}

describe("app-shell", () => {
  it("hides primary nav and footer for anonymous sessions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ShellHarness, {
            route: AppRoute.Landing(),
          });
          yield* play.expect(HtmlLocator.role("link", { name: /home/i })).toExist();
          yield* play
            .expect(HtmlLocator.role("navigation", { name: "Primary navigation" }))
            .toBeAbsent();
          yield* play.expect(HtmlLocator.role("link", { name: "Feedback" })).toBeAbsent();
          yield* play.expect(Locator.text("Main content")).toExist();
        }),
      ).pipe(Effect.provide(makeShellLayer({ authenticated: false, openMoves: 0 }))),
    );
  });

  it("shows nav, open transaction badge, active link, and footer when signed in", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ShellHarness, {
            route: AppRoute.TeamDetail({ params: { teamId: "t1" } }),
          });
          yield* play
            .expect(HtmlLocator.role("navigation", { name: "Primary navigation" }))
            .toExist();
          yield* play.expect(HtmlLocator.role("link", { name: "Teams" })).toHaveAttributes({
            "aria-current": "page",
            "data-status": "active",
          });
          yield* play
            .expect(HtmlLocator.role("link", { name: /Transactions\s+3 open transactions/ }))
            .toExist();
          yield* play.expect(HtmlLocator.role("link", { name: "Feedback" })).toExist();
        }),
      ).pipe(Effect.provide(makeShellLayer({ authenticated: true, openMoves: 3 }))),
    );
  });

  it("omits footer when hideFooter is true", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ShellHarness, {
            route: AppRoute.Connections(),
            hideFooter: true,
          });
          yield* play.expect(HtmlLocator.role("link", { name: "Feedback" })).toBeAbsent();
        }),
      ).pipe(Effect.provide(makeShellLayer({ authenticated: true, openMoves: 0 }))),
    );
  });

  it("shares theme preference through ThemeProvider", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ThemeHost, {});
          yield* play.expect(HtmlLocator.role("button", { name: "Theme:system" })).toExist();
          yield* play.click("Theme:system");
          yield* play.expect(HtmlLocator.role("button", { name: "Theme:dark" })).toExist();
        }),
      ).pipe(Effect.provide(TestHost.layer())),
    );
  });

  it("blocks router navigation while a descendant reports unsaved changes", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(UnsavedHost, {});
          const router = yield* Router.Router;

          const blockedResult = yield* router.push(AppRoute.Landing());
          expect(blockedResult).toBe("blocked");

          yield* play.click("Dirty:true");
          yield* play.expect(HtmlLocator.role("button", { name: "Dirty:false" })).toExist();

          const allowedResult = yield* router.push(AppRoute.Account());
          expect(allowedResult).toBe("navigated");
        }),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(TestHost.layer(), Router.memory({ routes: AppRoute, url: "/teams" })),
        ),
      ),
    );
  });
});
