import { assert, it } from "@effect/vitest";
import { AuthService } from "@lineupgrade/backend/auth/Auth";
import type { AuthenticationSession } from "@lineupgrade/backend/auth/Auth";
import { RequestContext, makeRequestContext } from "@lineupgrade/backend/runtime/RequestContext";
import { Duration, Effect, Layer, Ref } from "effect";

import { withAuthenticatedUser } from "./authenticatedUser";

it.effect("rejects an expired session before running the use case", () =>
  Effect.gen(function* () {
    const owners = yield* Ref.make<ReadonlyArray<string>>([]);
    const context = yield* makeRequestContext(
      new Request("http://localhost/connections", { headers: { "x-request-id": "test-entry" } }),
    );
    const authentication = authenticationLayer(undefined);

    const result = yield* withAuthenticatedUser((owner) =>
      Ref.update(owners, (values) => [...values, owner]).pipe(Effect.as("saved")),
    ).pipe(Effect.provide([authentication, Layer.succeed(RequestContext)(context)]));

    assert.deepStrictEqual(result, { type: "error", error: { type: "auth.required" } });
    const yielded1 = yield* Ref.get(owners);
    assert.deepStrictEqual(yielded1, []);
  }),
);

it.effect("runs the use case for the authenticated user", () =>
  Effect.gen(function* () {
    const owners = yield* Ref.make<ReadonlyArray<string>>([]);
    const context = yield* makeRequestContext(
      new Request("http://localhost/connections", { headers: { "x-request-id": "test-entry" } }),
    );
    const authentication = authenticationLayer({
      session: { id: "signed-in-session" },
      user: { id: "signed-in-user", email: "person@example.test", name: "Person" },
    });

    const result = yield* withAuthenticatedUser((owner, session) =>
      Ref.update(owners, (values) => [...values, `${owner}/${session}`]).pipe(Effect.as("saved")),
    ).pipe(Effect.provide([authentication, Layer.succeed(RequestContext)(context)]));

    assert.strictEqual(result, "saved");
    const yielded2 = yield* Ref.get(owners);
    assert.deepStrictEqual(yielded2, ["signed-in-user/signed-in-session"]);
  }),
);

function authenticationLayer(
  session: AuthenticationSession | undefined,
): Layer.Layer<AuthService, never, never> {
  return Layer.succeed(AuthService)(
    AuthService.of({
      signInMethods: { google: false },
      oauthResource: "https://example.com/mcp",
      onboardingScopes: [{ name: "connections:read", description: "Read connections." }],
      accessTokenLifetime: Duration.minutes(5),
      resolveAccessToken: () => Effect.succeed({ status: "invalid" as const }),
      getConsentRequest: () => Effect.succeed({ status: "invalid" as const }),
      consent: () => Effect.succeed("https://client.test/callback"),
      handle: () => Effect.succeed(new Response()),
      getSession: () => Effect.succeed(session),
    }),
  );
}
