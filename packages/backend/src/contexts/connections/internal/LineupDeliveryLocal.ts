import { Effect, Layer } from "effect";
import { Array as EffectArray } from "effect";

import {
  LineupDelivery,
  LineupDeliveryFailed,
  LineupWorker,
} from "#contexts/connections/LineupWork.ts";
function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

export const LineupDeliveryLocal = Layer.effect(
  LineupDelivery,
  Effect.gen(function* () {
    const worker = yield* LineupWorker;
    return LineupDelivery.of({
      enqueueMany: (inputs) =>
        Effect.result(
          worker.deliver(
            EffectArray.flatMap(inputs, (input) => {
              const flatMapped1 = input.runs;
              return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
            }),
          ),
        ).pipe(
          Effect.map((result) =>
            result._tag === "Success"
              ? EffectArray.map(inputs, (input) => ({
                  delivery: input.delivery,
                  status: "enqueued" as const,
                }))
              : EffectArray.map(inputs, (input) => ({
                  delivery: input.delivery,
                  status: "failed" as const,
                  error: LineupDeliveryFailed.make({ reason: "unavailable" }),
                })),
          ),
        ),
    });
  }),
);
