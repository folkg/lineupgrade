import { cimd } from "@better-auth/cimd";
import { getCurrentAuthEndpointContext } from "@better-auth/core/context";
import type { DB } from "@better-auth/drizzle-adapter/relations-v2";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { mcp } from "@better-auth/mcp";
import { productName } from "@lineupgrade/brand/product";
import { getSessionCookie } from "better-auth/cookies";
import { betterAuth } from "better-auth/minimal";
import { emailOTP } from "better-auth/plugins/email-otp";
import { jwt } from "better-auth/plugins/jwt";
import { eq } from "drizzle-orm";
import {
  Cause,
  Config,
  ConfigProvider,
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import type { Scope } from "effect";
import { Array as EffectArray } from "effect";
import { Digest } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { appEnvironmentConfig } from "#config/AppEnvironment.ts";
import { AuthenticationInvalidResponse, AuthenticationUnavailable } from "#contexts/auth/Auth.ts";
import type { AuthenticationSession, AccessTokenResolution } from "#contexts/auth/Auth.ts";
import {
  acceptedScopeNames,
  AuthorizationScopes,
  currentScopeName,
  OnboardingScopes,
} from "#contexts/auth/AuthorizationScopes.ts";
import type { AuthorizationScope } from "#contexts/auth/AuthorizationScopes.ts";
import { signInCodeOriginAllowed } from "#contexts/auth/SignInCodeQuotaKey.ts";
import { UserId } from "#contexts/auth/User.ts";
import { EmailDelivery } from "#email/EmailDelivery.ts";
import type { EmailDeliveryFailed, EmailMessage } from "#email/EmailDelivery.ts";
import { unapprovedRegistrationLimit } from "#retention/RetentionPolicy.ts";
import { BackgroundWork } from "#runtime/BackgroundWork.ts";
import { PublicInternet, PublicInternetUnavailable } from "#runtime/PublicInternet.ts";

import { AuthDatabase } from "./AuthDatabase.ts";
import * as authSchema from "./AuthTables.ts";
import { user as authUser } from "./AuthTables.ts";
import { OAuthClientRepository } from "./OAuthClientRepository.ts";
import * as oauthSchema from "./OAuthTables.ts";
import { oauthClient, oauthRefreshToken } from "./OAuthTables.ts";
import { SignInCodeQuotaRepository } from "./SignInCodeQuotaRepository.ts";

export class BetterAuthAdapter extends Context.Service<BetterAuthAdapter>()(
  "@lineupgrade/backend/contexts/auth/internal/BetterAuthAdapter",
  {
    make: Effect.gen(function* () {
      const database = yield* AuthDatabase;
      const digest = yield* Digest.Digest;
      const background = yield* BackgroundWork;
      const internet = yield* PublicInternet;
      const emailDelivery = yield* EmailDelivery;
      const quota = yield* SignInCodeQuotaRepository;
      const oauthClients = yield* OAuthClientRepository;
      const baseUrl = yield* authBaseUrlConfig;
      const secret = yield* authSecretConfig;
      const environment = yield* appEnvironmentConfig;
      const clientAddress = yield* clientAddressConfig;
      const google = yield* googleConfig;
      const scopes = yield* AuthorizationScopes;
      const onboardingScopes = yield* OnboardingScopes;
      const advertisedScopeNames = EffectArray.map(scopes, (scope) => scope.name);
      const acceptedNames = acceptedScopeNames(scopes);
      const currentScope = (name: string): string => {
        const target = currentScopeName(name);
        return target !== name && advertisedScopeNames.includes(target) ? target : name;
      };
      const oauthResource = new URL("/mcp", baseUrl).href;
      const authorizePath = new URL("/api/auth/oauth2/authorize", baseUrl).pathname;
      const tokenPath = new URL("/api/auth/oauth2/token", baseUrl).pathname;
      const registrationPath = new URL("/api/auth/oauth2/register", baseUrl).pathname;

      const rateLimitEnabled = environment !== "development";

      const requestedCodes = new WeakMap<Request, SignInCode>();
      const metadataRequests = new WeakMap<Request, (request: Request) => Promise<Response>>();
      const authOptions: AuthFactoryOptions = {
        database,

        fetchMetadata: (input, init) => {
          const request = getCurrentAuthEndpointContext().request;
          const run = request === undefined ? undefined : metadataRequests.get(request);
          if (run === undefined) {
            return Promise.reject(
              new Error("Client metadata requires an active authentication request"),
            );
          }
          return run(new Request(input, { ...init, redirect: "manual" }));
        },
        baseUrl: baseUrl.href,
        oauthResource,
        scopes,
        acceptedScopeNames: acceptedNames,
        secret: Redacted.value(secret),
        rateLimitEnabled,
        clientAddress,
        google: Option.getOrUndefined(google),
        runInBackground: background.extend,
        requestSignInCode: (request, code) => requestedCodes.set(request, code),
      };
      const loadAuth = yield* Effect.cached(initializeAuth(authOptions));
      const ensureDynamicRegistrationsWidened = yield* Effect.cached(
        oauthClients.widenDynamicRegistrations(scopes),
      );

      const runAuthHandler = Effect.fnUntraced(function* (request: Request) {
        const auth = yield* loadAuth;
        if (new URL(request.url).pathname === authorizePath) {
          yield* ensureDynamicRegistrationsWidened;
        }
        const yielded1 = yield* Effect.context<Scope.Scope>();
        const run = Effect.runPromiseWith(yielded1);
        metadataRequests.set(request, (metadata) => clientMetadataRequest(run, internet, metadata));
        return yield* Effect.tryPromise({
          try: () => auth.handler(request),
          catch: (cause) => AuthenticationUnavailable.make({ cause }),
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              metadataRequests.delete(request);
            }),
          ),
        );
      }, Effect.scoped);

      const refuseExcessCodes = Effect.fn("AuthService.refuseExcessCodes")(function* (
        request: Request,
      ) {
        const body = yield* Effect.tryPromise({
          try: () => request.clone().json(),
          catch: () => "unreadable" as const,
        }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(SignInCodeRequestBody)), Effect.option);
        if (Option.isNone(body)) {
          return undefined;
        }
        if (!signInCodeOriginAllowed(request.headers.get("origin"), new URL(baseUrl).origin)) {
          return undefined;
        }
        const decision = yield* quota.consume(body.value.email, signInCodesPerAddress);
        if (decision.allowed) {
          return undefined;
        }
        yield* Effect.annotateCurrentSpan("auth.sign_in_code.outcome", "address_limited");
        return tooManyCodesResponse(decision.retryAfter);
      });

      const deliverSignInCode = (
        code: SignInCode,
        response: Response,
      ): Effect.Effect<Response, never, never> =>
        emailDelivery.send(signInCodeEmail(code)).pipe(
          Effect.tap(() => Effect.annotateCurrentSpan("auth.sign_in_code.outcome", "sent")),
          Effect.as(response),
          Effect.catchTag("EmailDeliveryFailed", (failure) =>
            Effect.annotateCurrentSpan({
              "auth.sign_in_code.outcome": `delivery_${failure.reason}`,
              ...(failure.detail === undefined
                ? {}
                : { "auth.sign_in_code.detail": failure.detail }),
            }).pipe(Effect.as(deliveryFailedResponse(failure))),
          ),
        );

      const refuseExcessRegistrations = Effect.fn("AuthService.refuseExcessRegistrations")(
        function* (request: Request) {
          if (request.method !== "POST" || new URL(request.url).pathname !== registrationPath) {
            return undefined;
          }
          const yielded2 = yield* DateTime.now;
          const live = yield* oauthClients.liveUnapprovedCount(yielded2);
          if (live < unapprovedRegistrationLimit) {
            return undefined;
          }
          yield* Effect.annotateCurrentSpan(
            "auth.client_registration.outcome",
            "registration_limit",
          );
          return registrationLimitResponse();
        },
      );

      const handle = Effect.fn("AuthService.handle")(function* (request: Request) {
        if (rateLimitEnabled && isSignInCodeRequest(request)) {
          const refusal = yield* refuseExcessCodes(request);
          if (refusal !== undefined) {
            return refusal;
          }
        }

        const registrationRefusal = yield* refuseExcessRegistrations(request);
        if (registrationRefusal !== undefined) {
          return registrationRefusal;
        }

        const exchange = yield* defaultTokenExchangeResource(request, tokenPath, oauthResource);
        const exchangeFacts = yield* describeTokenExchange(exchange, tokenPath, database, digest);
        const response = yield* runAuthHandler(exchange);
        yield* annotateTokenExchange(exchangeFacts, response);

        const code = requestedCodes.get(request);
        if (code === undefined) {
          return response;
        }
        requestedCodes.delete(request);
        return yield* deliverSignInCode(code, response);
      });

      const getSession = Effect.fn("AuthService.getSession")(function* (headers: Headers) {
        if (getSessionCookie(headers) === null) {
          return undefined;
        }
        const auth = yield* loadAuth;
        return yield* Effect.tryPromise({
          try: () => auth.api.getSession({ headers }),
          catch: (cause) => AuthenticationUnavailable.make({ cause }),
        }).pipe(
          Effect.flatMap((session) => {
            if (session === null) {
              return Effect.void.pipe(Effect.as(undefined));
            }

            return Schema.decodeEffect(BetterAuthSession)(session).pipe(
              Effect.mapError((cause) => AuthenticationInvalidResponse.make({ cause })),
            );
          }),
          Effect.map((session) =>
            session === undefined ? undefined : toAuthenticationSession(session),
          ),
        );
      });

      const resolveAccessToken = Effect.fn("AuthService.resolveAccessToken")(function* (
        token: string,
        requiredScopes: ReadonlyArray<string>,
        expectedClientId?: string,
      ): Effect.fn.Return<AccessTokenResolution, AuthenticationUnavailable> {
        const auth = yield* loadAuth;
        const verification = yield* Effect.tryPromise({
          try: () =>
            auth.api.verifyJWT({ body: { token, issuer: new URL("/api/auth", baseUrl).href } }),
          catch: (cause) => AuthenticationUnavailable.make({ cause }),
        }).pipe(Effect.map(Option.fromNullishOr));
        if (Option.isNone(verification)) {
          return {
            status: "invalid",
            ...(accessTokenIsExpired(token) ? { reason: "expired" as const } : {}),
          };
        }
        const claims = Schema.decodeUnknownOption(AccessTokenClaims)(verification.value.payload);
        if (
          Option.isNone(claims) ||
          claims.value.cnf !== undefined ||
          (expectedClientId !== undefined && claims.value.client_id !== expectedClientId)
        ) {
          const expired = accessTokenIsExpired(token);
          return {
            status: "invalid",
            ...(expired ? { reason: "expired" as const } : {}),
          };
        }
        const storedUser = yield* Effect.tryPromise({
          try: () =>
            database
              .select({ id: authUser.id })
              .from(authUser)
              .where(eq(authUser.id, claims.value.sub))
              .limit(1),
          catch: (cause) => AuthenticationUnavailable.make({ cause }),
        });
        if (storedUser.length === 0) {
          return { status: "invalid" };
        }
        const granted = EffectArray.map(
          EffectArray.filter(claims.value.scope.split(" "), Boolean),
          currentScope,
        );
        if (
          !EffectArray.every(EffectArray.map(requiredScopes, currentScope), (scope) =>
            granted.includes(scope),
          )
        ) {
          return { status: "insufficient_scope" };
        }
        const clientId = claims.value.client_id;
        const clientName =
          clientId === undefined
            ? undefined
            : ((yield* Effect.tryPromise({
                try: () =>
                  database
                    .select({ name: oauthClient.name })
                    .from(oauthClient)
                    .where(eq(oauthClient.clientId, clientId))
                    .limit(1),
                catch: (cause) => AuthenticationUnavailable.make({ cause }),
              }))[0]?.name ?? undefined);
        return {
          status: "authenticated",
          userId: claims.value.sub,
          accessTokenExpiresAt: DateTime.makeUnsafe(claims.value.exp * 1000),
          ...(clientId === undefined ? {} : { clientId }),
          ...(clientName === undefined ? {} : { clientName }),
        };
      });
      const getConsentRequest = Effect.fn("AuthService.getConsentRequest")(function* (
        headers: Headers,
        query: string,
      ) {
        const params = new URLSearchParams(query);
        const clientId = params.get("client_id");
        const signature = params.get("sig");
        if (clientId === null || clientId === "" || signature === null || signature === "") {
          return { status: "invalid" } as const;
        }
        const metadataHost = URL.canParse(clientId) ? clientMetadataHost(clientId) : undefined;
        if (metadataHost === undefined && !OpaqueClientId.test(clientId)) {
          return { status: "invalid" } as const;
        }

        const requestHeaders = new Headers(headers);

        requestHeaders.delete("cookie");
        requestHeaders.set("content-type", "application/json");
        const body = yield* Schema.encodeEffect(ConsentLookup)({
          client_id: clientId,
          oauth_query: query,
        }).pipe(Effect.mapError((cause) => AuthenticationUnavailable.make({ cause })));
        const response = yield* runAuthHandler(
          new Request(new URL("/api/auth/oauth2/public-client-prelogin", baseUrl), {
            method: "POST",
            headers: requestHeaders,
            body,
          }),
        );
        if (response.status >= 500) {
          return yield* AuthenticationUnavailable.make({
            cause: new Error("Consent request unavailable"),
          });
        }
        if (!response.ok) {
          return { status: "invalid" } as const;
        }
        const client = yield* Effect.tryPromise({
          try: () => response.json(),
          catch: (cause) => AuthenticationUnavailable.make({ cause }),
        }).pipe(
          Effect.flatMap(
            Schema.decodeUnknownEffect(
              Schema.Struct({
                client_id: Schema.String,
                client_name: Schema.optional(Schema.String),
              }),
            ),
          ),
          Effect.mapError((cause) => AuthenticationInvalidResponse.make({ cause })),
        );
        const requested = new Set(
          EffectArray.map(
            EffectArray.filter((params.get("scope") ?? "").split(" "), Boolean),
            currentScope,
          ),
        );
        if (
          EffectArray.some(
            [...requested],
            (name) => !EffectArray.some(scopes, (scope) => scope.name === name),
          )
        ) {
          return { status: "invalid" } as const;
        }
        return {
          status: "valid",
          client: {
            id: client.client_id,
            name: client.client_name ?? null,
            host: metadataHost ?? "an unverified client",
          },
          scopes: EffectArray.filter(scopes, (scope) => requested.has(scope.name)),
        } as const;
      });
      const consent = Effect.fn("AuthService.consent")(function* (
        headers: Headers,
        query: string,
        accept: boolean,
      ) {
        const body = yield* Schema.encodeEffect(ConsentDecision)({
          accept,
          oauth_query: query,
        }).pipe(Effect.mapError((cause) => AuthenticationUnavailable.make({ cause })));
        const consentHeaders = new Headers(headers);
        consentHeaders.set("content-type", "application/json");
        consentHeaders.set("accept", "application/json");

        const response = yield* runAuthHandler(
          new Request(new URL("/api/auth/oauth2/consent", baseUrl), {
            method: "POST",
            headers: consentHeaders,
            body,
          }),
        );
        if (!response.ok) {
          return yield* AuthenticationUnavailable.make({
            cause: new Error("Consent was not confirmed"),
          });
        }
        const result = yield* Effect.tryPromise({
          try: () => response.json(),
          catch: (cause) => AuthenticationUnavailable.make({ cause }),
        }).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ConsentRedirect)),
          Effect.mapError((cause) => AuthenticationUnavailable.make({ cause })),
        );
        return result.url;
      });

      return {
        signInMethods: { google: Option.isSome(google) },
        oauthResource,
        onboardingScopes,
        accessTokenLifetime,
        handle,
        getSession,
        resolveAccessToken,
        getConsentRequest,
        consent,
      } as const;
    }),
  },
) {
  static readonly layer = Layer.effect(this)(this.make);
}

function initializeAuth(
  options: AuthFactoryOptions,
): Effect.Effect<ApplicationAuth, AuthenticationUnavailable> {
  return Effect.gen(function* () {
    const auth = createAuth(options);

    yield* Effect.tryPromise({
      try: () => auth.$context,
      catch: (cause) => AuthenticationUnavailable.make({ cause }),
    });
    return auth;
  }).pipe(
    Effect.tapError((error) =>
      Schema.is(ResourceSeedConflict)(error.cause)
        ? Effect.annotateCurrentSpan("auth.initialization.seed_conflict", true)
        : Effect.void,
    ),
    Effect.retry({ times: 1, while: (error) => Schema.is(ResourceSeedConflict)(error.cause) }),
  );
}

function clientMetadataRequest(
  run: <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Promise<A>,
  internet: PublicInternet["Service"],
  request: Request,
): Promise<Response> {
  return run(Effect.exit(internet.request(request))).then((exit) => {
    if (Exit.isSuccess(exit)) {
      return exit.value;
    }
    const failure = Cause.squash(exit.cause);
    throw Schema.is(PublicInternetUnavailable)(failure) && failure.reason === "blocked_redirect"
      ? ClientMetadataRedirectRefused.make({})
      : failure;
  });
}

class ClientMetadataRedirectRefused extends Schema.TaggedError<
  ClientMetadataRedirectRefused,
  { readonly brand: unique symbol }
>()("ClientMetadataRedirectRefused", {}) {}

function defaultTokenExchangeResource(
  request: Request,
  tokenPath: string,
  resource: string,
): Effect.Effect<Request> {
  return Effect.gen(function* () {
    if (!isFormPost(request, tokenPath)) {
      return request;
    }
    const form = yield* readForm(request);
    if (Option.isNone(form)) {
      return request;
    }
    const params = new URLSearchParams(form.value);
    const grantType = params.get("grant_type");
    if (grantType !== "authorization_code" && grantType !== "refresh_token") {
      return request;
    }
    if ((params.get("resource") ?? "") !== "") {
      return request;
    }

    params.set("resource", resource);
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    return new Request(request.url, { method: "POST", headers, body: params });
  });
}

function describeTokenExchange(
  request: Request,
  tokenPath: string,
  database: AuthDatabase["Service"],
  digest: Digest.Digest["Service"],
): Effect.Effect<TokenExchangeFacts> {
  return Effect.gen(function* () {
    const notATokenExchange: TokenExchangeFacts = {
      grantType: "unknown",
      clientId: "unknown",
      refreshToken: undefined,
    };
    if (!isFormPost(request, tokenPath)) {
      return notATokenExchange;
    }
    const form = yield* readForm(request);
    if (Option.isNone(form)) {
      return notATokenExchange;
    }
    const params = new URLSearchParams(form.value);
    const grantType = params.get("grant_type");
    const facts: Pick<TokenExchangeFacts, "grantType" | "clientId"> = {
      grantType:
        grantType === "authorization_code" || grantType === "refresh_token" ? grantType : "unknown",
      clientId: tokenExchangeClientId(request.headers, params) ?? "unknown",
    };
    if (grantType !== "refresh_token") {
      return { ...facts, refreshToken: undefined };
    }
    const presented = params.get("refresh_token");
    return {
      ...facts,
      refreshToken:
        presented === null || presented === ""
          ? "absent"
          : yield* describeRefreshToken(database, digest, presented),
    };
  });
}

function describeRefreshToken(
  database: AuthDatabase["Service"],
  digest: Digest.Digest["Service"],
  presented: string,
): Effect.Effect<RefreshTokenPresentation | "missing" | "unavailable"> {
  return Effect.gen(function* () {
    const now = DateTime.nowUnsafe().epochMilliseconds;
    const tokenHash = yield* providerRefreshTokenHash(digest, presented);
    const stored = yield* Effect.tryPromise({
      try: () =>
        database
          .select({
            id: oauthRefreshToken.id,
            revoked: oauthRefreshToken.revoked,
            rotatedAt: oauthRefreshToken.rotatedAt,
            rotationReplayExpiresAt: oauthRefreshToken.rotationReplayExpiresAt,
            rotationReplayResponse: oauthRefreshToken.rotationReplayResponse,
            expiresAt: oauthRefreshToken.expiresAt,
          })
          .from(oauthRefreshToken)
          .where(eq(oauthRefreshToken.token, tokenHash))
          .limit(1),
      catch: (cause) => AuthenticationUnavailable.make({ cause }),
    }).pipe(Effect.option);
    if (Option.isNone(stored)) {
      return "unavailable";
    }
    const row = stored.value[0];
    if (row === undefined) {
      return "missing";
    }
    return {
      id: row.id,
      state: row.revoked === null ? "active" : row.rotatedAt === null ? "revoked" : "rotated",
      reuseWindow:
        row.rotatedAt === null || row.rotationReplayExpiresAt === null
          ? "none"
          : row.rotationReplayExpiresAt.getTime() >= now
            ? "inside"
            : "outside",
      replayStored: row.rotationReplayResponse !== null,
      expired: row.expiresAt.getTime() < now,
    };
  });
}

function annotateTokenExchange(facts: TokenExchangeFacts, response: Response): Effect.Effect<void> {
  return Effect.gen(function* () {
    const refused = response.status >= 400 && response.status < 500;
    if (facts.grantType !== "refresh_token" && !refused) {
      return;
    }
    const error = refused ? yield* oauthErrorCode(response) : undefined;
    const presentation = facts.refreshToken;
    const refreshToken =
      presentation === undefined || presentation === "absent"
        ? { "oauth.refresh_token.state": presentation ?? "absent" }
        : presentation === "missing" || presentation === "unavailable"
          ? { "oauth.refresh_token.state": presentation }
          : {
              "oauth.refresh_token.id": presentation.id,
              "oauth.refresh_token.state": presentation.state,
              "oauth.refresh_token.reuse_window": presentation.reuseWindow,
              "oauth.refresh_token.replay_stored": presentation.replayStored,
              "oauth.refresh_token.expired": presentation.expired,
            };
    const outcome = refused
      ? "refused"
      : presentation !== undefined &&
          presentation !== "absent" &&
          presentation !== "missing" &&
          presentation !== "unavailable" &&
          presentation.state === "rotated"
        ? "replayed"
        : "issued";
    yield* Effect.annotateCurrentSpan({
      "oauth.grant_type": facts.grantType,
      "oauth.client_id": facts.clientId,
      "oauth.refresh_token_presented": presentation !== undefined && presentation !== "absent",
      ...refreshToken,
      ...(error === undefined ? {} : { "oauth.error": error }),
      "oauth.outcome": outcome,
    });
  });
}

function providerRefreshTokenHash(
  digest: Digest.Digest["Service"],
  token: string,
): Effect.Effect<string> {
  return digest.digest(Digest.sha256, new TextEncoder().encode(token)).pipe(
    Effect.orDie,
    Effect.map((bytes) => Base64Url.encode(bytes)),
  );
}

function accessTokenIsExpired(token: string): boolean {
  const payload = token.split(".")[1];
  if (payload === undefined || !/^[A-Za-z0-9_-]+$/u.test(payload)) {
    return false;
  }
  const padding = payload.length % 4 === 0 ? "" : "=".repeat(4 - (payload.length % 4));
  try {
    const decoded = Schema.decodeOption(EncodedAccessTokenExpiryJson)(
      new TextDecoder().decode(
        Uint8Array.from(
          atob(payload.replaceAll("-", "+").replaceAll("_", "/") + padding),
          (character) => character.charCodeAt(0),
        ),
      ),
    );
    return (
      Option.isSome(decoded) &&
      decoded.value.exp * 1000 <= DateTime.toEpochMillis(DateTime.nowUnsafe())
    );
  } catch {
    return false;
  }
}

function isFormPost(request: Request, path: string): boolean {
  const contentType = request.headers.get("content-type") ?? "";
  return (
    request.method === "POST" &&
    new URL(request.url).pathname === path &&
    contentType.split(";")[0]?.trim().toLowerCase() === "application/x-www-form-urlencoded"
  );
}

function readForm(request: Request): Effect.Effect<Option.Option<string>> {
  return Effect.tryPromise({
    try: () => request.clone().text(),
    catch: (cause) => AuthenticationUnavailable.make({ cause }),
  }).pipe(Effect.option);
}

function oauthErrorCode(response: Response): Effect.Effect<string | undefined> {
  return Effect.tryPromise({
    try: () => response.clone().json(),
    catch: (cause) => AuthenticationUnavailable.make({ cause }),
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(OAuthErrorBody)),
    Effect.map((body) => body.error),
    Effect.option,
    Effect.map(Option.getOrUndefined),
  );
}

function tokenExchangeClientId(headers: Headers, params: URLSearchParams): string | undefined {
  const presented = params.get("client_id");
  if (presented !== null && presented !== "") {
    return presented;
  }
  const authorization = headers.get("authorization");
  const encoded =
    authorization === null ? undefined : /^Basic ([^\s]+)$/iu.exec(authorization)?.[1];
  if (encoded === undefined) {
    return undefined;
  }
  try {
    const credential = atob(encoded);
    const separator = credential.indexOf(":");
    return separator <= 0 ? undefined : credential.slice(0, separator);
  } catch {
    return undefined;
  }
}

function createAuth(options: AuthFactoryOptions): ApplicationAuth {
  return betterAuth<ApplicationAuthOptions>({
    appName: productName,
    baseURL: options.baseUrl,
    secret: options.secret,
    database: drizzleAdapter(options.database, {
      provider: "pg",
      schema: { ...authSchema, ...oauthSchema },
    }),
    socialProviders:
      options.google === undefined
        ? {}
        : {
            google: {
              clientId: options.google.clientId,
              clientSecret: Redacted.value(options.google.clientSecret),

              prompt: "select_account",
            },
          },
    account: {
      accountLinking: { enabled: true },
    },
    plugins: [
      jwt({
        jwt: {
          issuer: new URL("/api/auth", options.baseUrl).href,
          audience: options.oauthResource,
        },
        disableSettingJwtHeader: true,
      }),
      mcp({
        loginPage: "/auth",
        consentPage: "/consent",
        resource: options.oauthResource,
        resourceSeedMode: "insertOnly",
        scopes: [...options.acceptedScopeNames],
        clientRegistrationDefaultScopes: EffectArray.map(options.scopes, (scope) => scope.name),
        clientRegistrationAllowedScopes: [...options.acceptedScopeNames],
        advertisedMetadata: {
          scopes_supported: EffectArray.map(options.scopes, (scope) => scope.name),
        },
        grantTypes: ["authorization_code", "refresh_token"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        allowPublicClientPrelogin: true,
        accessTokenExpiresIn:
          Duration.toSeconds(accessTokenLifetime) + Duration.toSeconds(accessTokenExpiryGrace),
        refreshTokenExpiresIn: Duration.toSeconds(refreshTokenLifetime),
        refreshTokenReuseInterval: Duration.toSeconds(refreshTokenReuseWindow),
      }),
      cimd({
        metadataProfile: "mcp-2026-07-28",
        fetchClientMetadataResource: options.fetchMetadata,
      }),
      emailOTP({
        otpLength: 6,
        expiresIn: Duration.toSeconds(signInCodeLifetime),
        allowedAttempts: 3,

        storeOTP: "hashed",

        rateLimit: { window: 60, max: 3 },
        sendVerificationOTP: ({ email, otp, type }, context) => {
          if (type !== "sign-in") {
            return Promise.resolve();
          }
          const request = context?.request;
          if (request === undefined) {
            return Promise.reject(new Error("Sign-in codes are requested only over HTTP"));
          }
          options.requestSignInCode(request, { email, code: otp });
          return Promise.resolve();
        },
      }),
    ],

    disabledPaths: [
      "/email-otp/check-verification-otp",
      "/email-otp/verify-email",
      "/email-otp/request-password-reset",
      "/email-otp/reset-password",
      "/forget-password/email-otp",
      "/email-otp/request-email-change",
      "/email-otp/change-email",
    ],
    session: {
      cookieCache: { enabled: false },
      updateAge: Duration.toSeconds(sessionRefreshWindow),
    },

    rateLimit: { enabled: options.rateLimitEnabled, storage: "database" },
    advanced: {
      ipAddress: options.clientAddress,
      backgroundTasks: { handler: options.runInBackground },
    },
  });
}

function signInCodeEmail(code: SignInCode): EmailMessage {
  const minutes = Duration.toMinutes(signInCodeLifetime);
  return {
    to: code.email,
    subject: `${code.code} is your ${productName} verification code`,
    text: EffectArray.join(
      [
        `Your ${productName} verification code:`,
        "",
        code.code,
        "",
        `Enter this one-time code where you asked to sign in. It works once and expires in ${minutes} minutes.`,
        "",
        "If you didn't ask for this code, you can ignore this email. Nobody can sign in without it.",
      ],
      "\n",
    ),
    html: [
      `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.5;color:#111827;max-width:480px;">`,
      `<p style="margin:0 0 12px;">Your ${productName} verification code:</p>`,
      `<p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:0.18em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${code.code}</p>`,
      `<p style="margin:0 0 12px;color:#4b5563;">Enter this one-time code where you asked to sign in. It works once and expires in ${minutes} minutes.</p>`,
      `<p style="margin:0;color:#6b7280;font-size:13px;">If you didn't ask for this code, you can ignore this email. Nobody can sign in without it.</p>`,
      `</div>`,
    ].join(""),
    purpose: "auth.sign_in_code",
  };
}

function isSignInCodeRequest(request: Request): boolean {
  return (
    request.method === "POST" &&
    new URL(request.url).pathname.endsWith("/email-otp/send-verification-otp")
  );
}

function registrationLimitResponse(): Response {
  return Response.json(
    {
      error: "temporarily_unavailable",
      error_description: `Client registration is at its limit of ${String(
        unapprovedRegistrationLimit,
      )} registrations waiting for authorization. Try again later.`,
    },
    { status: 429, headers: { "retry-after": "3600" } },
  );
}

function tooManyCodesResponse(retryAfter: Duration.Duration): Response {
  return Response.json(
    { code: "TOO_MANY_CODES", message: "Too many sign-in codes were requested for this address." },
    {
      status: 429,
      headers: { "X-Retry-After": String(Math.ceil(Duration.toSeconds(retryAfter))) },
    },
  );
}

function deliveryFailedResponse(failure: EmailDeliveryFailed): Response {
  return failure.recipientPolicy === true
    ? Response.json(
        {
          code: "EMAIL_RECIPIENT_NOT_ALLOWED",
          message: "The mail sender is not allowed to reach this address.",
        },
        { status: 422 },
      )
    : failure.reason === "rejected"
      ? Response.json(
          {
            code: "EMAIL_REJECTED",
            message: "The sign-in code could not be sent to this address.",
          },
          { status: 422 },
        )
      : Response.json(
          { code: "EMAIL_UNAVAILABLE", message: "The sign-in code could not be sent." },
          { status: 503 },
        );
}

function toAuthenticationSession(session: BetterAuthSessionValue): AuthenticationSession {
  return {
    session: {
      id: session.session.id,
    },
    user: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
    },
  };
}

const signInCodeLifetime = Duration.minutes(10);

const accessTokenLifetime = Duration.days(7);

const accessTokenExpiryGrace = Duration.seconds(60);

const sessionRefreshWindow = Duration.minutes(5);

const refreshTokenLifetime = Duration.days(30);

const refreshTokenReuseWindow = Duration.minutes(5);

const signInCodesPerAddress = { window: Duration.hours(1), max: 5 };

const SignInCodeRequestBody = Schema.Struct({ email: Schema.String });

const AuthBaseUrl = Schema.URL.pipe(
  Schema.check(
    Schema.makeFilter(
      (url: URL) =>
        url.protocol === "http:" ||
        url.protocol === "https:" ||
        "BETTER_AUTH_URL must use HTTP or HTTPS",
    ),
  ),
);

const AuthSecret = Schema.String.pipe(
  Schema.check(Schema.isMinLength(32)),
  Schema.brand("AuthSecret"),
);

const authBaseUrlConfig = Config.URL("BETTER_AUTH_URL").pipe(
  Config.mapEffect((url) =>
    Schema.decodeEffect(AuthBaseUrl)(url).pipe(
      Effect.mapError((error) => new Config.ConfigError(error)),
    ),
  ),
);

const authSecretConfig = Config.Redacted("BETTER_AUTH_SECRET").pipe(
  Config.mapEffect((value) =>
    Schema.decodeEffect(AuthSecret)(Redacted.value(value)).pipe(
      Effect.mapBoth({
        onFailure: (error) => new Config.ConfigError(error),
        onSuccess: (secret) => Redacted.make(secret),
      }),
    ),
  ),
);

const googleConfig = Config.all({
  clientId: Config.option(Config.String("GOOGLE_CLIENT_ID")),
  clientSecret: Config.option(Config.Redacted("GOOGLE_CLIENT_SECRET")),
}).pipe(
  Config.mapEffect(({ clientId, clientSecret }) => {
    if (Option.isSome(clientId) && Option.isSome(clientSecret)) {
      return Effect.succeedSome({
        clientId: clientId.value,
        clientSecret: clientSecret.value,
      });
    }
    if (Option.isNone(clientId) && Option.isNone(clientSecret)) {
      return Effect.succeedNone;
    }
    return Effect.fail(
      new Config.ConfigError(
        new ConfigProvider.SourceError({
          message: "Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither",
        }),
      ),
    );
  }),
);

const clientAddressConfig = Config.all({
  environment: appEnvironmentConfig,
  headers: Config.option(Config.String("AUTH_CLIENT_IP_HEADERS")),
  trustedProxies: Config.option(Config.String("AUTH_TRUSTED_PROXIES")),
}).pipe(
  Config.mapEffect(({ environment, headers, trustedProxies }) => {
    const ipAddressHeaders = Option.map(headers, splitList).pipe(Option.filter(isNonEmpty));
    if (environment === "production" && Option.isNone(ipAddressHeaders)) {
      return Effect.fail(
        new Config.ConfigError(
          new ConfigProvider.SourceError({
            message:
              "AUTH_CLIENT_IP_HEADERS is required in production, for example cf-connecting-ip, x-real-ip, or x-forwarded-for",
          }),
        ),
      );
    }
    return Effect.succeed({
      ipAddressHeaders: Option.getOrUndefined(ipAddressHeaders),
      trustedProxies: Option.getOrUndefined(Option.map(trustedProxies, splitList)),
    });
  }),
);

function splitList(value: string): Array<string> {
  return EffectArray.filter(
    EffectArray.map(value.split(","), (entry) => entry.trim()),
    (entry) => entry.length > 0,
  );
}

function isNonEmpty(values: ReadonlyArray<string>): boolean {
  return values.length > 0;
}

const BetterAuthSession = Schema.Struct({
  session: Schema.Struct({
    id: Schema.String,
  }),
  user: Schema.Struct({
    id: Schema.String,
    email: Schema.String,
    name: Schema.String,
  }),
});

const ResourceSeedConflict = Schema.Struct({
  cause: Schema.Union([
    Schema.Struct({
      code: Schema.Literal("23505"),
      constraint: Schema.Literal("oauth_resource_identifier_key"),
    }),
    Schema.Struct({
      code: Schema.Literal("23505"),
      constraint_name: Schema.Literal("oauth_resource_identifier_key"),
    }),
  ]),
});

const OpaqueClientId = /^[A-Za-z0-9._~-]{1,128}$/u;

function clientMetadataHost(clientId: string): string | undefined {
  const identifier = new URL(clientId);
  return identifier.protocol === "https:" &&
    identifier.username === "" &&
    identifier.password === ""
    ? identifier.host
    : undefined;
}

const ConsentLookup = Schema.fromJsonString(
  Schema.Struct({ client_id: Schema.String, oauth_query: Schema.String }),
);

const ConsentDecision = Schema.fromJsonString(
  Schema.Struct({ accept: Schema.Boolean, oauth_query: Schema.String }),
);

const ConsentRedirect = Schema.Struct({
  url: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
});

const EncodedAccessTokenExpiry = Schema.Struct({ exp: Schema.Finite });

const EncodedAccessTokenExpiryJson = Schema.fromJsonString(EncodedAccessTokenExpiry);

const AccessTokenClaims = Schema.Struct({
  sub: UserId,
  scope: Schema.String,
  exp: Schema.Finite,
  client_id: Schema.optional(Schema.String),
  cnf: Schema.optional(Schema.Unknown),
});

const OAuthErrorBody = Schema.Struct({ error: Schema.String });

type TokenExchangeFacts = {
  readonly grantType: "authorization_code" | "refresh_token" | "unknown";
  readonly clientId: string;
  readonly refreshToken:
    | RefreshTokenPresentation
    | "absent"
    | "missing"
    | "unavailable"
    | undefined;
};

type RefreshTokenPresentation = {
  readonly id: string;
  readonly state: "active" | "rotated" | "revoked";
  readonly reuseWindow: "inside" | "outside" | "none";
  readonly replayStored: boolean;
  readonly expired: boolean;
};

type ApplicationAuthOptions = import("better-auth").BetterAuthOptions & {
  plugins: [
    ReturnType<typeof jwt>,
    ReturnType<typeof mcp>,
    ReturnType<typeof cimd>,
    ReturnType<typeof emailOTP>,
  ];
};
type ApplicationAuth = ReturnType<typeof betterAuth<ApplicationAuthOptions>>;

type AuthFactoryOptions = {
  readonly fetchMetadata: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly database: DB;
  readonly baseUrl: string;
  readonly secret: string;
  readonly rateLimitEnabled: boolean;
  readonly clientAddress: ClientAddressOptions;
  readonly google: GoogleCredentials | undefined;
  readonly runInBackground: (promise: Promise<unknown>) => void;
  readonly requestSignInCode: (request: Request, code: SignInCode) => void;
  readonly oauthResource: string;
  readonly scopes: ReadonlyArray<AuthorizationScope>;
  readonly acceptedScopeNames: ReadonlyArray<string>;
};

type ClientAddressOptions = {
  readonly ipAddressHeaders: Array<string> | undefined;
  readonly trustedProxies: Array<string> | undefined;
};

type GoogleCredentials = {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
};

type SignInCode = {
  readonly email: string;
  readonly code: string;
};

type BetterAuthSessionValue = typeof BetterAuthSession.Type;
