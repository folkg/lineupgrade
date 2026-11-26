import { DateTime, Effect, Layer } from "effect";
import { Array as EffectArray } from "effect";

import type { LineupRequestId, LineupRunId } from "#contexts/connections/LineupRun.ts";
import { LineupDispatcher } from "#contexts/connections/LineupWork.ts";
import type { LineupDispatcherShape } from "#contexts/connections/LineupWork.ts";
import { LineupDelivery } from "#contexts/connections/LineupWork.ts";

import { LineupRunRepository } from "./LineupRunRepository.ts";

function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

export const LineupDispatcherLive = Layer.effect(
  LineupDispatcher,
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const delivery = yield* LineupDelivery;

    const dispatchRequest: LineupDispatcherShape["dispatchRequest"] = (userId, requestId) =>
      dispatchById(userId, requestId).pipe(
        Effect.catchTag("lineup.persistence_failed", () => Effect.succeed("pending" as const)),
      );

    const dispatchPending: LineupDispatcherShape["dispatchPending"] = (limit) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const claimed = yield* repository.claimDeliveries(now, limit);
        if (claimed.length === 0) {
          return { delivered: 0, pending: 0 };
        }
        const blocked = yield* repository.blockedRunIds(
          EffectArray.flatMap(claimed, (record) => {
            const flatMapped1 = record.runIds;
            return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
          }),
        );
        const runnable = EffectArray.filter(claimed, (record) =>
          EffectArray.every(record.runIds, (runId) => !blocked.has(runId)),
        );
        const held = EffectArray.filter(claimed, (record) => !runnable.includes(record));
        if (held.length > 0) {
          yield* repository.finishDeliveries(
            EffectArray.map(held, (record) => ({
              deliveryId: record.id,
              attempts: record.attempts,
              at: now,
              outcome: "pending" as const,
            })),
          );
        }
        if (runnable.length === 0) {
          return { delivered: 0, pending: held.length };
        }
        const outcomes = yield* delivery.enqueueMany(
          EffectArray.map(runnable, (record) => ({
            delivery: record.id,
            runs: record.runIds,
            attempt: record.attempts,
          })),
        );
        const finishedAt = yield* DateTime.now;
        const byId = new Map(EffectArray.map(runnable, (record) => [record.id, record]));
        const finishUpdates = EffectArray.flatMap(outcomes, (outcome) => {
          const record = byId.get(outcome.delivery);
          if (record === undefined) {
            return [];
          }
          return [
            outcome.status === "enqueued"
              ? {
                  deliveryId: record.id,
                  attempts: record.attempts,
                  at: finishedAt,
                  outcome: "dispatched" as const,
                }
              : {
                  deliveryId: record.id,
                  attempts: record.attempts,
                  at: finishedAt,
                  outcome: "pending" as const,
                  error: outcome.error._tag,
                },
          ];
        });
        if (finishUpdates.length > 0) {
          yield* repository.finishDeliveries(finishUpdates);
        }
        const deliveredCount = EffectArray.filter(
          outcomes,
          (outcome) => outcome.status === "enqueued",
        ).length;
        const failed = EffectArray.filter(outcomes, (outcome) => outcome.status === "failed");
        if (failed.length > 0) {
          yield* Effect.annotateCurrentSpan({
            "lineup.delivery_count": runnable.length,
            "lineup.delivery_failures": failed.length,
            "app.outcome": "failure",
            "error.type": failed[0]?.error._tag ?? "lineup.delivery_failed",
          });
        }
        return { delivered: deliveredCount, pending: held.length + failed.length };
      });

    const repair: LineupDispatcherShape["repair"] = (limit) =>
      Effect.gen(function* () {
        const dispatched = yield* dispatchPending(limit);
        const now = yield* DateTime.now;
        const stale = yield* repository.staleRequests(now, limit);
        const records = yield* repository.loadDeliveriesForRequests(stale);
        if (records.length === 0) {
          return dispatched;
        }
        const dedupeKey = `repair-${String(Math.floor(DateTime.toEpochMillis(now) / 60_000))}`;
        const outcomes = yield* delivery.enqueueMany(
          EffectArray.map(records, (record) => ({
            delivery: record.id,
            runs: record.runIds,
            attempt: record.attempts,
            dedupeKey,
          })),
        );
        const deliveredCount = EffectArray.filter(
          outcomes,
          (outcome) => outcome.status === "enqueued",
        ).length;
        const failedCount = outcomes.length - deliveredCount;
        return {
          delivered: dispatched.delivered + deliveredCount,
          pending: dispatched.pending + failedCount,
        };
      });

    const dispatchById = Effect.fnUntraced(function* (
      userId: Parameters<LineupDispatcherShape["dispatchRequest"]>[0],
      requestId: LineupRequestId,
    ) {
      const record = yield* repository.loadDelivery(userId, requestId);
      if (record === undefined || record.status === "dispatched") {
        return "queued" as const;
      }
      const now = yield* DateTime.now;
      const target = yield* repository.claimDeliveryById(record.id, now);
      if (target === undefined) {
        return "queued" as const;
      }
      const blocked = yield* repository.blockedRunIds(target.runIds);
      if (EffectArray.some(target.runIds, (runId) => blocked.has(runId))) {
        yield* repository.finishDeliveries([
          {
            deliveryId: target.id,
            attempts: target.attempts,
            at: now,
            outcome: "pending",
          },
        ]);
        return "pending" as const;
      }
      return yield* deliverClaimed(target.id, target.attempts, target.runIds);
    });

    const deliverClaimed = Effect.fnUntraced(function* (
      deliveryId: string,
      attempts: number,
      runIds: ReadonlyArray<LineupRunId>,
    ) {
      const outcomes = yield* delivery.enqueueMany([
        { delivery: deliveryId, runs: runIds, attempt: attempts },
      ]);
      const at = yield* DateTime.now;
      const outcome = outcomes[0];
      if (outcome?.status === "enqueued") {
        yield* repository.finishDeliveries([{ deliveryId, attempts, at, outcome: "dispatched" }]);
        return "queued" as const;
      }
      const errorTag = outcome?.status === "failed" ? outcome.error._tag : "lineup.delivery_failed";
      yield* repository.finishDeliveries([
        { deliveryId, attempts, at, outcome: "pending", error: errorTag },
      ]);
      yield* Effect.annotateCurrentSpan({
        "lineup.delivery": deliveryId,
        "app.outcome": "failure",
        "error.type": errorTag,
      });
      return "pending" as const;
    });

    return LineupDispatcher.of({
      dispatchRequest,
      dispatchPending,
      repair,
    });
  }),
);
