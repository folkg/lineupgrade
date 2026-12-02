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
import { AppShell } from "#ui/app-shell/AppShell.ts";
import {
  cardIsOpenToday,
  cardMembers,
  cardNextActionLine,
  cardStatusLabel,
  dayTeamCards,
  describeTransactionQueryError,
  earlierTeamLine,
  moveCount,
  moveOutcome,
  moveSummary,
  nextCalendarDay,
  openMoveCount,
  originalClaimLine,
  readableReason,
  resultDetailLine,
  resultTimeLine,
  submittedLine,
  timingLine,
} from "#ui/pages/transactions/transactionHelpers.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { TransactionsTag } from "#ui/queries/tags.ts";
import {
  TransactionCountsQuery,
  TransactionMovesQuery,
  TransactionTimelineQuery,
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
import { Page } from "#ui/shared-ui/Page.ts";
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
      runDay: Schema.String,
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
        ({ team, move, runDay }) =>
          unwrapUseCase(api.saveTransactionMove({ team, move, runDay })),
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

import type { TransactionOutcomeIconName } from "#ui/pages/transactions/transactionHelpers.ts";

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

const TxFeedbackSchema = Schema.Struct({
  type: Schema.Literals(["success", "attention"]),
  message: Schema.String,
  needsSignIn: Schema.Boolean,
});

const TransactionsPageModel = Schema.Struct({
  showEarlier: Schema.Boolean,
  busyKey: Schema.optional(Schema.String),
  schedulingKey: Schema.optional(Schema.String),
  scheduleDate: Schema.optional(Schema.String),
  scheduleError: Schema.optional(Schema.String),
  loadingMore: Schema.Boolean,
  feedback: Schema.optional(TxFeedbackSchema),
});

const TransactionsPageMessage = UiSchema.TaggedEnum({
  RunNow: { key: Schema.String, team: Schema.String, moves: Schema.Array(Schema.String) },
  RunSucceeded: { count: Schema.Number },
  DiscardMove: { key: Schema.String, team: Schema.String, move: Schema.String },
  DiscardGroup: {
    key: Schema.String,
    team: Schema.String,
    move: Schema.String,
    count: Schema.Number,
  },
  DiscardSucceeded: { count: Schema.Number },
  StartSchedule: { key: Schema.String, defaultDate: Schema.String },
  CancelSchedule: {},
  ScheduleDateChanged: { value: Schema.String },
  SaveMove: {
    key: Schema.String,
    team: Schema.String,
    move: Schema.String,
    runDay: Schema.String,
  },
  SaveSucceeded: { runDay: Schema.String },
  RetryMove: { key: Schema.String, team: Schema.String, move: Schema.String },
  RetrySucceeded: {},
  MutationFailed: { message: Schema.String, needsSignIn: Schema.Boolean },
  ToggleEarlier: {},
  LoadMoreOpen: {},
  LoadMoreFinished: {},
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
  init: () => ({
    showEarlier: false,
    loadingMore: false,
  }),
  update: ($, message) =>
    TransactionsPageMessage.match(message, {
      RunNow: ({ key, team, moves }) =>
        $.evolve({ busyKey: key, feedback: undefined }).run(
          ConfirmTransactionMovesCommand.make({ team, moves, key: `confirm:${key}` }).pipe(
            Command.match({
              onSuccess: (result) => {
                if (result.status === "refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ?? "Those moves could not be confirmed right now.",
                    needsSignIn: false,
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
                      `Completed ${String(result.counts.executed + result.counts.pending)} of ${moveCount(result.counts.moves)}; review the card details below.`,
                    needsSignIn: false,
                  });
                }
                return TransactionsPageMessage.RunSucceeded({
                  count: result.confirmed.length > 0 ? result.confirmed.length : moves.length,
                });
              },
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        ),
      RunSucceeded: ({ count }) =>
        $.evolve({
          busyKey: undefined,
          feedback: {
            type: "success",
            message: `Ran ${moveCount(count)}.`,
            needsSignIn: false,
          },
        }),
      DiscardMove: ({ key, team, move }) =>
        $.evolve({ busyKey: key, feedback: undefined }).run(
          DiscardTransactionMoveCommand.make({ team, move }).pipe(
            Command.match({
              onSuccess: () => TransactionsPageMessage.DiscardSucceeded({ count: 1 }),
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        ),
      DiscardGroup: ({ key, team, move, count }) =>
        $.evolve({ busyKey: key, feedback: undefined }).run(
          DiscardTransactionGroupCommand.make({ team, move }).pipe(
            Command.match({
              onSuccess: () => TransactionsPageMessage.DiscardSucceeded({ count }),
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        ),
      DiscardSucceeded: ({ count }) =>
        $.evolve({
          busyKey: undefined,
          feedback: {
            type: "success",
            message: `Discarded ${moveCount(count)}.`,
            needsSignIn: false,
          },
        }),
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
      SaveMove: ({ key, team, move, runDay }) => {
        const trimmed = runDay.trim();
        if (!/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
          return $.evolve({
            scheduleError: "Choose a valid date in YYYY-MM-DD format.",
          });
        }
        return $.evolve({ busyKey: key, scheduleError: undefined, feedback: undefined }).run(
          SaveTransactionMoveCommand.make({ team, move, runDay: trimmed }).pipe(
            Command.match({
              onSuccess: (result) => {
                if (result.status === "refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ??
                      "That move could not be scheduled for that day.",
                    needsSignIn: false,
                  });
                }
                return TransactionsPageMessage.SaveSucceeded({ runDay: trimmed });
              },
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        );
      },
      SaveSucceeded: ({ runDay }) =>
        $.evolve({
          busyKey: undefined,
          schedulingKey: undefined,
          scheduleDate: undefined,
          scheduleError: undefined,
          feedback: {
            type: "success",
            message: `Scheduled for ${formatCalendarDate(runDay)}.`,
            needsSignIn: false,
          },
        }),
      RetryMove: ({ key, team, move }) =>
        $.evolve({ busyKey: key, feedback: undefined }).run(
          RetryTransactionMoveCommand.make({ team, move, key: `retry:${key}` }).pipe(
            Command.match({
              onSuccess: (result) => {
                if (result.status === "refused") {
                  return TransactionsPageMessage.MutationFailed({
                    message:
                      result.refusals[0]?.detail ?? "That move could not be retried right now.",
                    needsSignIn: false,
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
                      "The retry did not complete all moves; review the card details below.",
                    needsSignIn: false,
                  });
                }
                return TransactionsPageMessage.RetrySucceeded();
              },
              onFailure: (error) => {
                const described = describeTransactionQueryError(error);
                return TransactionsPageMessage.MutationFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        ),
      RetrySucceeded: () =>
        $.evolve({
          busyKey: undefined,
          feedback: {
            type: "success",
            message: "Retried move.",
            needsSignIn: false,
          },
        }),
      MutationFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          busyKey: undefined,
          feedback: { type: "attention", message: errorMessage, needsSignIn },
        }),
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
    const todayTeamCards = dayTeamCards(todayDay, groups);
    const todayOpenCount = todayTeamCards
      .flatMap((entry) => entry.cards)
      .filter(cardIsOpenToday)
      .flatMap(cardMembers).length;

    const endedMoves: ReadonlyArray<TransactionMoveView> =
      endedQuery._tag === "Success"
        ? endedQuery.value.pages
            .flatMap((page) => page.moves)
            .filter((move) => move.status !== "discarded")
        : [];
    const endedLoading = endedQuery._tag === "Initial";

    const feedback: ActionFeedbackState<typeof TransactionsPageMessage.Type> | undefined =
      model.feedback === undefined
        ? undefined
        : {
            type: model.feedback.type,
            message: model.feedback.message,
            ...(model.feedback.needsSignIn
              ? {
                  recovery: {
                    label: "Sign in again",
                    onPress: TransactionsPageMessage.GoToSignIn(),
                  },
                }
              : {}),
          };

    return AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.Transactions(),
      },
      slots: {
        body: Page(h, {
          kicker: isLoading
            ? TextSkeleton(h, { type: "meta", width: "w-48" })
            : Text(h, {
                as: "span",
                type: "meta",
                tone: "muted",
                children: `${openMoveCount(counts.open)} · ${String(todayOpenCount)} today · ${String(counts.saved)} later`,
              }),
          title: "Transactions",
          children: isLoading
            ? Stack(h, {
                gap: "2xl",
                children: [
                  Stack(h, {
                    as: "section",
                    gap: "md",
                    labelledBy: "transactions-today-title",
                    children: [
                      SectionTitle(h, { id: "transactions-today-title", children: "Today" }),
                      LoadingState(h, { label: "Loading moves", children: "Loading your moves…" }),
                    ],
                  }),
                ],
              })
            : loadFailed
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
              : Stack(h, {
                  gap: "2xl",
                  children: [
                    ActionFeedback(h, { feedback }),
                    days.length === 0
                      ? Stack(h, {
                          as: "section",
                          gap: "md",
                          labelledBy: "transactions-today-title",
                          children: [
                            SectionTitle(h, { id: "transactions-today-title", children: "Today" }),
                            EmptyState(h, {
                              title: "Nothing needs you today",
                              children:
                                "When an agent proposes adds, drops, trades, or waiver claims, they appear here for your review.",
                            }),
                          ],
                        })
                      : Stack(h, {
                          gap: "xl",
                          children: days.map((day) => {
                            const dayTitleId = day.today
                              ? "transactions-today-title"
                              : `transactions-day-${day.day}`;
                            const teamCards = dayTeamCards(day, groups);
                            const openCards = teamCards.flatMap((entry) =>
                              entry.cards.filter((card) => cardMembers(card).length > 0),
                            );
                            const totalMoves = openCards.flatMap(cardMembers).length;

                            return Stack(h, {
                              as: "section",
                              gap: "md",
                              labelledBy: dayTitleId,
                              children: [
                                SectionTitle(h, {
                                  id: dayTitleId,
                                  children: day.today
                                    ? "Today"
                                    : day.day === undefined
                                      ? "Later"
                                      : formatCalendarDate(day.day),
                                }),
                                totalMoves === 0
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
                                            children: `${moveCount(totalMoves)} for today`,
                                          }),
                                        RuleList(h, {
                                          surface: "cards",
                                          children: openCards.map((card) => {
                                            const members = cardMembers(card);
                                            const status = cardStatusLabel(card);
                                            const nextAction = cardNextActionLine(card);
                                            const leadSummary = moveSummary(card.lead);
                                            const isBusy = model.busyKey === card.key;
                                            const canRun = members.some(
                                              (m) => m.status === "open_undecided",
                                            );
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
                                              (canRetry ||
                                                card.group?.status === "partly_done" ||
                                                card.group?.status === "failed" ||
                                                card.group?.status === "blocked");
                                            const moveIds = members.map((m) => m.move);
                                            const reasons = members
                                              .map((m) => readableReason(m.reason))
                                              .filter((r) => r.length > 0);

                                            return Card(h, {
                                              as: "li",
                                              header: Text(h, {
                                                type: "body-strong",
                                                children: card.lead.team.name,
                                              }),
                                              badge: Badge(h, {
                                                tone: status.tone,
                                                children: status.label,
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
                                                    children: members.map((move, index) =>
                                                      RuleListItem(h, {
                                                        dense: true,
                                                        children: Text(h, {
                                                          type: "body-strong",
                                                          children:
                                                            members.length > 1
                                                              ? `${String(index + 1)}. ${moveSummary(move)}`
                                                              : moveSummary(move),
                                                        }),
                                                      }),
                                                    ),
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
                                                  model.schedulingKey === card.key
                                                    ? Form(h, {
                                                        key: `schedule-${card.key}`,
                                                        gap: "sm",
                                                        onSubmit: TransactionsPageMessage.SaveMove({
                                                          key: card.key,
                                                          team: card.lead.team.id,
                                                          move: card.lead.move,
                                                          runDay:
                                                            model.scheduleDate ??
                                                            nextCalendarDay(day.day),
                                                        }),
                                                        children: [
                                                          TextField(h, {
                                                            key: `schedule-date-${card.key}`,
                                                            label: "Day to run",
                                                            type: "date",
                                                            value:
                                                              model.scheduleDate ??
                                                              nextCalendarDay(day.day),
                                                            error: model.scheduleError,
                                                            description:
                                                              "Lineupgrade sends the move on this league day.",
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
                                                              children: "Save schedule",
                                                            }),
                                                          }),
                                                        ],
                                                      })
                                                    : ActionBar(h, {
                                                        destructive:
                                                          canRun || canDiscardAttention
                                                            ? Button(h, {
                                                                variant: "quiet",
                                                                tone: "danger",
                                                                disabled: isBusy,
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
                                                              disabled: isBusy,
                                                              onPress:
                                                                TransactionsPageMessage.StartSchedule(
                                                                  {
                                                                    key: card.key,
                                                                    defaultDate: nextCalendarDay(
                                                                      day.day,
                                                                    ),
                                                                  },
                                                                ),
                                                              children: "Schedule",
                                                            }).attr(
                                                              "aria-label",
                                                              `Schedule instead: ${leadSummary}`,
                                                            )
                                                          : undefined,
                                                        primary: canRun
                                                          ? Button(h, {
                                                              state: isBusy ? "working" : "idle",
                                                              disabled: isBusy,
                                                              onPress:
                                                                TransactionsPageMessage.RunNow({
                                                                  key: card.key,
                                                                  team: card.lead.team.id,
                                                                  moves: moveIds,
                                                                }),
                                                              children: "Run now",
                                                            }).attr(
                                                              "aria-label",
                                                              `Run now: ${leadSummary}`,
                                                            )
                                                          : canRetry
                                                            ? Button(h, {
                                                                state: isBusy ? "working" : "idle",
                                                                disabled: isBusy,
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
                        }),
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
                        !model.showEarlier &&
                          counts.ended > 0 &&
                          Text(h, {
                            type: "meta",
                            tone: "muted",
                            children: moveCount(counts.ended),
                          }),
                        model.showEarlier &&
                          (endedLoading
                            ? ListSkeleton(h, {
                                count: counts.ended > 0 ? counts.ended : 3,
                                fade: counts.ended > 3 || counts.ended === 0,
                                label: "Loading earlier moves",
                              })
                            : endedMoves.length === 0
                              ? EmptyState(h, {
                                  title: "No earlier moves",
                                  children: "Completed moves appear here.",
                                })
                              : Stack(h, {
                                  gap: "sm",
                                  children: [
                                    Text(h, {
                                      type: "meta",
                                      tone: "muted",
                                      children: moveCount(endedMoves.length),
                                    }),
                                    RuleList(h, {
                                      children: endedMoves.map((move) => {
                                        const outcome = moveOutcome(move);
                                        const claimLine = originalClaimLine(move);
                                        const submitted = submittedLine(move);
                                        const timing = timingLine(move);
                                        const detail = resultDetailLine(move);
                                        const resultTime = resultTimeLine(move);
                                        return RuleListItem(h, {
                                          key: `${move.team.id}:${move.move}`,
                                          layout: "stack",
                                          dense: true,
                                          children: Stack(h, {
                                            gap: "2xs",
                                            children: [
                                              Inline(h, {
                                                gap: "sm",
                                                children: [
                                                  StatusIcon(h, {
                                                    tone: outcome.tone,
                                                    label: outcome.label,
                                                    children: renderOutcomeIcon(h, outcome.icon),
                                                  }),
                                                  Text(h, {
                                                    type: "body-strong",
                                                    children: moveSummary(move),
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
                                  ],
                                })),
                      ],
                    }),
                  ],
                }),
        }),
      },
    });
  },
});

export const TransactionsPage = TransactionsPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      TransactionCountsQuery.layer,
      TransactionTimelineQuery.layer,
      TransactionMovesQuery.layer,
      ConfirmTransactionMovesCommand.layer,
      DiscardTransactionMoveCommand.layer,
      DiscardTransactionGroupCommand.layer,
      SaveTransactionMoveCommand.layer,
      RetryTransactionMoveCommand.layer,
      LoadMoreTimelineCommand.layer.pipe(Layer.provide(TransactionTimelineQuery.layer)),
      RefreshTransactionsCommand.layer,
    ),
  ),
);
