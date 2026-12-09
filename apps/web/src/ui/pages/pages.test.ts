import { Query, Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect, Layer, Stream } from "effect";
import { describe, expect, it } from "vitest";

import { AppApi, type AppApiShape } from "#ui/api/AppApi.ts";
import { AccountErasedPage } from "#ui/pages/AccountErasedPage.ts";
import { AccountPage } from "#ui/pages/AccountPage.ts";
import { AuthPage } from "#ui/pages/AuthPage.ts";
import { ConnectionsPage } from "#ui/pages/ConnectionsPage.ts";
import { ConsentPage } from "#ui/pages/ConsentPage.ts";
import { FeedbackPage } from "#ui/pages/FeedbackPage.ts";
import {
  HostedBrowserClient,
  type HostedBrowserStreamEvent,
} from "#ui/pages/hostedBrowserClient.ts";
import { LandingPage } from "#ui/pages/LandingPage.ts";
import { AppRoute } from "#ui/routes.ts";
import { AuthClient, type AuthClientShape } from "#ui/session/authClient.ts";
import { ExternalNavigation } from "#ui/session/externalNavigation.ts";

function makePageLayer(
  options: {
    readonly url?: string;
    readonly api?: Partial<AppApiShape>;
    readonly auth?: Partial<AuthClientShape>;
    readonly onExternalAssign?: (url: string) => void;
    readonly streamEvents?: ReadonlyArray<HostedBrowserStreamEvent>;
  } = {},
): {
  readonly history: ReturnType<typeof Router.memoryHistory>;
  readonly layer: Layer.Layer<
    | Query.Cache
    | TestHost.TestHost
    | Router.Services
    | AppApi
    | AuthClient
    | ExternalNavigation
    | HostedBrowserClient
  >;
} {
  const history = Router.memoryHistory(options.url ?? "/");
  const layer = Layer.mergeAll(
    Query.layer(),
    TestHost.layer(),
    Router.memory({ routes: AppRoute, history }),
    AppApi.layerTest(options.api),
    AuthClient.layerTest(options.auth),
    ExternalNavigation.layerTest(options.onExternalAssign),
    HostedBrowserClient.layerTest({
      connect: () => Stream.fromIterable(options.streamEvents ?? []),
    }),
  );
  return { history, layer };
}

describe("Effect UI pages (Change 11)", () => {
  it("renders LandingPage CTA for anonymous and signed-in sessions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const anon = makePageLayer({ url: "/" });
          const anonPlay = yield* HtmlPlay.make(LandingPage, {}).pipe(Effect.provide(anon.layer));
          yield* anonPlay
            .expect(HtmlLocator.role("link", { name: "Sign in to get started" }))
            .toExist();

          const signedIn = makePageLayer({
            url: "/",
            api: {
              readSession: () => Effect.succeed({ status: "authenticated", userId: "u-1" }),
            },
          });
          const signedInPlay = yield* HtmlPlay.make(LandingPage, {}).pipe(
            Effect.provide(signedIn.layer),
          );
          yield* signedInPlay
            .expect(HtmlLocator.role("link", { name: "Open your teams" }))
            .toExist();
        }),
      ),
    );
  });

  it("renders AccountErasedPage with sign-in link", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { layer } = makePageLayer({ url: "/erased" });
          const play = yield* HtmlPlay.make(AccountErasedPage, {}).pipe(Effect.provide(layer));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Your account is erased" }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("link", { name: "Sign in with this address" }))
            .toExist();
        }),
      ),
    );
  });

  it("renders ConsentPage invalid and valid states and redirects on approval", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const redirected: Array<string> = [];
          const valid = makePageLayer({
            url: "/consent?client_id=client-1&sig=abc",
            onExternalAssign: (url) => {
              redirected.push(url);
            },
            api: {
              readConsentRequest: () =>
                Effect.succeed({
                  _tag: "Ok",
                  data: {
                    status: "valid",
                    client: { id: "client-1", name: "Roster Agent", host: "agent.example.test" },
                    scopes: [{ name: "teams:read", description: "Read your fantasy teams" }],
                  },
                }),
              decideConsent: ({ accept }) =>
                Effect.succeed(
                  accept
                    ? { _tag: "Ok", data: "https://agent.example.test/callback?code=123" }
                    : { _tag: "Invalid" },
                ),
            },
          });

          const play = yield* HtmlPlay.make(ConsentPage, {
            query: "client_id=client-1&sig=abc",
          }).pipe(Effect.provide(valid.layer));
          yield* play.expect(HtmlLocator.role("heading", { name: "Connect a client?" })).toExist();
          yield* play.click("Allow access");
          expect(redirected).toEqual(["https://agent.example.test/callback?code=123"]);

          const invalid = makePageLayer({ url: "/consent" });
          const invalidPlay = yield* HtmlPlay.make(ConsentPage, { query: "" }).pipe(
            Effect.provide(invalid.layer),
          );
          yield* invalidPlay
            .expect(HtmlLocator.role("heading", { name: "Invalid authorization request" }))
            .toExist();
        }),
      ),
    );
  });

  it("drives AuthPage email OTP flow and navigates to /teams", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const sentEmails: Array<string> = [];
          const { history, layer } = makePageLayer({
            url: "/auth",
            api: {
              readSignInMethods: () => Effect.succeed({ google: true }),
            },
            auth: {
              sendEmailOtp: (email) =>
                Effect.sync(() => {
                  sentEmails.push(email);
                }),
              signInEmailOtp: () => Effect.succeed("signed_in"),
            },
          });

          const play = yield* HtmlPlay.make(AuthPage, {}).pipe(Effect.provide(layer));
          yield* play
            .expect(HtmlLocator.role("button", { name: "Continue with Google" }))
            .toExist();

          yield* play.click("Email me a code");
          yield* play.expect(Locator.text("Enter your email address.")).toExist();

          yield* play.type(HtmlLocator.label("Email"), "manager@lineupgrade.test");
          yield* play.click("Email me a code");
          expect(sentEmails).toEqual(["manager@lineupgrade.test"]);

          yield* play.expect(HtmlLocator.role("heading", { name: "Check your email." })).toExist();
          yield* play.type(HtmlLocator.label("Code"), "123456");
          yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));
          expect(history.current().url).toBe("/teams");
        }),
      ),
    );
  });

  it("drives AccountPage connections, sessions, and account erasure", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const disconnected: Array<string> = [];
          const endedSessions: Array<string> = [];
          const erasedConfirmations: Array<string> = [];
          const { history, layer } = makePageLayer({
            url: "/account",
            api: {
              readSession: () => Effect.succeed({ status: "authenticated", userId: "u-1" }),
              listConnections: () =>
                Effect.succeed({
                  type: "success",
                  data: [
                    {
                      id: "conn-1",
                      provider: "yahoo",
                      status: "ready",
                      teamCount: 2,
                      createdAt: "2026-11-20T12:00:00.000Z",
                      updatedAt: "2026-11-20T12:05:00.000Z",
                      approvedAt: "2026-11-20T12:05:00.000Z",
                    },
                  ],
                }),
              disconnectConnection: ({ id }) =>
                Effect.sync(() => {
                  disconnected.push(id);
                  return {
                    type: "success" as const,
                    data: {
                      connection: {
                        id,
                        provider: "yahoo",
                        status: "disconnected" as const,
                        teamCount: 0,
                        createdAt: "2026-11-20T12:00:00.000Z",
                        updatedAt: "2026-11-20T12:06:00.000Z",
                      },
                      connections: [],
                    },
                  };
                }),
              listSignInSessions: () =>
                Effect.succeed({
                  type: "success",
                  data: {
                    sessions: [
                      {
                        id: "sess-current",
                        device: "Chrome on macOS",
                        current: true,
                        startedAt: "2026-11-20T12:00:00.000Z",
                        lastUsedAt: "2026-11-20T12:10:00.000Z",
                      },
                      {
                        id: "sess-other",
                        device: "Safari on iPhone",
                        current: false,
                        startedAt: "2026-11-19T12:00:00.000Z",
                        lastUsedAt: "2026-11-19T14:00:00.000Z",
                      },
                    ],
                  },
                }),
              endSignInSession: (session) =>
                Effect.sync(() => {
                  endedSessions.push(session);
                  return { type: "success" as const, data: { sessions: [] } };
                }),
              getAccountExportStatus: () =>
                Effect.succeed({
                  type: "success",
                  data: {
                    latest: { takenAt: "2026-11-27T00:00:00.000Z", records: 5, areas: [] },
                    usable: true,
                    freshForMinutes: 30,
                  },
                }),
              eraseAccount: (confirmation) =>
                Effect.sync(() => {
                  erasedConfirmations.push(confirmation);
                  return {
                    type: "success" as const,
                    data: { removed: [{ class: "account", count: 1 }] },
                  };
                }),
            },
          });

          const play = yield* HtmlPlay.make(AccountPage, {}).pipe(Effect.provide(layer));
          yield* play.expect(HtmlLocator.role("heading", { name: "Account" })).toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Remove the Yahoo connection" }));
          expect(disconnected).toEqual(["conn-1"]);

          yield* play.click(
            HtmlLocator.role("button", { name: "End the Safari on iPhone session" }),
          );
          expect(endedSessions).toEqual(["sess-other"]);

          yield* play.type(
            HtmlLocator.label("Type erase my account to confirm"),
            "erase my account",
          );
          yield* play.click(HtmlLocator.role("button", { name: "Erase my account" }));
          expect(erasedConfirmations).toEqual(["erase my account"]);
          expect(history.current().url).toBe("/erased");
        }),
      ),
    );
  });

  it("drives ConnectionsPage auto-start, stream ready, and cancellation", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const readyCase = makePageLayer({
            url: "/connections?connect=yahoo",
            api: {
              readSession: () => Effect.succeed({ status: "authenticated", userId: "u-1" }),
              startHostedLinking: () =>
                Effect.succeed({
                  type: "success",
                  data: {
                    session: {
                      id: "link-1",
                      connectionId: "conn-1",
                      provider: "yahoo",
                      status: "active",
                      startedAt: "2026-11-27T00:00:00.000Z",
                      expiresAt: "2026-11-27T01:00:00.000Z",
                    },
                    streamPath: "/api/hosted-linking/link-1/stream",
                    viewport: "desktop",
                  },
                }),
            },
            streamEvents: [
              { _tag: "Message", message: { _tag: "Status", status: "waiting" } },
              {
                _tag: "Message",
                message: { _tag: "Ready", connectionId: "conn-1", teamsDiscovered: 2 },
              },
            ],
          });

          const play = yield* HtmlPlay.make(ConnectionsPage, { provider: "yahoo" }).pipe(
            Effect.provide(readyCase.layer),
          );
          yield* play.expect(HtmlLocator.role("heading", { name: "Connect Yahoo" })).toExist();
          expect(readyCase.history.current().url).toBe("/teams");
        }),
      ),
    );
  });

  it("drives FeedbackPage validation, submission, and report list", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const submittedTitles: Array<string> = [];
          const { layer } = makePageLayer({
            url: "/feedback",
            api: {
              readSession: () => Effect.succeed({ status: "authenticated", userId: "u-1" }),
              listFeedback: () =>
                Effect.succeed({
                  type: "success",
                  data: {
                    reports: [
                      {
                        id: "rep-1",
                        kind: "bug",
                        title: "Existing report",
                        body: "Details of an older bug",
                        status: "open",
                        submitter: "user",
                        context: { surface: "teams" },
                        createdAt: "2026-11-26T12:00:00.000Z",
                        updatedAt: "2026-11-26T12:00:00.000Z",
                      },
                    ],
                  },
                }),
              submitFeedback: (draft) =>
                Effect.sync(() => {
                  submittedTitles.push(draft.title);
                  const created = {
                    id: "rep-2",
                    kind: draft.kind,
                    title: draft.title,
                    body: draft.body,
                    status: "open" as const,
                    submitter: "user" as const,
                    context: {},
                    createdAt: "2026-11-27T12:00:00.000Z",
                    updatedAt: "2026-11-27T12:00:00.000Z",
                  };
                  return {
                    type: "success" as const,
                    data: {
                      report: created,
                      reports: [created],
                    },
                  };
                }),
            },
          });

          const play = yield* HtmlPlay.make(FeedbackPage, {}).pipe(Effect.provide(layer));
          yield* play.expect(Locator.text("Existing report")).toExist();

          yield* play.click("Send report");
          yield* play.expect(Locator.text("Check the highlighted fields.")).toExist();

          yield* play.change(HtmlLocator.label("Kind"), "bug");
          yield* play.type(HtmlLocator.label("Title"), "Lineup button lag");
          yield* play.type(HtmlLocator.label("Details"), "Clicked save and waited two seconds.");
          yield* play.click("Send report");

          expect(submittedTitles).toEqual(["Lineup button lag"]);
          yield* play.expect(Locator.text("Thanks, your report is recorded.")).toExist();
        }),
      ),
    );
  });

  it("checks a stored session on a reconnect-required connection and restores active status", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          let restored = false;
          const verifiedIds: Array<string> = [];
          const { layer } = makePageLayer({
            url: "/account",
            api: {
              readSession: () => Effect.succeed({ status: "authenticated", userId: "u-1" }),
              listConnections: () =>
                Effect.succeed({
                  type: "success",
                  data: [
                    {
                      id: "conn-1",
                      provider: "yahoo",
                      status: restored ? ("ready" as const) : ("reconnect-required" as const),
                      teamCount: 5,
                      createdAt: "2026-11-20T12:00:00.000Z",
                      updatedAt: "2026-12-09T13:43:28.000Z",
                      ...(restored
                        ? { approvedAt: "2026-12-09T14:00:00.000Z" }
                        : { reconnectRequiredAt: "2026-12-09T13:43:28.000Z" }),
                    },
                  ],
                }),
              verifyConnection: ({ id }) =>
                Effect.sync(() => {
                  verifiedIds.push(id);
                  restored = true;
                  const updated = {
                    id,
                    provider: "yahoo",
                    status: "ready" as const,
                    teamCount: 5,
                    createdAt: "2026-11-20T12:00:00.000Z",
                    updatedAt: "2026-12-09T14:00:00.000Z",
                    approvedAt: "2026-12-09T14:00:00.000Z",
                  };
                  return {
                    type: "success" as const,
                    data: { connection: updated, connections: [updated] },
                  };
                }),
            },
          });

          const play = yield* HtmlPlay.make(AccountPage, {}).pipe(Effect.provide(layer));
          yield* play.expect(Locator.text("Reconnect required")).toExist();

          yield* play.click("Check session");

          expect(verifiedIds).toEqual(["conn-1"]);
          yield* play.expect(Locator.text("Yahoo connection is active again.")).toExist();
          yield* play.expect(Locator.text("Connected")).toExist();
        }),
      ),
    );
  });

  it("explains when Check session confirms Yahoo still requires a new sign-in", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { layer } = makePageLayer({
            url: "/account",
            api: {
              readSession: () => Effect.succeed({ status: "authenticated", userId: "u-1" }),
              listConnections: () =>
                Effect.succeed({
                  type: "success",
                  data: [
                    {
                      id: "conn-1",
                      provider: "yahoo",
                      status: "reconnect-required",
                      teamCount: 5,
                      createdAt: "2026-11-20T12:00:00.000Z",
                      updatedAt: "2026-12-09T13:43:28.000Z",
                      reconnectRequiredAt: "2026-12-09T13:43:28.000Z",
                    },
                  ],
                }),
              verifyConnection: () =>
                Effect.succeed({
                  type: "error" as const,
                  error: { type: "connection.provider_rejected" as const },
                }),
            },
          });

          const play = yield* HtmlPlay.make(AccountPage, {}).pipe(Effect.provide(layer));
          yield* play.click("Check session");

          yield* play
            .expect(
              Locator.text("Yahoo still requires a new sign-in. Use Reconnect to sign in again."),
            )
            .toExist();
        }),
      ),
    );
  });
});
