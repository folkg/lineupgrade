import { assert, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { HttpRouter } from "effect/http";

import { isApiRouterPath, makeApiRouterLayer, type ApiRouterOverrides } from "./apiRouter.ts";

function makeStubOverrides(overrides?: ApiRouterOverrides): ApiRouterOverrides {
  return {
    handleAuthRequest: (request) =>
      Promise.resolve(
        new Response(`auth:${request.method}:${new URL(request.url).pathname}`, { status: 200 }),
      ),
    handleMcpRequest: (request) =>
      Promise.resolve(
        new Response(`mcp:${request.method}:${new URL(request.url).pathname}`, { status: 200 }),
      ),
    handleAccountExportRequest: () => Promise.resolve(new Response("export", { status: 200 })),
    handleTelemetryRequest: () =>
      Promise.resolve(Response.json({ ref: "telemetry-1" }, { status: 202 })),
    handleLineupWorkerRequest: () =>
      Promise.resolve(Response.json({ status: "ok", action: "tick" }, { status: 200 })),
    handleFakeProvider: (request) =>
      Promise.resolve(new Response(`provider:${request.method}`, { status: 200 })),
    readAuthSession: () => Promise.resolve({ status: "anonymous" }),
    readSignInMethods: () => Promise.resolve({ google: false }),
    readConsentRequest: ({ data }) =>
      Promise.resolve(
        typeof data === "object" && data !== null && "query" in data && data.query === "valid"
          ? { _tag: "Ok", data: { status: "invalid" } }
          : { _tag: "Invalid" },
      ),
    decideConsent: ({ data }) =>
      Promise.resolve(
        typeof data === "object" && data !== null && "accept" in data && data.accept === true
          ? { _tag: "Ok", data: "https://client.test/callback" }
          : { _tag: "Invalid" },
      ),
    listSignInSessions: () => Promise.resolve({ type: "success", data: { sessions: [] } }),
    endSignInSession: () => Promise.resolve({ type: "success", data: { sessions: [] } }),
    endOtherSignInSessions: () => Promise.resolve({ type: "success", data: { sessions: [] } }),
    getAccountExportStatus: () =>
      Promise.resolve({
        type: "success",
        data: { latest: undefined, usable: false, freshForMinutes: 30 },
      }),
    eraseAccount: () => Promise.resolve({ type: "success", data: { removed: [] } }),
    listConnections: () => Promise.resolve({ type: "success", data: [] }),
    verifyConnection: () =>
      Promise.resolve({ type: "error", error: { type: "connection.not_found" } }),
    disconnectConnection: () =>
      Promise.resolve({ type: "error", error: { type: "connection.not_found" } }),
    startHostedLinking: () =>
      Promise.resolve({
        result: { type: "error", error: { type: "hosted_linking.not_found" } },
      }),
    cancelHostedLinking: () =>
      Promise.resolve({
        result: { type: "error", error: { type: "hosted_linking.not_found" } },
      }),
    listTeams: () => Promise.resolve({ type: "success", data: [] }),
    listTeamCards: () => Promise.resolve({ type: "success", data: [] }),
    readTeamOverview: () => Promise.resolve({ type: "success", data: { reason: "none" } }),
    refreshTeams: () => Promise.resolve({ type: "success", data: { teams: [] } }),
    controlTeam: () => Promise.resolve({ type: "error", error: { type: "team.not_found" } }),
    readLineupRun: () =>
      Promise.resolve({ type: "error", error: { type: "lineup.run_not_found" } }),
    saveTeamNote: () => Promise.resolve({ type: "error", error: { type: "team.not_found" } }),
    readTransactionCounts: () =>
      Promise.resolve({ type: "success", data: { open: 0, today: 0, saved: 0, ended: 0 } }),
    listTransactionMoves: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    readTransactionTimeline: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    readTransactionPlan: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    saveTransactionMove: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    discardTransactionMove: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    discardTransactionGroup: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    fixTransactionMove: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    retryTransactionMove: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    confirmTransactionMoves: () =>
      Promise.resolve({ type: "error", error: { type: "transactions.unavailable" } }),
    listFeedback: () => Promise.resolve({ type: "success", data: { reports: [] } }),
    submitFeedback: () =>
      Promise.resolve({ type: "error", error: { type: "feedback.input_invalid" } }),
    ...overrides,
  };
}

function withRouter<A>(
  overrides: ApiRouterOverrides,
  run: (handle: (request: Request) => Promise<Response>) => Promise<A>,
): Effect.Effect<A> {
  return Effect.acquireUseRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(makeApiRouterLayer(makeStubOverrides(overrides)), {
        disableLogger: true,
      }),
    ),
    (web) => Effect.promise(() => run((request) => web.handler(request))),
    (web) => Effect.promise(() => web.dispose()).pipe(Effect.ignore),
  );
}

it("classifies API/protocol routes vs UI and WebSocket routes", () => {
  assert.isTrue(isApiRouterPath("/mcp"));
  assert.isTrue(isApiRouterPath("/.well-known/oauth-authorization-server"));
  assert.isTrue(isApiRouterPath("/.well-known/oauth-protected-resource/mcp"));
  assert.isTrue(isApiRouterPath("/api/auth/jwks"));
  assert.isTrue(isApiRouterPath("/api/app/session"));
  assert.isTrue(isApiRouterPath("/api/app/transactions/timeline"));
  assert.isTrue(isApiRouterPath("/api/account/export"));
  assert.isTrue(isApiRouterPath("/api/telemetry"));
  assert.isTrue(isApiRouterPath("/api/internal/lineup-worker"));
  assert.isTrue(isApiRouterPath("/api/dev/provider-login"));

  assert.isFalse(isApiRouterPath("/"));
  assert.isFalse(isApiRouterPath("/auth"));
  assert.isFalse(isApiRouterPath("/teams"));
  assert.isFalse(isApiRouterPath("/api/linking/session/s1/stream"));
  assert.isFalse(isApiRouterPath("/_serverFn/fn1"));
});

it.effect("routes GET/POST use cases, malformed JSON, and thrown 503 Responses", () =>
  withRouter(
    {
      controlTeam: ({ data }) => {
        if (typeof data === "object" && data !== null && "team" in data) {
          return Promise.resolve({
            type: "success",
            data: { changed: [], teams: [] },
          });
        }
        return Promise.resolve({
          type: "error",
          error: { type: "team.input_invalid" },
        });
      },
      listTeams: () =>
        Promise.resolve().then(() => {
          throw new Response("Authentication unavailable", { status: 503 });
        }),
    },
    async (handle) => {
      const sessionResponse = await handle(new Request("http://localhost/api/app/session"));
      assert.strictEqual(sessionResponse.status, 200);
      assert.strictEqual(sessionResponse.headers.get("cache-control"), "no-store");
      assert.deepStrictEqual(await sessionResponse.json(), { status: "anonymous" });

      const validPost = await handle(
        new Request("http://localhost/api/app/teams/control", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ team: "team-1", action: "enable" }),
        }),
      );
      assert.strictEqual(validPost.status, 200);
      assert.deepStrictEqual(await validPost.json(), {
        type: "success",
        data: { changed: [], teams: [] },
      });

      const malformedPost = await handle(
        new Request("http://localhost/api/app/teams/control", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        }),
      );
      assert.strictEqual(malformedPost.status, 200);
      assert.deepStrictEqual(await malformedPost.json(), {
        type: "error",
        error: { type: "team.input_invalid" },
      });

      const unavailableResponse = await handle(new Request("http://localhost/api/app/teams"));
      assert.strictEqual(unavailableResponse.status, 503);
      assert.strictEqual(await unavailableResponse.text(), "Authentication unavailable");
    },
  ),
);

it.effect("applies hosted linking Set-Cookie headers on start and cancel", () =>
  withRouter(
    {
      startHostedLinking: () =>
        Promise.resolve({
          result: {
            type: "success",
            data: {
              session: {
                id: "session-1",
                provider: "yahoo",
                status: "active",
                startedAt: "2026-11-27T00:00:00.000Z",
                expiresAt: "2026-11-27T00:10:00.000Z",
              },
              streamPath: "/api/linking/session/session-1/stream?viewport=desktop",
              viewport: "desktop",
            },
          },
          cookie: {
            kind: "set",
            name: "lineupkeep_hosted_link",
            value: Redacted.make("ticket-secret"),
            maxAge: 600,
            path: "/api/linking/session/session-1/stream",
            secure: true,
          },
        }),
      cancelHostedLinking: () =>
        Promise.resolve({
          result: {
            type: "success",
            data: {
              session: {
                id: "session-1",
                provider: "yahoo",
                status: "cancelled",
                startedAt: "2026-11-27T00:00:00.000Z",
                expiresAt: "2026-11-27T00:10:00.000Z",
                cancelledAt: "2026-11-27T00:01:00.000Z",
              },
            },
          },
          cookie: {
            kind: "delete",
            name: "lineupkeep_hosted_link",
            path: "/api/linking/session/session-1/stream",
          },
        }),
    },
    async (handle) => {
      const startResponse = await handle(
        new Request("http://localhost/api/app/connections/hosted-linking/start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ provider: "yahoo", viewport: "desktop" }),
        }),
      );
      assert.strictEqual(startResponse.status, 200);
      assert.strictEqual(startResponse.headers.get("cache-control"), "no-store");
      assert.deepStrictEqual(startResponse.headers.getSetCookie(), [
        "lineupkeep_hosted_link=ticket-secret; Max-Age=600; Path=/api/linking/session/session-1/stream; HttpOnly; Secure; SameSite=Strict",
      ]);

      const cancelResponse = await handle(
        new Request("http://localhost/api/app/connections/hosted-linking/cancel", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: "session-1" }),
        }),
      );
      assert.strictEqual(cancelResponse.status, 200);
      assert.deepStrictEqual(cancelResponse.headers.getSetCookie(), [
        "lineupkeep_hosted_link=; Max-Age=0; Path=/api/linking/session/session-1/stream; HttpOnly; SameSite=Strict",
      ]);
    },
  ),
);

it.effect("enforces consent validation and protocol route method dispatch", () =>
  withRouter({}, async (handle) => {
    const invalidConsent = await handle(
      new Request("http://localhost/api/app/consent/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "bad" }),
      }),
    );
    assert.strictEqual(invalidConsent.status, 400);

    const validDecide = await handle(
      new Request("http://localhost/api/app/consent/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accept: true }),
      }),
    );
    assert.strictEqual(validDecide.status, 200);
    assert.deepStrictEqual(await validDecide.json(), "https://client.test/callback");

    const wellKnownHead = await handle(
      new Request("http://localhost/.well-known/oauth-authorization-server", { method: "HEAD" }),
    );
    assert.strictEqual(wellKnownHead.status, 200);

    const mcpOptions = await handle(new Request("http://localhost/mcp", { method: "OPTIONS" }));
    assert.strictEqual(mcpOptions.status, 200);
    assert.strictEqual(await mcpOptions.text(), "mcp:OPTIONS:/mcp");

    const authGet = await handle(new Request("http://localhost/api/auth/jwks"));
    assert.strictEqual(authGet.status, 200);
    assert.strictEqual(await authGet.text(), "auth:GET:/api/auth/jwks");

    const unmatchedDelete = await handle(
      new Request("http://localhost/api/telemetry", { method: "DELETE" }),
    );
    assert.isTrue(unmatchedDelete.status === 404 || unmatchedDelete.status === 405);
  }),
);
