import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/client";
import { emailOTPClient } from "better-auth/client/plugins";
import { Context, Effect, Layer } from "effect";

export function requireAuthSuccess(result: AuthClientResult): void {
  if (result.error !== null) {
    throw new AuthEndpointFailure(result.error);
  }
}

export class AuthEndpointFailure extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly retryAfter: string | undefined;

  constructor(error: AuthClientError, retryAfter?: string) {
    super(error.message ?? error.statusText);
    this.status = error.status;
    this.code = error.code;
    this.retryAfter = retryAfter;
  }
}

export function makeAuthClient(customFetchImpl?: typeof globalThis.fetch): ApplicationAuthClient {
  return createAuthClient({
    plugins: [emailOTPClient(), oauthProviderClient()],
    ...(customFetchImpl === undefined ? {} : { fetchOptions: { customFetchImpl } }),
  });
}

type ApplicationAuthClient = ReturnType<
  typeof createAuthClient<{
    plugins: [ReturnType<typeof emailOTPClient>, ReturnType<typeof oauthProviderClient>];
  }>
>;

type AuthClientResult = { readonly error: AuthClientError | null };
type AuthClientError = {
  readonly status: number;
  readonly statusText: string;
  readonly code?: string | undefined;
  readonly message?: string | undefined;
};

export interface AuthClientShape {
  readonly sendEmailOtp: (email: string) => Effect.Effect<void, AuthEndpointFailure | Error>;
  readonly signInEmailOtp: (input: {
    readonly email: string;
    readonly code: string;
  }) => Effect.Effect<"redirecting" | "signed_in", AuthEndpointFailure | Error>;
  readonly signInGoogle: (input: {
    readonly returnTo: string;
    readonly errorReturnTo: string;
  }) => Effect.Effect<void, AuthEndpointFailure | Error>;
  readonly signOut: () => Effect.Effect<void, AuthEndpointFailure | Error>;
}

const makeLiveAuthClient = (client: ApplicationAuthClient): AuthClientShape => ({
  sendEmailOtp: (email) =>
    Effect.tryPromise({
      try: async () => {
        let retryAfter: string | undefined;
        const result = await client.emailOtp.sendVerificationOtp(
          { email, type: "sign-in" },
          {
            onError: (context) => {
              const header = context.response.headers.get("X-Retry-After");
              if (header !== null) {
                retryAfter = header;
              }
            },
          },
        );
        if (result.error !== null) {
          throw new AuthEndpointFailure(result.error, retryAfter);
        }
      },
      catch: toAuthClientError,
    }),
  signInEmailOtp: (input) =>
    Effect.tryPromise({
      try: async () => {
        const result = await client.signIn.emailOtp({ email: input.email, otp: input.code });
        requireAuthSuccess(result);
        return result.data !== null && "redirect" in result.data && result.data.redirect === true
          ? ("redirecting" as const)
          : ("signed_in" as const);
      },
      catch: toAuthClientError,
    }),
  signInGoogle: (input) =>
    Effect.tryPromise({
      try: async () => {
        const result = await client.signIn.social({
          provider: "google",
          callbackURL: input.returnTo,
          errorCallbackURL: input.errorReturnTo,
        });
        requireAuthSuccess(result);
      },
      catch: toAuthClientError,
    }),
  signOut: () =>
    Effect.tryPromise({
      try: async () => {
        const result = await client.signOut();
        requireAuthSuccess(result);
      },
      catch: toAuthClientError,
    }),
});

function toAuthClientError(error: unknown): AuthEndpointFailure | Error {
  if (error instanceof AuthEndpointFailure) {
    return error;
  }
  return error instanceof Error ? error : new Error(String(error));
}

export class AuthClient extends Context.Service<AuthClient, AuthClientShape>()(
  "@lineupgrade/web/ui/session/AuthClient",
) {
  static readonly layerLive: Layer.Layer<AuthClient> = Layer.sync(AuthClient, () =>
    makeLiveAuthClient(makeAuthClient()),
  );

  static readonly layerTest = (overrides: Partial<AuthClientShape> = {}): Layer.Layer<AuthClient> =>
    Layer.succeed(AuthClient, {
      sendEmailOtp: overrides.sendEmailOtp ?? (() => Effect.void),
      signInEmailOtp: overrides.signInEmailOtp ?? (() => Effect.succeed("signed_in")),
      signInGoogle: overrides.signInGoogle ?? (() => Effect.void),
      signOut: overrides.signOut ?? (() => Effect.void),
    });
}
