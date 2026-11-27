import { Effect } from "effect";
import { Digest } from "effect/crypto";
import { Hex } from "effect/encoding";
import { dual } from "effect/Function";

import type { AuthenticationUnavailable } from "#contexts/auth/Auth.ts";

export const signInCodeOriginAllowed: {
  (origin: string | null, canonicalOrigin: string): boolean;
  (canonicalOrigin: string): (origin: string | null) => boolean;
} = dual(
  2,
  (origin: string | null, canonicalOrigin: string): boolean =>
    origin === null || origin === canonicalOrigin,
);

export const signInCodeQuotaKeyFor: {
  (
    email: string,
  ): (digest: Digest.Digest["Service"]) => Effect.Effect<string, AuthenticationUnavailable>;
  (
    digest: Digest.Digest["Service"],
    email: string,
  ): Effect.Effect<string, AuthenticationUnavailable>;
} = dual(
  2,
  (
    digest: Digest.Digest["Service"],
    email: string,
  ): Effect.Effect<string, AuthenticationUnavailable> =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(email.trim().toLowerCase()))
      .pipe(Effect.map((bytes) => `email:${Hex.encode(bytes)}`)),
);
