import { Clock, Effect, Option, Schema } from "effect";
import { String as EffectString } from "effect";
import { HttpClient } from "effect/http";

const googleJwksUrl = "https://www.googleapis.com/oauth2/v3/certs";
const defaultJwksTtlMillis = 5 * 60_000;
const nbfClockSkewSeconds = 60;

const OidcHeaderSchema = Schema.Struct({
  alg: Schema.String,
  kid: Schema.NonEmptyString,
});

const OidcPayloadSchema = Schema.Struct({
  iss: Schema.String,
  aud: Schema.String,
  exp: Schema.Finite,
  nbf: Schema.optional(Schema.Finite),
  email: Schema.optional(Schema.String),
  email_verified: Schema.optional(Schema.Boolean),
});

const GoogleJwkSchema = Schema.Struct({
  kid: Schema.optional(Schema.String),
  kty: Schema.String,
  alg: Schema.optional(Schema.String),
  n: Schema.optional(Schema.String),
  e: Schema.optional(Schema.String),
  use: Schema.optional(Schema.String),
  ext: Schema.optional(Schema.Boolean),
});
export type GoogleJwk = typeof GoogleJwkSchema.Type;

const GoogleJwksResponseSchema = Schema.Struct({
  keys: Schema.Array(GoogleJwkSchema),
});

export type LoadedGoogleJwks = {
  readonly keys: ReadonlyArray<GoogleJwk>;
  readonly maxAgeMillis?: number;
};

type GoogleOidcResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 401 | 403; readonly reason: string };

type GoogleOidcInput = {
  readonly authorizationHeader: string | null;
  readonly expectedAudience: string;
  readonly expectedEmail: string;
};

type CachedJwks = {
  readonly keys: ReadonlyArray<GoogleJwk>;
  readonly expiresAtMillis: number;
};

export class GoogleOidcJwksError extends Schema.TaggedError<
  GoogleOidcJwksError,
  { readonly brand: unique symbol }
>()("GoogleOidcJwksError", {
  cause: Schema.Unknown,
}) {}

class GoogleOidcCryptoError extends Schema.TaggedError<
  GoogleOidcCryptoError,
  { readonly brand: unique symbol }
>()("GoogleOidcCryptoError", {
  cause: Schema.Unknown,
}) {}

export function createGoogleOidcVerifier(options: {
  readonly loadJwks: () => Effect.Effect<LoadedGoogleJwks, GoogleOidcJwksError>;
}): (input: GoogleOidcInput) => Effect.Effect<GoogleOidcResult>;
export function createGoogleOidcVerifier(options?: {
  readonly loadJwks?: () => Effect.Effect<LoadedGoogleJwks, GoogleOidcJwksError>;
}): (input: GoogleOidcInput) => Effect.Effect<GoogleOidcResult, never, HttpClient.HttpClient>;
export function createGoogleOidcVerifier(options?: {
  readonly loadJwks?: () => Effect.Effect<LoadedGoogleJwks, GoogleOidcJwksError>;
}): (input: GoogleOidcInput) => Effect.Effect<GoogleOidcResult, never, HttpClient.HttpClient> {
  const loadJwks: () => Effect.Effect<
    LoadedGoogleJwks,
    GoogleOidcJwksError,
    HttpClient.HttpClient
  > = options?.loadJwks ?? fetchGoogleJwks;
  let cache: CachedJwks | undefined;

  const findKey = (
    kid: string,
    nowMillis: number,
  ): Effect.Effect<GoogleJwk | undefined, GoogleOidcJwksError, HttpClient.HttpClient> =>
    Effect.gen(function* () {
      if (cache !== undefined && cache.expiresAtMillis > nowMillis) {
        const hit = findKeyById(cache.keys, kid);
        if (hit !== undefined) {
          return hit;
        }
      }
      const loaded = yield* loadJwks();
      const ttl = loaded.maxAgeMillis ?? defaultJwksTtlMillis;
      cache = { keys: loaded.keys, expiresAtMillis: nowMillis + ttl };
      return findKeyById(loaded.keys, kid);
    });

  return (input: GoogleOidcInput): Effect.Effect<GoogleOidcResult, never, HttpClient.HttpClient> =>
    Effect.gen(function* () {
      const token = parseBearerToken(input.authorizationHeader);
      if (token === undefined) {
        return { ok: false, status: 401, reason: "missing_token" } as const;
      }
      const segments = EffectString.split(token, ".");
      const headerSegment = segments[0];
      const payloadSegment = segments[1];
      const signatureSegment = segments[2];
      if (segments.length !== 3 || payloadSegment === undefined || signatureSegment === undefined) {
        return { ok: false, status: 403, reason: "malformed_jwt" } as const;
      }

      const headerJson = decodeSegmentText(headerSegment);
      const payloadJson = decodeSegmentText(payloadSegment);
      const signatureBytes = decodeBase64UrlBytes(signatureSegment);
      if (headerJson === undefined || payloadJson === undefined || signatureBytes === undefined) {
        return { ok: false, status: 403, reason: "invalid_encoding" } as const;
      }

      const headerResult = yield* Effect.result(
        Schema.decodeEffect(Schema.fromJsonString(OidcHeaderSchema))(headerJson),
      );
      if (headerResult._tag === "Failure") {
        return { ok: false, status: 403, reason: "invalid_header" } as const;
      }
      const header = headerResult.success;
      if (header.alg !== "RS256") {
        return { ok: false, status: 403, reason: "unsupported_algorithm" } as const;
      }

      const payloadResult = yield* Effect.result(
        Schema.decodeEffect(Schema.fromJsonString(OidcPayloadSchema))(payloadJson),
      );
      if (payloadResult._tag === "Failure") {
        return { ok: false, status: 403, reason: "invalid_payload" } as const;
      }
      const payload = payloadResult.success;

      if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") {
        return { ok: false, status: 403, reason: "invalid_issuer" } as const;
      }
      if (payload.aud !== input.expectedAudience) {
        return { ok: false, status: 403, reason: "invalid_audience" } as const;
      }
      if (payload.email !== input.expectedEmail || payload.email_verified !== true) {
        return { ok: false, status: 403, reason: "invalid_email" } as const;
      }

      const nowMillis = yield* Clock.currentTimeMillis;
      const nowSeconds = Math.floor(nowMillis / 1000);
      if (nowSeconds >= payload.exp) {
        return { ok: false, status: 403, reason: "token_expired" } as const;
      }
      if (payload.nbf !== undefined && payload.nbf > nowSeconds + nbfClockSkewSeconds) {
        return { ok: false, status: 403, reason: "token_not_active" } as const;
      }

      const keyResult = yield* Effect.result(findKey(header.kid, nowMillis));
      if (keyResult._tag === "Failure") {
        return { ok: false, status: 403, reason: "jwks_unavailable" } as const;
      }
      const jwk = keyResult.success;
      if (jwk === undefined || jwk.kty !== "RSA" || jwk.n === undefined || jwk.e === undefined) {
        return { ok: false, status: 403, reason: "unknown_key" } as const;
      }

      const verified = yield* Effect.result(
        verifyRs256Signature(jwk, `${headerSegment}.${payloadSegment}`, signatureBytes),
      );
      if (verified._tag === "Failure" || !verified.success) {
        return { ok: false, status: 403, reason: "invalid_signature" } as const;
      }
      return { ok: true } as const;
    });
}

function fetchGoogleJwks(): Effect.Effect<
  LoadedGoogleJwks,
  GoogleOidcJwksError,
  HttpClient.HttpClient
> {
  return Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.get(googleJwksUrl);
    if (response.status < 200 || response.status >= 300) {
      return yield* GoogleOidcJwksError.make({
        cause: { status: response.status },
      });
    }
    const text = yield* response.text;
    const parsed = yield* Schema.decodeEffect(Schema.fromJsonString(GoogleJwksResponseSchema))(
      text,
    );
    const maxAgeMillis = parseMaxAgeMillis(response.headers["cache-control"] ?? null);
    return maxAgeMillis === undefined ? { keys: parsed.keys } : { keys: parsed.keys, maxAgeMillis };
  }).pipe(
    Effect.mapError((cause) =>
      Schema.is(GoogleOidcJwksError)(cause) ? cause : GoogleOidcJwksError.make({ cause }),
    ),
  );
}

function parseBearerToken(header: string | null): string | undefined {
  if (header === null) {
    return undefined;
  }
  const trimmed = EffectString.trim(header);
  const space = EffectString.indexOf(" ")(trimmed);
  if (Option.isNone(space) || space.value <= 0) {
    return undefined;
  }
  const scheme = EffectString.toLowerCase(EffectString.slice(0, space.value)(trimmed));
  if (scheme !== "bearer") {
    return undefined;
  }
  const token = EffectString.trim(EffectString.slice(space.value + 1)(trimmed));
  return token === "" ? undefined : token;
}

function decodeSegmentText(segment: string): string | undefined {
  const bytes = decodeBase64UrlBytes(segment);
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
}

function decodeBase64UrlBytes(input: string): Uint8Array<ArrayBuffer> | undefined {
  const normalized = EffectString.replace(/_/gu, "/")(EffectString.replace(/-/gu, "+")(input));
  const remainder = normalized.length % 4;
  if (remainder === 1) {
    return undefined;
  }
  const padded =
    remainder === 0 ? normalized : `${normalized}${EffectString.repeat(4 - remainder)("=")}`;
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
      const code = EffectString.charCodeAt(binary, index);
      if (Option.isNone(code)) {
        return undefined;
      }
      bytes[index] = code.value;
    }
    return bytes;
  } catch {
    return undefined;
  }
}

function findKeyById(keys: ReadonlyArray<GoogleJwk>, kid: string): GoogleJwk | undefined {
  for (const key of keys) {
    if (key.kid === kid) {
      return key;
    }
  }
  return undefined;
}

function parseMaxAgeMillis(cacheControl: string | null): number | undefined {
  if (cacheControl === null) {
    return undefined;
  }
  const matched = EffectString.match(/max-age=(\d+)/iu)(cacheControl);
  const secondsText = Option.isSome(matched) ? matched.value[1] : undefined;
  if (secondsText === undefined) {
    return undefined;
  }
  const seconds = Number.parseInt(secondsText, 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

function verifyRs256Signature(
  jwk: GoogleJwk,
  signingInput: string,
  signature: Uint8Array<ArrayBuffer>,
): Effect.Effect<boolean, GoogleOidcCryptoError> {
  const keyData: JsonWebKey = {
    kty: jwk.kty,
    ...(jwk.n === undefined ? {} : { n: jwk.n }),
    ...(jwk.e === undefined ? {} : { e: jwk.e }),
    ...(jwk.alg === undefined ? {} : { alg: jwk.alg }),
    ...(jwk.use === undefined ? {} : { use: jwk.use }),
  };
  return Effect.gen(function* () {
    const publicKey = yield* Effect.tryPromise({
      try: () =>
        crypto.subtle.importKey(
          "jwk",
          keyData,
          { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
          false,
          ["verify"],
        ),
      catch: (cause) => GoogleOidcCryptoError.make({ cause }),
    });
    const data = new Uint8Array(new TextEncoder().encode(signingInput));
    return yield* Effect.tryPromise({
      try: () => crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, signature, data),
      catch: (cause) => GoogleOidcCryptoError.make({ cause }),
    });
  });
}
