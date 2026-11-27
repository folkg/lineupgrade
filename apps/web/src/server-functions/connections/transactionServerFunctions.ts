import type {
  ConfirmTransactionMovesInput,
  DiscardTransactionMoveInput,
  ListTransactionMovesInput,
  SaveTransactionMoveInput,
  TransactionMoveCursor,
  TransactionMovePageLimit,
  TransactionPlanInput,
} from "@lineupkeep/backend/connections/TransactionPlans";
import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";

import {
  confirmTransactionMoves,
  discardTransactionGroup,
  discardTransactionMove,
  fixTransactionMove,
  listTransactionMoves,
  readTransactionCounts,
  readTransactionPlan,
  readTransactionTimeline,
  retryTransactionMove,
  saveTransactionMove,
} from "#server/appUseCases.ts";

export const readTransactionCountsServerFn = createServerFn({ method: "GET" }).handler(() =>
  readTransactionCounts(getRequest()),
);

export const listTransactionMovesServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof ListTransactionMovesInput.Encoded) => raw)
  .handler(({ data }) => listTransactionMoves({ request: getRequest(), data }));

export const readTransactionTimelineServerFn = createServerFn({ method: "POST" })
  .validator(
    (raw: {
      readonly after?: typeof TransactionMoveCursor.Encoded;
      readonly limit?: typeof TransactionMovePageLimit.Encoded;
    }) => raw,
  )
  .handler(({ data }) => readTransactionTimeline({ request: getRequest(), data }));

export const readTransactionPlanServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof TransactionPlanInput.Encoded) => raw)
  .handler(({ data }) => readTransactionPlan({ request: getRequest(), data }));

export const saveTransactionMoveServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof SaveTransactionMoveInput.Encoded) => raw)
  .handler(({ data }) => saveTransactionMove({ request: getRequest(), data }));

export const discardTransactionMoveServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof DiscardTransactionMoveInput.Encoded) => raw)
  .handler(({ data }) => discardTransactionMove({ request: getRequest(), data }));

export const discardTransactionGroupServerFn = createServerFn({ method: "POST" })
  .validator((raw: { readonly team: string; readonly move: string }) => raw)
  .handler(({ data }) => discardTransactionGroup({ request: getRequest(), data }));

export const fixTransactionMoveServerFn = createServerFn({ method: "POST" })
  .validator((raw: { readonly team: string; readonly move: string }) => raw)
  .handler(({ data }) => fixTransactionMove({ request: getRequest(), data }));

export const retryTransactionMoveServerFn = createServerFn({ method: "POST" })
  .validator((raw: { readonly team: string; readonly move: string; readonly key: string }) => raw)
  .handler(({ data }) => retryTransactionMove({ request: getRequest(), data }));

export const confirmTransactionMovesServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof ConfirmTransactionMovesInput.Encoded) => raw)
  .handler(({ data }) => confirmTransactionMoves({ request: getRequest(), data }));
