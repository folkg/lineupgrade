import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

import type { TransactionTimingPreferenceData } from "#contracts/connections/transactionContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import {
  describeTransactionQueryError,
  formatRunWindow,
} from "#ui/pages/transactions/transactionHelpers.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { TransactionsTag } from "#ui/queries/tags.ts";
import { TransactionTimingPreferenceQuery } from "#ui/queries/TransactionQueries.ts";
import { ActionBar } from "#ui/shared-ui/ActionBar.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { Form } from "#ui/shared-ui/Form.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { RuleList, RuleListFooter, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { SelectField } from "#ui/shared-ui/SelectField.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";

class SaveTransactionTimingCommand extends Command.Service<SaveTransactionTimingCommand>()(
  "account/SaveTransactionTimingCommand",
  {
    args: {
      enabled: Schema.Boolean,
      windowStartHour: Schema.Number,
      timeZone: Schema.String,
    },
    success: jsonView<TransactionTimingPreferenceData>(),
    error: AppQueryError,
    invalidates: () => [TransactionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ enabled, windowStartHour, timeZone }) =>
          unwrapUseCase(
            api.saveTransactionTimingPreference({ enabled, windowStartHour, timeZone }),
          ),
    ),
  );
}

const commonTimeZones: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "America/New_York", label: "Eastern (America/New_York)" },
  { value: "America/Chicago", label: "Central (America/Chicago)" },
  { value: "America/Denver", label: "Mountain (America/Denver)" },
  { value: "America/Phoenix", label: "Arizona (America/Phoenix)" },
  { value: "America/Los_Angeles", label: "Pacific (America/Los_Angeles)" },
  { value: "America/Anchorage", label: "Alaska (America/Anchorage)" },
  { value: "Pacific/Honolulu", label: "Hawaii (Pacific/Honolulu)" },
  { value: "America/Toronto", label: "Toronto (America/Toronto)" },
  { value: "America/Vancouver", label: "Vancouver (America/Vancouver)" },
  { value: "Europe/London", label: "London (Europe/London)" },
  { value: "Europe/Berlin", label: "Central Europe (Europe/Berlin)" },
  { value: "Australia/Sydney", label: "Sydney (Australia/Sydney)" },
  { value: "UTC", label: "UTC" },
];

const hourOptions = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: formatRunWindow(hour),
}));

const modeOptions = [
  { value: "default", label: "First lineup check (default)" },
  { value: "random", label: "Random minute in a 1-hour window" },
] as const;

function detectBrowserTimeZone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz.length > 0 ? tz : undefined;
  } catch {
    return undefined;
  }
}

const FeedbackSchema = Schema.Struct({
  type: Schema.Literals(["success", "attention"]),
  message: Schema.String,
});

const ScheduledTransactionsModel = Schema.Struct({
  draftEnabled: Schema.optional(Schema.Boolean),
  draftHour: Schema.optional(Schema.Number),
  draftTimeZone: Schema.optional(Schema.String),
  saving: Schema.Boolean,
  feedback: Schema.optional(FeedbackSchema),
});

const ScheduledTransactionsMessage = UiSchema.TaggedEnum({
  ChangeMode: { value: Schema.String, currentTimeZone: Schema.String },
  ChangeHour: { value: Schema.String },
  ChangeTimeZone: { value: Schema.String },
  Save: { enabled: Schema.Boolean, windowStartHour: Schema.Number, timeZone: Schema.String },
  SaveSucceeded: { enabled: Schema.Boolean, windowStartHour: Schema.Number },
  SaveFailed: { message: Schema.String },
});

const ScheduledTransactionsSectionBase = Html.component({
  name: "ScheduledTransactionsSection",
  model: ScheduledTransactionsModel,
  message: ScheduledTransactionsMessage,
  queries: {
    preference: {
      query: TransactionTimingPreferenceQuery,
      args: () => ({}),
    },
  },
}).make({
  init: () => ({
    saving: false,
  }),
  update: ($, message) =>
    ScheduledTransactionsMessage.match(message, {
      ChangeMode: ({ value, currentTimeZone }) => {
        const enabled = value === "random";
        const detected = enabled ? detectBrowserTimeZone() : undefined;
        return $.evolve({
          draftEnabled: enabled,
          draftTimeZone:
            $.model.draftTimeZone ??
            (enabled && detected !== undefined ? detected : currentTimeZone),
          feedback: undefined,
        });
      },
      ChangeHour: ({ value }) => {
        const parsed = Number.parseInt(value, 10);
        if (Number.isNaN(parsed) || parsed < 0 || parsed > 23) {
          return $.model;
        }
        return $.evolve({
          draftHour: parsed,
          feedback: undefined,
        });
      },
      ChangeTimeZone: ({ value }) =>
        $.evolve({
          draftTimeZone: value,
          feedback: undefined,
        }),
      Save: ({ enabled, windowStartHour, timeZone }) =>
        $.model.saving
          ? $.model
          : $.evolve({ saving: true, feedback: undefined }).run(
              SaveTransactionTimingCommand.make({ enabled, windowStartHour, timeZone }).pipe(
                Command.match({
                  onSuccess: (saved) =>
                    ScheduledTransactionsMessage.SaveSucceeded({
                      enabled: saved.enabled,
                      windowStartHour: saved.windowStartHour,
                    }),
                  onFailure: (error) =>
                    ScheduledTransactionsMessage.SaveFailed({
                      message: describeTransactionQueryError(error).message,
                    }),
                }),
              ),
            ),
      SaveSucceeded: ({ enabled, windowStartHour }) =>
        $.evolve({
          saving: false,
          draftEnabled: undefined,
          draftHour: undefined,
          draftTimeZone: undefined,
          feedback: {
            type: "success",
            message: enabled
              ? `Saved. Scheduled transactions will run at a random minute between ${formatRunWindow(windowStartHour)}.`
              : "Saved. Scheduled transactions will run at the first lineup check.",
          },
        }),
      SaveFailed: ({ message: errorMessage }) =>
        $.evolve({
          saving: false,
          feedback: { type: "attention", message: errorMessage },
        }),
    }),
  view: (h, model) => {
    const query = h.queries.preference;
    const isLoading = query._tag === "Initial";
    const stored: TransactionTimingPreferenceData =
      query._tag === "Success"
        ? query.value
        : { enabled: false, windowStartHour: 5, timeZone: "America/New_York" };

    const enabled = model.draftEnabled ?? stored.enabled;
    const windowStartHour = model.draftHour ?? stored.windowStartHour;
    const timeZone = model.draftTimeZone ?? stored.timeZone;
    const hasChanges =
      enabled !== stored.enabled ||
      (enabled && (windowStartHour !== stored.windowStartHour || timeZone !== stored.timeZone));

    const timeZoneOptions = commonTimeZones.some((entry) => entry.value === timeZone)
      ? commonTimeZones
      : [{ value: timeZone, label: timeZone }, ...commonTimeZones];

    const feedback: ActionFeedbackState<typeof ScheduledTransactionsMessage.Type> | undefined =
      model.feedback === undefined
        ? undefined
        : { type: model.feedback.type, message: model.feedback.message };

    return Stack(h, {
      as: "section",
      gap: "md",
      labelledBy: "scheduled-transactions-title",
      children: [
        SectionTitle(h, {
          id: "scheduled-transactions-title",
          children: "Scheduled transactions",
        }),
        isLoading
          ? LoadingState(h, {
              label: "Loading scheduled transaction settings",
              children: "Loading your scheduling preferences…",
            })
          : Form(h, {
              gap: "sm",
              onSubmit: ScheduledTransactionsMessage.Save({
                enabled,
                windowStartHour,
                timeZone,
              }),
              children: [
                RuleList(h, {
                  children: [
                    RuleListItem(h, {
                      key: "timing-mode",
                      dense: true,
                      layout: "columns",
                      children: [
                        Stack(h, {
                          gap: "2xs",
                          children: [
                            Text(h, { type: "body-strong", children: "Timing" }),
                            Text(h, {
                              type: "meta",
                              tone: "muted",
                              children: enabled
                                ? "Picks a random minute inside your chosen hour each day so activity looks natural."
                                : "Runs at the first lineup check after the league day rolls over.",
                            }),
                          ],
                        }),
                        Inline(h, {
                          gap: "sm",
                          justify: "end",
                          fullWidthOnSmall: true,
                          children: SelectField(h, {
                            key: "timing-mode-select",
                            name: "timingMode",
                            ariaLabel: "Scheduled transaction timing",
                            options: modeOptions,
                            value: enabled ? "random" : "default",
                            onUpdate: ({ value }) =>
                              ScheduledTransactionsMessage.ChangeMode({
                                value,
                                currentTimeZone: stored.timeZone,
                              }),
                          }),
                        }),
                      ],
                    }),
                    enabled &&
                      RuleListItem(h, {
                        key: "timing-window",
                        dense: true,
                        layout: "columns",
                        children: [
                          Stack(h, {
                            gap: "2xs",
                            children: [
                              Text(h, { type: "body-strong", children: "Run window" }),
                              Text(h, {
                                type: "meta",
                                tone: "muted",
                                children:
                                  "All transactions scheduled for the same day share one random minute in this hour.",
                              }),
                            ],
                          }),
                          Inline(h, {
                            gap: "sm",
                            justify: "end",
                            fullWidthOnSmall: true,
                            children: SelectField(h, {
                              key: "timing-window-select",
                              name: "windowStartHour",
                              ariaLabel: "Run window",
                              options: hourOptions,
                              value: String(windowStartHour),
                              onUpdate: ({ value }) =>
                                ScheduledTransactionsMessage.ChangeHour({ value }),
                            }),
                          }),
                        ],
                      }),
                    enabled &&
                      RuleListItem(h, {
                        key: "timing-timezone",
                        dense: true,
                        layout: "columns",
                        children: [
                          Stack(h, {
                            gap: "2xs",
                            children: [
                              Text(h, { type: "body-strong", children: "Time zone" }),
                              Text(h, {
                                type: "meta",
                                tone: "muted",
                                children: "Daylight saving transitions adjust automatically.",
                              }),
                            ],
                          }),
                          Inline(h, {
                            gap: "sm",
                            justify: "end",
                            fullWidthOnSmall: true,
                            children: SelectField(h, {
                              key: "timing-timezone-select",
                              name: "timeZone",
                              ariaLabel: "Time zone",
                              options: timeZoneOptions,
                              value: timeZone,
                              onUpdate: ({ value }) =>
                                ScheduledTransactionsMessage.ChangeTimeZone({ value }),
                            }),
                          }),
                        ],
                      }),
                    RuleListFooter(h, {
                      children: ActionBar(h, {
                        primary: Button(h, {
                          type: "submit",
                          state: model.saving ? "working" : "idle",
                          disabled: model.saving || !hasChanges,
                          children: "Save timing",
                        }),
                      }),
                    }),
                  ],
                }),
                ActionFeedback(h, { feedback }),
              ],
            }),
      ],
    });
  },
});

export const ScheduledTransactionsSection = ScheduledTransactionsSectionBase.pipe(
  Component.provide(
    Layer.mergeAll(TransactionTimingPreferenceQuery.layer, SaveTransactionTimingCommand.layer),
  ),
);
