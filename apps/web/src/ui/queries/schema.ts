import { Effect, Schema, SchemaTransformation } from "effect";

import type { UseCaseResult } from "#contracts/useCaseContract.ts";
import {
  type AppApiError,
  AuthenticationRequired,
  ServiceUnavailable,
  TransportFailed,
} from "#ui/api/AppApi.ts";

export class UseCaseRejected extends Schema.TaggedError<
  UseCaseRejected,
  { readonly brand: unique symbol }
>()("UseCaseRejected", {
  code: Schema.String,
}) {}

export const AppQueryError = Schema.Union([
  AuthenticationRequired,
  ServiceUnavailable,
  TransportFailed,
  UseCaseRejected,
]);
export type AppQueryError = typeof AppQueryError.Type;

export function jsonView<A>(): Schema.Codec<A, unknown> {
  return Schema.Unknown.pipe(
    Schema.decodeTo(
      Schema.declare((_value: unknown): _value is A => true),
      SchemaTransformation.passthrough({ strict: false }),
    ),
  );
}

export function unwrapUseCase<A, Code extends string>(
  effect: Effect.Effect<UseCaseResult<A, Code>, AppApiError>,
): Effect.Effect<A, AppQueryError> {
  return Effect.flatMap(effect, (result) =>
    result.type === "success"
      ? Effect.succeed(result.data)
      : Effect.fail(new UseCaseRejected({ code: result.error.type })),
  );
}
