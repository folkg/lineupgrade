import { Command, Component, Query, Router, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Effect, Layer, Schema } from "effect";

import type {
  TransactionMoveActionData,
  TransactionMoveConfirmationData,
  TransactionMoveRetryData,
  TransactionMoveView,
} from "#contracts/connections/transactionContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import type { GroupCard } from "#ui/pages/transactions/transactionHelpers.ts";
import {
  cardAttentionDetails,
  cardIsBlockedByValidation,
  cardIsOpenToday,
  cardIsScheduled,
  cardMembers,
  cardNeedsScheduleConfirmation,
  cardNextActionLine,
  cardRetryDate,
  cardStatusLabel,
  cardSuggestedScheduleDate,
  compareTransactionDays,
  dayTeamCards,
  describeTransactionQueryError,
  earlierEntries,
  earlierEntryOutcome,
  earlierEntrySummaries,
  earlierTeamLine,
  formatRunWindow,
  moveCount,
  moveGroupSummaries,
  moveSummary,
  nextCalendarDay,
  openTransactionCount,
  originalClaimLine,
  readableReason,
  resultDetailLine,
  resultTimeLine,
  submittedLine,
  timingLine,
  transactionCount,
  type TransactionOutcomeIconName,
} from "#ui/pages/transactions/transactionHelpers.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { TransactionsTag } from "#ui/queries/tags.ts";
import {
  TransactionCountsQuery,
  TransactionMovesQuery,
  TransactionTimelineQuery,
  TransactionTimingPreferenceQuery,
} from "#ui/queries/TransactionQueries.ts";
import { AppRoute } from "#ui/routes.ts";
import { ActionBar } from "#ui/shared-ui/ActionBar.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Badge } from "#ui/shared-ui/Badge.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { Card } from "#ui/shared-ui/Card.ts";
import { EmptyState, LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { Disclosure } from "#ui/shared-ui/Disclosure.ts";
import { Form } from "#ui/shared-ui/Form.ts";
import { formatCalendarDate } from "#ui/shared-ui/formatTime.ts";
import { IconButton } from "#ui/shared-ui/IconButton.ts";
import {
  BadgeCheckIcon,
  BanIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleQuestionMarkIcon,
  CircleSlashIcon,
  ClockCheckIcon,
  HourglassIcon,
  IterationCcwIcon,
  RotateCwIcon,
  SendHorizontalIcon,
  SkipForwardIcon,
  XIcon,
} from "#ui/shared-ui/icons.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { Notice } from "#ui/shared-ui/Notice.ts";
import { Page, PageSections } from "#ui/shared-ui/Page.ts";
import { RuleList, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { ListSkeleton, TextSkeleton } from "#ui/shared-ui/Skeleton.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { StatusIcon } from "#ui/shared-ui/StatusIcon.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextField } from "#ui/shared-ui/TextField.ts";

class ConfirmTransactionMovesCommand extends Command.Service<ConfirmTransactionMovesCommand>()(
  "transactions/ConfirmTransactionMovesCommand",
  {
    args: {
      team: Schema.String,
      moves: Schema.Array(Schema.String),
      key: Schema.String,
    },
    success: jsonView<TransactionMoveConfirmationData>(),
    error: AppQueryError,
    invalidates: () => [TransactionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, moves, key }) =>
          unwrapUseCase(api.confirmTransactionMoves({ team, moves, key })),
    ),
  );
}

class DiscardTransactionMoveCommand extends Command.Service<DiscardTransactionMoveCommand>()(
  "transactions/DiscardTransactionMoveCommand",
  {
    args: {
      team: Schema.String,
      move: Schema.String,
    },
    success: jsonView<TransactionMoveActionData>(),
    error: AppQueryError,
    invalidates: () => [TransactionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, move }) =>
          unwrapUseCase(api.discardTransactionMove({ team, move })),
    ),
  );
}

class DiscardTransactionGroupCommand extends Command.Service<DiscardTransactionGroupCommand>()(
  "transactions/DiscardTransactionGroupCommand",
  {
    args: {
      team: Schema.String,
      move: Schema.String,
    },
    success: jsonView<TransactionMoveActionData>(),
    error: AppQueryError,
    invalidates: () => [TransactionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, move }) =>
          unwrapUseCase(api.discardTransactionGroup({ team, move })),
    ),
  );
}

class SaveTransactionMoveCommand extends Command.Service<SaveTransactionMoveCommand>()(
  "transactions/SaveTransactionMoveCommand",
  {
    args: {
      team: Schema.String,
      move: Schema.String,
      moves: Schema.Array(Schema.String),
      runDay: Schema.String,
      confirmFuture: Schema.Boolean,
    },
    success: jsonView<TransactionMoveActionData>(),
    error: AppQueryError,
    invalidates: () => [TransactionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, move, moves, runDay, confirmFuture }) =>
          Effect.gen(function* () {
            const saved = yield* unwrapUseCase(api.saveTransactionMove({ team, move, runDay }));
            if (saved.status === "refused" || !confirmFuture) {
              return saved;
            }
            const confirmed = yield* unwrapUseCase(
              api.confirmTransactionMoves({
                team,
                moves,
                key: `schedule:${move}:${runDay}`,
              }),
            );
            if (confirmed.status === "refused") {
              return { status: "refused" as const, refusals: confirmed.refusals };
            }
            return saved;
          }),
    ),
  );
}

class RetryTransactionMoveCommand extends Command.Service<RetryTransactionMoveCommand>()(
  "transactions/RetryTransactionMoveCommand",
  {
    args: {
      team: Schema.String,
      move: Schema.String,
      key: Schema.String,
    },
    success: jsonView<TransactionMoveRetryData>(),
    error: AppQueryError,
    invalidates: () => [TransactionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, move, key }) =>
          unwrapUseCase(api.retryTransactionMove({ team, move, key })),
    ),
  );
}

class RunScheduledNowCommand extends Command.Service<RunScheduledNowCommand>()(
  "transactions/RunScheduledNowCommand",
  {
    args: {
      team: Schema.String,
      leadMove: Schema.String,
      moves: Schema.Array(Schema.String),
      runDay: Schema.String,
      key: Schema.String,
    },
    success: jsonView<
      | { readonly phase: "save_refused"; readonly detail: string }
      | { readonly phase: "confirmed"; readonly result: TransactionMoveConfirmationData }
    >(),
    error: AppQueryError,
    invalidates: () => [TransactionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, leadMove, moves, runDay, key }) =>
          Effect.gen(function* () {
            const saved = yield* unwrapUseCase(
              api.saveTransactionMove({ team, move: leadMove, runDay }),
            );
            if (saved.status === "refused") {
              return {
                phase: "save_refused" as const,
                detail:
                  saved.refusals[0]?.detail ??
                  "That scheduled move could not be moved to today right now.",
              };
            }
            const result = yield* unwrapUseCase(api.confirmTransactionMoves({ team, moves, key }));
            return {
              phase: "confirmed" as const,
              result,
            };
          }),
    ),
  );
}

class LoadMoreTimelineCommand extends Command.Service<LoadMoreTimelineCommand>()(
  "transactions/LoadMoreTimelineCommand",
  {
    args: {},
    success: Schema.Void,
    error: AppQueryError,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const cache = yield* Query.Cache;
      const timeline = yield* TransactionTimelineQuery;
      return () =>
        TransactionTimelineQuery.loadMore({}).pipe(
          Effect.provideService(Query.Cache, cache),
          Effect.provideService(TransactionTimelineQuery, timeline),
          Effect.asVoid,
        );
    }),
  );
}

class LoadMoreEarlierCommand extends Command.Service<LoadMoreEarlierCommand>()(
  "transactions/LoadMoreEarlierCommand",
  {
    args: {},
    success: Schema.Void,
    error: AppQueryError,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const cache = yield* Query.Cache;
      const moves = yield* TransactionMovesQuery;
      return () =>
        TransactionMovesQuery.loadMore({ state: "ended" }).pipe(
          Effect.provideService(Query.Cache, cache),
          Effect.provideService(TransactionMovesQuery, moves),
          Effect.asVoid,
        );
    }),
  );
}

class RefreshTransactionsCommand extends Command.Service<RefreshTransactionsCommand>()(
  "transactions/RefreshTransactionsCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
    invalidates: () => [TransactionsTag],
  },
) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.void));
}

function renderOutcomeIcon<M>(h: Html.H<M>, icon: TransactionOutcomeIconName): View.Content<M> {
  switch (icon) {
    case "check":
      return CheckIcon(h, { size: "lg" });
    case "clock-check":
      return ClockCheckIcon(h, { size: "lg" });
    case "badge-check":
      return BadgeCheckIcon(h, { size: "lg" });
    case "circle-slash":
      return CircleSlashIcon(h, { size: "lg" });
    case "iteration-ccw":
      return IterationCcwIcon(h, { size: "lg" });
    case "rotate-cw":
      return RotateCwIcon(h, { size: "lg" });
    case "hourglass":
      return HourglassIcon(h, { size: "lg" });
    case "send-horizontal":
      return SendHorizontalIcon(h, { size: "lg" });
    case "x":
      return XIcon(h, { size: "lg" });
    case "skip-forward":
      return SkipForwardIcon(h, { size: "lg" });
    case "circle-question":
      return CircleQuestionMarkIcon(h, { size: "lg" });
    case "ban":
      return BanIcon(h, { size: "lg" });
  }
}

type CompletedCardSnapshot = {
  readonly dayKey: string;
  readonly day: string | undefined;
  readonly today: boolean;
  readonly card: GroupCard;
  readonly ranCount?: number | undefined;
  readonly outcome?: "ran" | "discarded" | undefined;
};

const liveCardSnapshots = new Map<string, CompletedCardSnapshot>();
const completedCardSnapshots = new Map<string, CompletedCardSnapshot>();
const cardOrderByDay = new Map<string, Map<string, number>>();

function stableCardOrder(dayKey: string, cards: ReadonlyArray<GroupCard>): Map<string, number> {
  let order = cardOrderByDay.get(dayKey);
  if (order === undefined) {
    order = new Map<string, number>();
    cardOrderByDay.set(dayKey, order);
  }
  const sorted = [...cards].sort(
    (left, right) =>
      left.lead.position - right.lead.position ||
      left.lead.team.name.localeCompare(right.lead.team.name),
  );
  for (const card of sorted) {
    if (!order.has(card.key)) {
      order.set(card.key, order.size);
    }
  }
  return order;
}

function sortCardsStably(
  dayKey: string,
  cards: ReadonlyArray<GroupCard>,
): ReadonlyArray<GroupCard> {
  const order = cardOrderByDay.get(dayKey);
  return [...cards].sort((left, right) => {
    const leftIndex = order?.get(left.key);
    const rightIndex = order?.get(right.key);
    if (leftIndex !== undefined && rightIndex !== undefined && leftIndex !== rightIndex) {
      return leftIndex - rightIndex;
    }
    return (
      left.lead.position - right.lead.position ||
      left.lead.team.name.localeCompare(right.lead.team.name)
    );
  });
}

function dayBucketKey(day: { readonly today: boolean; readonly day?: string | undefined }): string {
  return day.today ? "today" : (day.day ?? "later");
}

function addKey(keys: ReadonlyArray<string>, key: string): ReadonlyArray<string> {
  return keys.includes(key) ? keys : [...keys, key];
}

function removeKey(keys: ReadonlyArray<string>, key: string | undefined): ReadonlyArray<string> {
  return key === undefined ? [] : keys.filter((entry) => entry !== key);
}

const TxFeedbackSchema = Schema.Struct({
  type: Schema.Literals(["success", "attention"]),
  message: Schema.String,
  needsSignIn: Schema.Boolean,
  cardKey: Schema.optional(Schema.String),
});

const TransactionsPageModel = Schema.Struct({
  showEarlier: Schema.Boolean,
  busyKeys: Schema.Array(Schema.String),
  completedKeys: Schema.Array(Schema.String),
  schedulingKey: Schema.optional(Schema.String),
  scheduleDate: Schema.optional(Schema.String),
  scheduleError: Schema.optional(Schema.String),
  loadingMore: Schema.Boolean,
  loadingMoreEarlier: Schema.Boolean,
  feedback: Schema.optional(TxFeedbackSchema),
});

const TransactionsPageMessage = UiSchema.TaggedEnum({
  RunNow: { key: Schema.String, team: Schema.String, moves: Schema.Array(Schema.String) },
  ConfirmSchedule: {
    key: Schema.String,
    team: Schema.String,
    moves: Schema.Array(Schema.String),
    runDay: Schema.optional(Schema.String),
  },
  ConfirmScheduleSucceeded: { key: Schema.String, runDay: Schema.optional(Schema.String) },
  RunScheduledNow: {
    key: Schema.String,
    team: Schema.String,
    leadMove: Schema.String,
    moves: Schema.Array(Schema.String),
    runDay: Schema.String,
  },
  RunSucceeded: { key: Schema.String, count: Schema.Number },
  DiscardMove: { key: Schema.String, team: Schema.String, move: Schema.String },
  DiscardGroup: {
    key: Schema.String,
    team: Schema.String,
    move: Schema.String,
    count: Schema.Number,
  },
  DiscardSucceeded: { key: Schema.String, count: Schema.Number },
  StartSchedule: { key: Schema.String, defaultDate: Schema.String },
  CancelSchedule: {},
  ScheduleDateChanged: { value: Schema.String },
  SaveMove: {
    key: Schema.String,
    team: Schema.String,
    move: Schema.String,
    moves: Schema.Array(Schema.String),
    runDay: Schema.String,
    todayDate: Schema.String,
  },
  SaveSucceeded: { key: Schema.String, runDay: Schema.String, movedToToday: Schema.Boolean },
  RetryMove: { key: Schema.String, team: Schema.String, move: Schema.String },
  RetrySucceeded: { key: Schema.String },
  MutationFailed: {
    message: Schema.String,
    needsSignIn: Schema.Boolean,
    cardKey: Schema.optional(Schema.String),
  },
  ToggleEarlier: {},
  LoadMoreOpen: {},
  LoadMoreFinished: {},
  LoadMoreEarlier: {},
  LoadMoreEarlierFinished: {},
  Refresh: {},
  GoToSignIn: {},
});

const TransactionsPageBase = Html.component({
  name: "TransactionsPage",
  model: TransactionsPageModel,
  message: TransactionsPageMessage,
  queries: {
    counts: {
      query: TransactionCountsQuery,
      args: () => ({}),
    },
    timingPreference: {
      query: TransactionTimingPreferenceQuery,
      args: () => ({}),
    },
    timeline: {
      query: TransactionTimelineQuery,
      args: () => ({}),
    },
    ended: {
      query: TransactionMovesQuery,
      args: ({ model }) => (model.showEarlier ? { state: "ended" as const } : undefined),
    },
  },
}).make({
  init: () => {
    liveCardSnapshots.clear();
    completedCardSnapshots.clear();
    cardOrderByDay.clear();
    return {
      showEarlier: false,
      busyKeys: [],
      completedKeys: [],
      loadingMore: false,
      loadingMoreEarlier: false,
    };
  },
  update: ($, message) =>
    TransactionsPageMessage.match(message, {
      RunNow: ({ key, team, moves }) => {
        const snapshot = liveCardSnapshots.get(key);
        if (snapshot !== undefined) {
          completedCardSnapshots.set(key, snapshot);
        }
        return $.evolve({
          busyKeys: addKey($.model.busyKeys, key),
          feedback: $.model.feedback?.cardKey === key ? undefined : $.model.feedback,
        }).run(
          ConfirmTransactionMovesCommand.make({ team, moves, key: `confirm:${key}` }).pipe(
            Command.match({
              onSuccess: (result) => {
                if (result.status === "refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ?? "Those moves could not be confirmed right now.",
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                if (
                  result.counts.failed > 0 ||
                  result.counts.unknown > 0 ||
                  result.counts.skipped > 0
                ) {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ??
                      `Completed ${String(result.counts.executed + result.counts.pending)} of ${moveCount(result.counts.moves)}.`,
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                return TransactionsPageMessage.RunSucceeded({
                  key,
                  count: result.confirmed.length > 0 ? result.confirmed.length : moves.length,
                });
              },
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                  cardKey: key,
                });
              },
            }),
          ),
        );
      },
      ConfirmSchedule: ({ key, team, moves, runDay }) =>
        $.evolve({
          busyKeys: addKey($.model.busyKeys, key),
          feedback: $.model.feedback?.cardKey === key ? undefined : $.model.feedback,
        }).run(
          ConfirmTransactionMovesCommand.make({
            team,
            moves,
            key: `confirm-schedule:${key}:${runDay ?? "future"}`,
          }).pipe(
            Command.match({
              onSuccess: (result) => {
                if (result.status === "refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ??
                      "That scheduled move could not be confirmed right now.",
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                return TransactionsPageMessage.ConfirmScheduleSucceeded({ key, runDay });
              },
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                  cardKey: key,
                });
              },
            }),
          ),
        ),
      ConfirmScheduleSucceeded: ({ key, runDay }) =>
        $.evolve({
          busyKeys: removeKey($.model.busyKeys, key),
          feedback: {
            type: "success",
            message:
              runDay !== undefined
                ? `Confirmed for ${formatCalendarDate(runDay)}.`
                : "Confirmed to run on schedule.",
            needsSignIn: false,
          },
        }),
      RunScheduledNow: ({ key, team, leadMove, moves, runDay }) => {
        const snapshot = liveCardSnapshots.get(key);
        if (snapshot !== undefined) {
          completedCardSnapshots.set(key, snapshot);
        }
        return $.evolve({
          busyKeys: addKey($.model.busyKeys, key),
          schedulingKey: $.model.schedulingKey === key ? undefined : $.model.schedulingKey,
          feedback: $.model.feedback?.cardKey === key ? undefined : $.model.feedback,
        }).run(
          RunScheduledNowCommand.make({
            team,
            leadMove,
            moves,
            runDay,
            key: `run-scheduled:${key}:${runDay}`,
          }).pipe(
            Command.match({
              onSuccess: (outcome) => {
                if (outcome.phase === "save_refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message: outcome.detail,
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                const result = outcome.result;
                if (result.status === "refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ?? "Those moves could not be confirmed right now.",
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                if (
                  result.counts.failed > 0 ||
                  result.counts.unknown > 0 ||
                  result.counts.skipped > 0
                ) {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ??
                      `Completed ${String(result.counts.executed + result.counts.pending)} of ${moveCount(result.counts.moves)}.`,
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                return TransactionsPageMessage.RunSucceeded({
                  key,
                  count: result.confirmed.length > 0 ? result.confirmed.length : moves.length,
                });
              },
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                  cardKey: key,
                });
              },
            }),
          ),
        );
      },
      RunSucceeded: ({ key, count }) => {
        const snapshot = completedCardSnapshots.get(key);
        if (snapshot !== undefined) {
          completedCardSnapshots.set(key, { ...snapshot, outcome: "ran", ranCount: count });
        }
        return $.evolve({
          busyKeys: removeKey($.model.busyKeys, key),
          completedKeys: addKey($.model.completedKeys, key),
        });
      },
      DiscardMove: ({ key, team, move }) => {
        const live = liveCardSnapshots.get(key);
        if (live !== undefined) {
          completedCardSnapshots.set(key, { ...live, outcome: "discarded", ranCount: 1 });
        }
        return $.evolve({
          busyKeys: addKey($.model.busyKeys, key),
          feedback: $.model.feedback?.cardKey === key ? undefined : $.model.feedback,
        }).run(
          DiscardTransactionMoveCommand.make({ team, move }).pipe(
            Command.match({
              onSuccess: () => TransactionsPageMessage.DiscardSucceeded({ key, count: 1 }),
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                  cardKey: key,
                });
              },
            }),
          ),
        );
      },
      DiscardGroup: ({ key, team, move, count }) => {
        const live = liveCardSnapshots.get(key);
        if (live !== undefined) {
          completedCardSnapshots.set(key, { ...live, outcome: "discarded", ranCount: count });
        }
        return $.evolve({
          busyKeys: addKey($.model.busyKeys, key),
          feedback: $.model.feedback?.cardKey === key ? undefined : $.model.feedback,
        }).run(
          DiscardTransactionGroupCommand.make({ team, move }).pipe(
            Command.match({
              onSuccess: () => TransactionsPageMessage.DiscardSucceeded({ key, count }),
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                  cardKey: key,
                });
              },
            }),
          ),
        );
      },
      DiscardSucceeded: ({ key, count }) => {
        const snapshot = completedCardSnapshots.get(key);
        if (snapshot !== undefined) {
          completedCardSnapshots.set(key, { ...snapshot, outcome: "discarded", ranCount: count });
        }
        return $.evolve({
          busyKeys: removeKey($.model.busyKeys, key),
          completedKeys: addKey($.model.completedKeys, key),
          schedulingKey: $.model.schedulingKey === key ? undefined : $.model.schedulingKey,
        });
      },
      StartSchedule: ({ key, defaultDate }) =>
        $.evolve({
          schedulingKey: key,
          scheduleDate: defaultDate,
          scheduleError: undefined,
          feedback: undefined,
        }),
      CancelSchedule: () =>
        $.evolve({
          schedulingKey: undefined,
          scheduleDate: undefined,
          scheduleError: undefined,
        }),
      ScheduleDateChanged: ({ value }) =>
        $.evolve({
          scheduleDate: value,
          scheduleError: undefined,
        }),
      SaveMove: ({ key, team, move, moves, runDay, todayDate }) => {
        const trimmed = runDay.trim();
        if (!/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
          return $.evolve({
            scheduleError: "Choose a valid date in YYYY-MM-DD format.",
          });
        }
        return $.evolve({
          busyKeys: addKey($.model.busyKeys, key),
          scheduleError: undefined,
          feedback: undefined,
        }).run(
          SaveTransactionMoveCommand.make({
            team,
            move,
            moves,
            runDay: trimmed,
            confirmFuture: trimmed > todayDate,
          }).pipe(
            Command.match({
              onSuccess: (result) => {
                if (result.status === "refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ??
                      "That move could not be scheduled for that day.",
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                return TransactionsPageMessage.SaveSucceeded({
                  key,
                  runDay: trimmed,
                  movedToToday: trimmed <= todayDate,
                });
              },
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                  cardKey: key,
                });
              },
            }),
          ),
        );
      },
      SaveSucceeded: ({ key, runDay, movedToToday }) =>
        $.evolve({
          busyKeys: removeKey($.model.busyKeys, key),
          schedulingKey: undefined,
          scheduleDate: undefined,
          scheduleError: undefined,
          feedback: {
            type: "success",
            message: movedToToday
              ? "Moved to Today."
              : `Scheduled for ${formatCalendarDate(runDay)}.`,
            needsSignIn: false,
          },
        }),
      RetryMove: ({ key, team, move }) =>
        $.evolve({ busyKeys: addKey($.model.busyKeys, key), feedback: undefined }).run(
          RetryTransactionMoveCommand.make({ team, move, key: `retry:${key}` }).pipe(
            Command.match({
              onSuccess: (result) => {
                if (result.status === "refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ?? "That move could not be retried right now.",
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                if (
                  result.counts.failed > 0 ||
                  result.counts.unknown > 0 ||
                  result.counts.skipped > 0
                ) {
                  return TransactionsPageMessage.MutationFailed({
                    message: result.refusals[0]?.detail ?? "The retry did not complete all moves.",
                    needsSignIn: false,
                    cardKey: key,
                  });
                }
                return TransactionsPageMessage.RetrySucceeded({ key });
              },
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                  cardKey: key,
                });
              },
            }),
          ),
        ),
      RetrySucceeded: ({ key }) =>
        $.evolve({
          busyKeys: removeKey($.model.busyKeys, key),
          feedback: {
            type: "success",
            message: "Retried move.",
            needsSignIn: false,
          },
        }),
      MutationFailed: ({ message: errorMessage, needsSignIn, cardKey }) => {
        if (cardKey !== undefined) {
          completedCardSnapshots.delete(cardKey);
        }
        return $.evolve({
          busyKeys: removeKey($.model.busyKeys, cardKey),
          feedback: {
            type: "attention",
            message: errorMessage,
            needsSignIn,
            ...(cardKey === undefined ? {} : { cardKey }),
          },
        });
      },
      ToggleEarlier: () => $.evolve({ showEarlier: !$.model.showEarlier }),
      LoadMoreOpen: () =>
        $.model.loadingMore
          ? $.model
          : $.evolve({ loadingMore: true }).run(
              LoadMoreTimelineCommand.make({}).pipe(
                Command.match({
                  onSuccess: () => TransactionsPageMessage.LoadMoreFinished(),
                  onFailure: () => TransactionsPageMessage.LoadMoreFinished(),
                }),
              ),
            ),
      LoadMoreFinished: () => $.evolve({ loadingMore: false }),
      LoadMoreEarlier: () =>
        $.model.loadingMoreEarlier
          ? $.model
          : $.evolve({ loadingMoreEarlier: true }).run(
              LoadMoreEarlierCommand.make({}).pipe(
                Command.match({
                  onSuccess: () => TransactionsPageMessage.LoadMoreEarlierFinished(),
                  onFailure: () => TransactionsPageMessage.LoadMoreEarlierFinished(),
                }),
              ),
            ),
      LoadMoreEarlierFinished: () => $.evolve({ loadingMoreEarlier: false }),
      Refresh: () => $.run(RefreshTransactionsCommand.make({}).pipe(Command.asNoop)),
      GoToSignIn: () =>
        $.run(
          Router.push(AppRoute, AppRoute.Auth({ search: { redirect: "/transactions" } })).pipe(
            Command.asNoop,
          ),
        ),
    }),
  view: (h, model) => {
    const countsQuery = h.queries.counts;
    const timingPref =
      h.queries.timingPreference._tag === "Success" ? h.queries.timingPreference.value : undefined;
    const timelineQuery = h.queries.timeline;
    const endedQuery = h.queries.ended;

    const isLoading = timelineQuery._tag === "Initial";
    const loadFailed = timelineQuery._tag === "Failure";
    const loadIsAuthError = (() => {
      if (timelineQuery._tag !== "Failure") {
        return false;
      }
      const err = Cause.findErrorOption(timelineQuery.cause);
      return err._tag === "Some" && err.value._tag === "AuthenticationRequired";
    })();

    const pages = timelineQuery._tag === "Success" ? timelineQuery.value.pages : [];
    const days = pages.flatMap((page) => page.days);
    const groups = pages.flatMap((page) => page.groups);
    const hasMoreOpen = pages.length > 0 && pages[pages.length - 1]?.page.next !== undefined;

    const counts =
      countsQuery._tag === "Success"
        ? countsQuery.value
        : { open: 0, today: 0, saved: 0, ended: 0 };

    const todayDay = days.find((day) => day.today);
    const todayDate = todayDay?.day ?? new Date().toISOString().slice(0, 10);
    const todayTeamCards = dayTeamCards(todayDay, groups);
    const todayOpenCount = todayTeamCards
      .flatMap((entry) => entry.cards)
      .filter(cardIsOpenToday).length;

    const retainedMoveIds = new Set(
      [...model.completedKeys, ...model.busyKeys].flatMap((key) => {
        const snapshot = completedCardSnapshots.get(key);
        return snapshot === undefined ? [] : cardMembers(snapshot.card).map((m) => m.move);
      }),
    );
    const endedPages = endedQuery._tag === "Success" ? endedQuery.value.pages : [];
    const endedMoves: ReadonlyArray<TransactionMoveView> = endedPages
      .flatMap((page) => page.moves)
      .filter((move) => move.status !== "discarded" && !retainedMoveIds.has(move.move));
    const hasMoreEarlier =
      endedPages.length > 0 && endedPages[endedPages.length - 1]?.page.next !== undefined;
    const endedLoading = endedQuery._tag === "Initial";
    const remainingEarlier =
      counts.ended > endedMoves.length ? counts.ended - endedMoves.length : 3;

    const toFeedbackState = (
      entry: typeof TxFeedbackSchema.Type,
    ): ActionFeedbackState<typeof TransactionsPageMessage.Type> => ({
      type: entry.type,
      message: entry.message,
      ...(entry.needsSignIn
        ? {
            recovery: {
              label: "Sign in again",
              onPress: TransactionsPageMessage.GoToSignIn(),
            },
          }
        : {}),
    });

    const pageFeedback: ActionFeedbackState<typeof TransactionsPageMessage.Type> | undefined =
      model.feedback === undefined || model.feedback.cardKey !== undefined
        ? undefined
        : toFeedbackState(model.feedback);

    return Page(h, {
      lede: isLoading
        ? TextSkeleton(h, { type: "body", width: "w-48" })
        : Text(h, {
            as: "span",
            type: "body",
            tone: "muted",
            children: `${openTransactionCount(counts.open)} · ${String(todayOpenCount)} today · ${String(counts.saved)} later`,
          }),
      title: "Transactions",
      children: loadFailed
        ? ActionFeedback(h, {
            feedback: {
              type: "attention",
              message: loadIsAuthError
                ? "Your session ended before your moves could be read. Sign in again to continue."
                : "We could not load your open moves. Try again.",
              recovery: loadIsAuthError
                ? { label: "Sign in again", onPress: TransactionsPageMessage.GoToSignIn() }
                : { label: "Try again", onPress: TransactionsPageMessage.Refresh() },
            },
          })
        : PageSections(h, {
            children: [
              ActionFeedback(h, { feedback: pageFeedback }),
              isLoading
                ? Stack(h, {
                    gap: "xl",
                    children: [
                      Stack(h, {
                        as: "section",
                        gap: "md",
                        labelledBy: "transactions-today-title",
                        children: [
                          SectionTitle(h, {
                            id: "transactions-today-title",
                            children: "Today",
                          }),
                          LoadingState(h, {
                            label: "Loading moves",
                            children: "Loading your moves…",
                          }),
                        ],
                      }),
                    ],
                  })
                : days.length === 0 &&
                    model.completedKeys.length === 0 &&
                    model.busyKeys.length === 0
                  ? Stack(h, {
                      gap: "xl",
                      children: [
                        Stack(h, {
                          as: "section",
                          gap: "md",
                          labelledBy: "transactions-today-title",
                          children: [
                            SectionTitle(h, {
                              id: "transactions-today-title",
                              children: "Today",
                            }),
                            EmptyState(h, {
                              title: "Nothing needs you today",
                              children:
                                "When an agent proposes adds, drops, trades, or waiver claims, they appear here for your review.",
                            }),
                          ],
                        }),
                      ],
                    })
                  : (() => {
                      const completedSet = new Set(model.completedKeys);
                      const busySet = new Set(model.busyKeys);
                      const frozenKeys = [...new Set([...model.completedKeys, ...model.busyKeys])];
                      const completedByDay = new Map<string, Array<CompletedCardSnapshot>>();
                      for (const key of frozenKeys) {
                        const snapshot = completedCardSnapshots.get(key);
                        if (snapshot === undefined) {
                          continue;
                        }
                        const list = completedByDay.get(snapshot.dayKey) ?? [];
                        list.push(snapshot);
                        completedByDay.set(snapshot.dayKey, list);
                      }
                      const mergedDays: Array<{
                        readonly key: string;
                        readonly day: string | undefined;
                        readonly today: boolean;
                        readonly cards: ReadonlyArray<GroupCard>;
                      }> = [];
                      const seenDayKeys = new Set<string>();
                      for (const day of days) {
                        const dKey = dayBucketKey(day);
                        seenDayKeys.add(dKey);
                        const teamCards = dayTeamCards(day, groups);
                        const rawLiveCards = teamCards.flatMap((entry) =>
                          entry.cards.filter((card) => cardMembers(card).length > 0),
                        );
                        const liveCards = rawLiveCards.map((card) => {
                          if (!busySet.has(card.key) && !completedSet.has(card.key)) {
                            liveCardSnapshots.set(card.key, {
                              dayKey: dKey,
                              day: day.day,
                              today: day.today,
                              card,
                            });
                            return card;
                          }
                          return completedCardSnapshots.get(card.key)?.card ?? card;
                        });
                        stableCardOrder(dKey, liveCards);
                        const liveKeys = new Set(liveCards.map((card) => card.key));
                        const retained = (completedByDay.get(dKey) ?? [])
                          .filter((snapshot) => !liveKeys.has(snapshot.card.key))
                          .map((snapshot) => snapshot.card);
                        const combined = sortCardsStably(dKey, [...liveCards, ...retained]);
                        mergedDays.push({
                          key: dKey,
                          day: day.day,
                          today: day.today,
                          cards: combined,
                        });
                      }
                      for (const [dKey, snapshots] of completedByDay) {
                        if (seenDayKeys.has(dKey) || snapshots.length === 0) {
                          continue;
                        }
                        const first = snapshots[0];
                        if (first === undefined) {
                          continue;
                        }
                        mergedDays.push({
                          key: dKey,
                          day: first.day,
                          today: first.today,
                          cards: sortCardsStably(
                            dKey,
                            snapshots.map((snapshot) => snapshot.card),
                          ),
                        });
                      }
                      mergedDays.sort(compareTransactionDays);
                      return Stack(h, {
                        gap: "xl",
                        children: mergedDays.map((day) => {
                          const dayTitleId = day.today
                            ? "transactions-today-title"
                            : `transactions-day-${day.day}`;
                          const openCards = day.cards;
                          const totalCards = openCards.length;

                          return Stack(h, {
                            key: day.key,
                            as: "section",
                            gap: "md",
                            labelledBy: dayTitleId,
                            children: [
                              SectionTitle(h, {
                                id: dayTitleId,
                                children: day.today
                                  ? "Today"
                                  : day.day === undefined
                                    ? "Later · Scheduled"
                                    : `${formatCalendarDate(day.day)} · Scheduled`,
                              }),
                              totalCards === 0
                                ? EmptyState(h, {
                                    title: "Nothing needs you today",
                                    children:
                                      "No moves are waiting for your decision in this queue.",
                                  })
                                : Stack(h, {
                                    gap: "md",
                                    children: [
                                      day.today &&
                                        Text(h, {
                                          type: "meta",
                                          tone: "muted",
                                          children: `${transactionCount(totalCards)} for today`,
                                        }),
                                      RuleList(h, {
                                        surface: "cards",
                                        children: openCards.map((card) => {
                                          const members = cardMembers(card);
                                          const isCompleted = completedSet.has(card.key);
                                          const completedSnapshot = isCompleted
                                            ? completedCardSnapshots.get(card.key)
                                            : undefined;
                                          const completedOutcome =
                                            completedSnapshot?.outcome ?? "ran";
                                          const originalStatus = cardStatusLabel(card);
                                          const settledStatusLabel =
                                            completedOutcome === "discarded" ? "Discarded" : "Ran";
                                          const nextAction = cardNextActionLine(card);
                                          const leadSummary = moveSummary(card.lead);
                                          const isBusy = model.busyKeys.includes(card.key);
                                          const isBlockedByValidation =
                                            !isCompleted && cardIsBlockedByValidation(card);
                                          const canRun = members.some(
                                            (m) => m.status === "open_undecided",
                                          );
                                          const isScheduled = cardIsScheduled(card);
                                          const needsScheduleConfirmation =
                                            cardNeedsScheduleConfirmation(card);
                                          const canRunSavedNow =
                                            needsScheduleConfirmation &&
                                            day.day !== undefined &&
                                            day.day <= todayDate;
                                          const canConfirmSchedule =
                                            needsScheduleConfirmation && !canRunSavedNow;
                                          const canRetry =
                                            card.group?.status !== "partly_done" &&
                                            members.some(
                                              (m) =>
                                                m.status === "failed" ||
                                                m.status === "unknown" ||
                                                m.status === "fallback_unknown" ||
                                                m.status === "all_choices_failed",
                                            );
                                          const canDiscardAttention =
                                            !canRun &&
                                            !isScheduled &&
                                            (canRetry ||
                                              card.group?.status === "partly_done" ||
                                              card.group?.status === "failed" ||
                                              card.group?.status === "blocked");
                                          const moveIds = members.map((m) => m.move);
                                          const reasons = members
                                            .map((m) => readableReason(m.reason))
                                            .filter((r) => r.length > 0);
                                          const attentionDetails = cardAttentionDetails(card);
                                          const rawCardFeedback =
                                            model.feedback !== undefined &&
                                            model.feedback.cardKey === card.key
                                              ? toFeedbackState(model.feedback)
                                              : undefined;
                                          const cardFeedback =
                                            rawCardFeedback !== undefined &&
                                            rawCardFeedback.type === "attention" &&
                                            rawCardFeedback.recovery === undefined &&
                                            attentionDetails.includes(rawCardFeedback.message)
                                              ? undefined
                                              : rawCardFeedback;
                                          const retryDate = cardRetryDate(card, [
                                            cardFeedback?.message,
                                          ]);
                                          const canReschedule =
                                            isScheduled || canRetry || canDiscardAttention;
                                          const hasCardActions =
                                            canRun ||
                                            isScheduled ||
                                            canDiscardAttention ||
                                            canRetry;
                                          const selectedScheduleDate =
                                            model.scheduleDate ??
                                            day.day ??
                                            nextCalendarDay(todayDate);

                                          return Card(h, {
                                            key: card.key,
                                            as: "li",
                                            settled: isCompleted,
                                            header: Text(h, {
                                              type: "body-strong",
                                              children: card.lead.team.name,
                                            }),
                                            badge: Badge(h, {
                                              tone: isCompleted ? "neutral" : originalStatus.tone,
                                              reserveLabel: isCompleted
                                                ? originalStatus.label
                                                : undefined,
                                              children: isCompleted
                                                ? settledStatusLabel
                                                : originalStatus.label,
                                            }),
                                            meta:
                                              nextAction === undefined
                                                ? undefined
                                                : Text(h, {
                                                    type: "meta",
                                                    tone: "muted",
                                                    children: nextAction,
                                                  }),
                                            children: Stack(h, {
                                              gap: "sm",
                                              children: [
                                                RuleList(h, {
                                                  children: moveGroupSummaries(members).map(
                                                    (summary) =>
                                                      RuleListItem(h, {
                                                        dense: true,
                                                        children: Text(h, {
                                                          type: "body-strong",
                                                          children: summary,
                                                        }),
                                                      }),
                                                  ),
                                                }),
                                                attentionDetails.length > 0 &&
                                                  Notice(h, {
                                                    tone: isCompleted ? "neutral" : "danger",
                                                    title:
                                                      cardIsBlockedByValidation(card) &&
                                                      !canRetry &&
                                                      card.group?.status !== "failed" &&
                                                      card.group?.status !== "partly_done"
                                                        ? "Cannot run right now"
                                                        : "Why it stopped",
                                                    items: attentionDetails,
                                                  }),
                                                reasons.length > 0 &&
                                                  Disclosure(h, {
                                                    summary: "Why these moves",
                                                    children: Stack(h, {
                                                      gap: "xs",
                                                      children: reasons.map((reason) =>
                                                        Text(h, {
                                                          type: "meta",
                                                          tone: "muted",
                                                          children: reason,
                                                        }),
                                                      ),
                                                    }),
                                                  }),
                                                ActionFeedback(h, { feedback: cardFeedback }),
                                                !isCompleted && model.schedulingKey === card.key
                                                  ? Form(h, {
                                                      key: `schedule-${card.key}`,
                                                      gap: "sm",
                                                      onSubmit:
                                                        isScheduled &&
                                                        selectedScheduleDate <= todayDate
                                                          ? TransactionsPageMessage.RunScheduledNow(
                                                              {
                                                                key: card.key,
                                                                team: card.lead.team.id,
                                                                leadMove: card.lead.move,
                                                                moves: moveIds,
                                                                runDay: todayDate,
                                                              },
                                                            )
                                                          : TransactionsPageMessage.SaveMove({
                                                              key: card.key,
                                                              team: card.lead.team.id,
                                                              move: card.lead.move,
                                                              moves: moveIds,
                                                              runDay: selectedScheduleDate,
                                                              todayDate,
                                                            }),
                                                      children: [
                                                        TextField(h, {
                                                          key: `schedule-date-${card.key}`,
                                                          label: "Day to run",
                                                          type: "date",
                                                          value: selectedScheduleDate,
                                                          error: model.scheduleError,
                                                          description:
                                                            selectedScheduleDate <= todayDate
                                                              ? isScheduled
                                                                ? "You picked today's date. Submitting will run this move right away."
                                                                : "Moves this card to Today so you can run it when ready."
                                                              : timingPref?.enabled === true
                                                                ? `Runs at a random minute between ${formatRunWindow(timingPref.windowStartHour)} on ${formatCalendarDate(selectedScheduleDate)}.`
                                                                : `Runs automatically at the first lineup check on ${formatCalendarDate(selectedScheduleDate)}.`,
                                                          onUpdate: ({ value }) =>
                                                            TransactionsPageMessage.ScheduleDateChanged(
                                                              { value },
                                                            ),
                                                        }),
                                                        ActionBar(h, {
                                                          tertiary: Button(h, {
                                                            variant: "quiet",
                                                            disabled: isBusy,
                                                            onPress:
                                                              TransactionsPageMessage.CancelSchedule(),
                                                            children: "Cancel",
                                                          }),
                                                          primary: Button(h, {
                                                            type: "submit",
                                                            state: isBusy ? "working" : "idle",
                                                            disabled: isBusy,
                                                            children:
                                                              isScheduled &&
                                                              selectedScheduleDate <= todayDate
                                                                ? "Run now"
                                                                : "Save schedule",
                                                          }),
                                                        }),
                                                      ],
                                                    })
                                                  : hasCardActions &&
                                                    ActionBar(h, {
                                                      disabled: isCompleted,
                                                      destructive:
                                                        canRun || isScheduled || canDiscardAttention
                                                          ? Button(h, {
                                                              variant: "quiet",
                                                              tone: "danger",
                                                              disabled: isBusy || isCompleted,
                                                              onPress:
                                                                card.group !== undefined
                                                                  ? TransactionsPageMessage.DiscardGroup(
                                                                      {
                                                                        key: card.key,
                                                                        team: card.lead.team.id,
                                                                        move: card.lead.move,
                                                                        count: members.length,
                                                                      },
                                                                    )
                                                                  : TransactionsPageMessage.DiscardMove(
                                                                      {
                                                                        key: card.key,
                                                                        team: card.lead.team.id,
                                                                        move: card.lead.move,
                                                                      },
                                                                    ),
                                                              children:
                                                                card.group !== undefined
                                                                  ? "Discard group"
                                                                  : "Discard",
                                                            }).attr(
                                                              "aria-label",
                                                              `Discard: ${leadSummary}`,
                                                            )
                                                          : undefined,
                                                      secondary: canRun
                                                        ? Button(h, {
                                                            variant: "secondary",
                                                            disabled: isBusy || isCompleted,
                                                            onPress:
                                                              TransactionsPageMessage.StartSchedule(
                                                                {
                                                                  key: card.key,
                                                                  defaultDate:
                                                                    cardSuggestedScheduleDate(
                                                                      card,
                                                                      nextCalendarDay(day.day),
                                                                      [cardFeedback?.message],
                                                                    ),
                                                                },
                                                              ),
                                                            children:
                                                              retryDate !== undefined
                                                                ? `Schedule for ${formatCalendarDate(retryDate)}`
                                                                : "Schedule",
                                                          }).attr(
                                                            "aria-label",
                                                            retryDate !== undefined
                                                              ? `Schedule for ${formatCalendarDate(retryDate)}: ${leadSummary}`
                                                              : `Schedule instead: ${leadSummary}`,
                                                          )
                                                        : canReschedule
                                                          ? Button(h, {
                                                              variant: "secondary",
                                                              disabled: isBusy || isCompleted,
                                                              onPress:
                                                                TransactionsPageMessage.StartSchedule(
                                                                  {
                                                                    key: card.key,
                                                                    defaultDate:
                                                                      cardSuggestedScheduleDate(
                                                                        card,
                                                                        isScheduled
                                                                          ? (day.day ??
                                                                              nextCalendarDay(
                                                                                todayDate,
                                                                              ))
                                                                          : nextCalendarDay(
                                                                              day.day,
                                                                            ),
                                                                        [cardFeedback?.message],
                                                                      ),
                                                                  },
                                                                ),
                                                              children:
                                                                retryDate !== undefined
                                                                  ? `Reschedule for ${formatCalendarDate(retryDate)}`
                                                                  : "Reschedule",
                                                            }).attr(
                                                              "aria-label",
                                                              retryDate !== undefined
                                                                ? `Reschedule for ${formatCalendarDate(retryDate)}: ${leadSummary}`
                                                                : `Reschedule: ${leadSummary}`,
                                                            )
                                                          : undefined,
                                                      primary:
                                                        canRun || canRunSavedNow
                                                          ? Button(h, {
                                                              state: isBusy ? "working" : "idle",
                                                              completed:
                                                                isCompleted &&
                                                                completedOutcome === "ran",
                                                              disabled:
                                                                isBusy ||
                                                                isCompleted ||
                                                                isBlockedByValidation,
                                                              onPress:
                                                                TransactionsPageMessage.RunNow({
                                                                  key: card.key,
                                                                  team: card.lead.team.id,
                                                                  moves: moveIds,
                                                                }),
                                                              children: "Run now",
                                                            }).attr(
                                                              "aria-label",
                                                              isCompleted &&
                                                                completedOutcome === "ran"
                                                                ? `Ran: ${leadSummary}`
                                                                : `Run now: ${leadSummary}`,
                                                            )
                                                          : canConfirmSchedule
                                                            ? Button(h, {
                                                                state: isBusy ? "working" : "idle",
                                                                disabled:
                                                                  isBusy ||
                                                                  isCompleted ||
                                                                  isBlockedByValidation,
                                                                onPress:
                                                                  TransactionsPageMessage.ConfirmSchedule(
                                                                    {
                                                                      key: card.key,
                                                                      team: card.lead.team.id,
                                                                      moves: moveIds,
                                                                      ...(day.day === undefined
                                                                        ? {}
                                                                        : { runDay: day.day }),
                                                                    },
                                                                  ),
                                                                children: "Confirm schedule",
                                                              }).attr(
                                                                "aria-label",
                                                                `Confirm schedule: ${leadSummary}`,
                                                              )
                                                            : canRetry
                                                              ? Button(h, {
                                                                  state: isBusy
                                                                    ? "working"
                                                                    : "idle",
                                                                  disabled: isBusy || isCompleted,
                                                                  onPress:
                                                                    TransactionsPageMessage.RetryMove(
                                                                      {
                                                                        key: card.key,
                                                                        team: card.lead.team.id,
                                                                        move: card.lead.move,
                                                                      },
                                                                    ),
                                                                  children: "Retry",
                                                                })
                                                              : undefined,
                                                    }),
                                              ],
                                            }),
                                          });
                                        }),
                                      }),
                                    ],
                                  }),
                            ],
                          });
                        }),
                      });
                    })(),
              hasMoreOpen &&
                Inline(h, {
                  gap: "sm",
                  children: Button(h, {
                    variant: "secondary",
                    state: model.loadingMore ? "working" : "idle",
                    onPress: TransactionsPageMessage.LoadMoreOpen(),
                    children: model.loadingMore ? "Loading more moves" : "Show more moves",
                  }),
                }),
              !isLoading &&
                Stack(h, {
                  as: "section",
                  gap: "md",
                  labelledBy: "transactions-earlier-title",
                  children: [
                    SectionTitle(h, {
                      id: "transactions-earlier-title",
                      action: IconButton(h, {
                        expanded: model.showEarlier,
                        label: model.showEarlier ? "Hide earlier moves" : "Show earlier moves",
                        onPress: TransactionsPageMessage.ToggleEarlier(),
                        children: model.showEarlier
                          ? ChevronUpIcon(h, { size: "md" })
                          : ChevronDownIcon(h, { size: "md" }),
                      }),
                      children: "Earlier",
                    }),
                    model.showEarlier &&
                      (endedLoading
                        ? ListSkeleton(h, {
                            count: counts.ended > 0 ? Math.min(counts.ended, 3) : 3,
                            fade: counts.ended > 3 || counts.ended === 0,
                            label: "Loading earlier moves",
                          })
                        : endedMoves.length === 0
                          ? EmptyState(h, {
                              title: "No earlier moves",
                              children: "Completed moves appear here.",
                            })
                          : Stack(h, {
                              gap: "md",
                              children: [
                                Stack(h, {
                                  gap: "none",
                                  children: [
                                    RuleList(h, {
                                      children: earlierEntries(endedMoves).map((entry) => {
                                        const move = entry.lead;
                                        const outcome = earlierEntryOutcome(entry);
                                        const summaries = earlierEntrySummaries(entry);
                                        const claimLine = entry.moves
                                          .map(originalClaimLine)
                                          .find((line) => line !== undefined);
                                        const submitted = submittedLine(move);
                                        const timing = timingLine(move);
                                        const detail = entry.moves
                                          .map(resultDetailLine)
                                          .find((line) => line !== undefined);
                                        const resultTime = resultTimeLine(move);
                                        return RuleListItem(h, {
                                          key: `${move.team.id}:${entry.key}`,
                                          layout: "stack",
                                          dense: true,
                                          children: Stack(h, {
                                            gap: "2xs",
                                            children: [
                                              Inline(h, {
                                                gap: "sm",
                                                align: "start",
                                                nowrap: true,
                                                children: [
                                                  StatusIcon(h, {
                                                    tone: outcome.tone,
                                                    label: outcome.label,
                                                    children: renderOutcomeIcon(h, outcome.icon),
                                                  }),
                                                  Stack(h, {
                                                    gap: "none",
                                                    children: summaries.map((summary) =>
                                                      Text(h, {
                                                        type: "body-strong",
                                                        children: summary,
                                                      }),
                                                    ),
                                                  }),
                                                ],
                                              }),
                                              Text(h, {
                                                type: "meta",
                                                tone: "muted",
                                                children: earlierTeamLine(move),
                                              }),
                                              claimLine !== undefined &&
                                                Text(h, {
                                                  type: "meta",
                                                  tone: "muted",
                                                  children: claimLine,
                                                }),
                                              submitted !== undefined &&
                                                Text(h, {
                                                  type: "meta",
                                                  tone: "muted",
                                                  children: submitted,
                                                }),
                                              timing !== undefined &&
                                                Text(h, {
                                                  type: "meta",
                                                  tone: "muted",
                                                  children: timing,
                                                }),
                                              detail !== undefined &&
                                                Text(h, {
                                                  type: "meta",
                                                  tone: "muted",
                                                  children: detail,
                                                }),
                                              resultTime !== undefined &&
                                                Text(h, {
                                                  type: "meta",
                                                  tone: "muted",
                                                  children: resultTime,
                                                }),
                                            ],
                                          }),
                                        });
                                      }),
                                    }),
                                    model.loadingMoreEarlier &&
                                      ListSkeleton(h, {
                                        count: Math.min(remainingEarlier, 3),
                                        fade: remainingEarlier > 3,
                                        label: "Loading more earlier moves",
                                      }),
                                  ],
                                }),
                                hasMoreEarlier &&
                                  !model.loadingMoreEarlier &&
                                  Inline(h, {
                                    gap: "sm",
                                    children: Button(h, {
                                      variant: "secondary",
                                      onPress: TransactionsPageMessage.LoadMoreEarlier(),
                                      children: "Show more moves",
                                    }),
                                  }),
                              ],
                            })),
                  ],
                }),
            ],
          }),
    });
  },
});

export const TransactionsPage = TransactionsPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      TransactionCountsQuery.layer,
      TransactionTimingPreferenceQuery.layer,
      TransactionTimelineQuery.layer,
      TransactionMovesQuery.layer,
      ConfirmTransactionMovesCommand.layer,
      DiscardTransactionMoveCommand.layer,
      DiscardTransactionGroupCommand.layer,
      SaveTransactionMoveCommand.layer,
      RetryTransactionMoveCommand.layer,
      RunScheduledNowCommand.layer,
      LoadMoreTimelineCommand.layer.pipe(Layer.provide(TransactionTimelineQuery.layer)),
      LoadMoreEarlierCommand.layer.pipe(Layer.provide(TransactionMovesQuery.layer)),
      RefreshTransactionsCommand.layer,
    ),
  ),
);
