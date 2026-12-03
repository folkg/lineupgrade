import type { UserId } from "@lineupgrade/backend/auth/User";
import { Context, Schema } from "effect";
import type { Effect } from "effect";

import type { ConnectionId } from "./Connection.ts";
import type { LineupPersistenceFailed, LineupRequestId, LineupRunId } from "./LineupRun.ts";

export class LineupDispatcher extends Context.Service<LineupDispatcher, LineupDispatcherShape>()(
  "@lineupgrade/backend/contexts/connections/LineupWork/LineupDispatcher",
) {}

export type LineupDispatcherShape = {
  readonly dispatchRequest: (
    userId: UserId,
    request: LineupRequestId,
  ) => Effect.Effect<LineupDeliveryState, LineupPersistenceFailed>;

  readonly dispatchPending: (
    limit: number,
  ) => Effect.Effect<LineupDispatchSummary, LineupPersistenceFailed>;

  readonly repair: (limit: number) => Effect.Effect<LineupRepairSummary, LineupPersistenceFailed>;
};

const LineupDeliveryState = Schema.Literals(["queued", "pending"]);
type LineupDeliveryState = typeof LineupDeliveryState.Type;

type LineupDispatchSummary = {
  readonly delivered: number;
  readonly pending: number;
};

type LineupRepairSummary = {
  readonly delivered: number;
  readonly pending: number;
};

export class LineupDelivery extends Context.Service<LineupDelivery, LineupDeliveryShape>()(
  "@lineupgrade/backend/contexts/connections/LineupWork/LineupDelivery",
) {}

export type LineupDeliveryShape = {
  readonly enqueueMany: (
    inputs: ReadonlyArray<LineupDeliveryInput>,
  ) => Effect.Effect<ReadonlyArray<LineupDeliveryOutcome>>;
};

export type LineupDeliveryInput = {
  readonly delivery: string;
  readonly runs: ReadonlyArray<LineupRunId>;
  readonly attempt?: number;
  readonly dedupeKey?: string;
};

export type LineupDeliveryOutcome =
  | {
      readonly delivery: string;
      readonly status: "enqueued";
    }
  | {
      readonly delivery: string;
      readonly status: "failed";
      readonly error: LineupDeliveryFailed;
    };

export class LineupDeliveryFailed extends Schema.TaggedError<
  LineupDeliveryFailed,
  { readonly brand: unique symbol }
>()("lineup.delivery_failed", {
  reason: Schema.Literals(["unavailable", "rejected"]),
}) {}

export class LineupWorker extends Context.Service<LineupWorker, LineupWorkerShape>()(
  "@lineupgrade/backend/contexts/connections/LineupWork/LineupWorker",
) {}

export type LineupWorkerShape = {
  readonly deliver: (
    runs: ReadonlyArray<LineupRunId>,
  ) => Effect.Effect<LineupDeliveryReport, LineupPersistenceFailed>;
};

export type LineupDeliveryReport = {
  readonly stopped: ReadonlyArray<{
    readonly connectionId: ConnectionId;
    readonly detail: string;
  }>;
};
