import { Query } from "@effect/ui";
import { Effect, Option, Schema } from "effect";

import type {
  TransactionMoveCountsData,
  TransactionMoveListData,
  TransactionPlanData,
  TransactionTimingPreferenceData,
} from "#contracts/connections/transactionContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { SessionTag, TransactionsTag } from "#ui/queries/tags.ts";

export const TransactionCursor = Schema.Struct({
  runDay: Schema.NullOr(Schema.String),
  team: Schema.String,
  position: Schema.Number,
  move: Schema.String,
});

export class TransactionCountsQuery extends Query.Service<TransactionCountsQuery>()(
  "transactions/TransactionCountsQuery",
  {
    success: jsonView<TransactionMoveCountsData>(),
    error: AppQueryError,
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    tags: [TransactionsTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.readTransactionCounts())),
  );
}

export class TransactionTimingPreferenceQuery extends Query.Service<TransactionTimingPreferenceQuery>()(
  "transactions/TransactionTimingPreferenceQuery",
  {
    success: jsonView<TransactionTimingPreferenceData>(),
    error: AppQueryError,
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    tags: [TransactionsTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.readTransactionTimingPreference())),
  );
}

export class TransactionTimelineQuery extends Query.InfiniteService<TransactionTimelineQuery>()(
  "transactions/TransactionTimelineQuery",
  {
    args: {
      limit: Schema.optional(Schema.Number),
    },
    page: jsonView<TransactionMoveListData>(),
    items: (page) => page.moves,
    key: (move) => `${move.team.id}:${move.move}`,
    error: AppQueryError,
    cursor: TransactionCursor,
    next: (lastPage) => Option.fromNullishOr(lastPage.page.next),
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    tags: [TransactionsTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ limit }, cursor) =>
          unwrapUseCase(
            api.readTransactionTimeline({
              ...(limit === undefined ? {} : { limit }),
              ...(Option.isSome(cursor) ? { after: cursor.value } : {}),
            }),
          ),
    ),
  );
}

export class TransactionMovesQuery extends Query.InfiniteService<TransactionMovesQuery>()(
  "transactions/TransactionMovesQuery",
  {
    args: {
      team: Schema.optional(Schema.String),
      state: Schema.Literals(["today", "saved", "ended"]),
      limit: Schema.optional(Schema.Number),
    },
    page: jsonView<TransactionMoveListData>(),
    items: (page) => page.moves,
    key: (move) => `${move.team.id}:${move.move}`,
    error: AppQueryError,
    cursor: TransactionCursor,
    next: (lastPage) => Option.fromNullishOr(lastPage.page.next),
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    tags: [TransactionsTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, state, limit }, cursor) =>
          unwrapUseCase(
            api.listTransactionMoves({
              ...(team === undefined ? {} : { team }),
              state,
              ...(limit === undefined ? {} : { limit }),
              ...(Option.isSome(cursor) ? { after: cursor.value } : {}),
            }),
          ),
    ),
  );
}

export class TransactionPlanQuery extends Query.Service<TransactionPlanQuery>()(
  "transactions/TransactionPlanQuery",
  {
    args: {
      team: Schema.String,
    },
    success: jsonView<TransactionPlanData>(),
    error: AppQueryError,
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    tags: [TransactionsTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team }) =>
          unwrapUseCase(api.readTransactionPlan({ team })),
    ),
  );
}
