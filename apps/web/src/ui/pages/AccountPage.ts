import { Command, Component, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Effect, Layer, Schema } from "effect";

import { accountExportPath, isErasureConfirmation } from "#contracts/account/accountContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { type ThemePreference } from "#ui/app-shell/theme.ts";
import { ThemeProvider, ThemeProviderMessage } from "#ui/app-shell/ThemeProvider.ts";
import { ConnectionsSection } from "#ui/pages/ConnectionsSection.ts";
import { ScheduledTransactionsSection } from "#ui/pages/ScheduledTransactionsSection.ts";
import { clearCachedTeamLayout } from "#ui/pages/teams/teamSkeletonCache.ts";
import { AccountExportStatusQuery } from "#ui/queries/AccountQueries.ts";
import { AppQueryError, unwrapUseCase } from "#ui/queries/schema.ts";
import { SignInSessionsQuery } from "#ui/queries/SessionQueries.ts";
import {
  AccountExportTag,
  ConnectionsTag,
  FeedbackTag,
  SessionTag,
  SignInSessionsTag,
  TeamsTag,
  TransactionsTag,
} from "#ui/queries/tags.ts";
import { AppRoute } from "#ui/routes.ts";
import { AuthClient } from "#ui/session/authClient.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Badge } from "#ui/shared-ui/Badge.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { EmptyState, LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { ConfirmPrompt } from "#ui/shared-ui/ConfirmDialog.ts";
import { DownloadLink } from "#ui/shared-ui/DownloadLink.ts";
import { Form } from "#ui/shared-ui/Form.ts";
import { formatReaderTime } from "#ui/shared-ui/formatTime.ts";
import { Fragment } from "#ui/shared-ui/Fragment.ts";
import { IconButton } from "#ui/shared-ui/IconButton.ts";
import { XIcon } from "#ui/shared-ui/icons.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { Page, PageSections } from "#ui/shared-ui/Page.ts";
import { RuleList, RuleListFooter, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { SelectField } from "#ui/shared-ui/SelectField.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextField } from "#ui/shared-ui/TextField.ts";
import { Time } from "#ui/shared-ui/Time.ts";

class SignOutCommand extends Command.Service<SignOutCommand>()("account/SignOutCommand", {
  args: {},
  success: Schema.Void,
  error: Schema.Never,
  invalidates: () => [
    SessionTag,
    SignInSessionsTag,
    AccountExportTag,
    ConnectionsTag,
    TeamsTag,
    TransactionsTag,
    FeedbackTag,
  ],
}) {
  static readonly layer = this.toLayer(
    Effect.map(AuthClient, (auth) => () => auth.signOut().pipe(Effect.catch(() => Effect.void))),
  );
}

class EndSignInSessionCommand extends Command.Service<EndSignInSessionCommand>()(
  "account/EndSignInSessionCommand",
  {
    args: { session: Schema.String },
    success: Schema.Void,
    error: AppQueryError,
    invalidates: () => [SignInSessionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ session }) =>
          unwrapUseCase(api.endSignInSession(session)).pipe(Effect.asVoid),
    ),
  );
}

class EndOtherSignInSessionsCommand extends Command.Service<EndOtherSignInSessionsCommand>()(
  "account/EndOtherSignInSessionsCommand",
  {
    args: {},
    success: Schema.Void,
    error: AppQueryError,
    invalidates: () => [SignInSessionsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) => () => unwrapUseCase(api.endOtherSignInSessions()).pipe(Effect.asVoid),
    ),
  );
}

class RefreshSessionsCommand extends Command.Service<RefreshSessionsCommand>()(
  "account/RefreshSessionsCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
    invalidates: () => [SignInSessionsTag],
  },
) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.void));
}

class RefreshExportStatusCommand extends Command.Service<RefreshExportStatusCommand>()(
  "account/RefreshExportStatusCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
    invalidates: () => [AccountExportTag],
  },
) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.void));
}

class EraseAccountCommand extends Command.Service<EraseAccountCommand>()(
  "account/EraseAccountCommand",
  {
    args: { confirmation: Schema.String },
    success: Schema.Void,
    error: AppQueryError,
    invalidates: () => [
      SessionTag,
      SignInSessionsTag,
      AccountExportTag,
      ConnectionsTag,
      TeamsTag,
      TransactionsTag,
      FeedbackTag,
    ],
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* AppApi;
      const auth = yield* AuthClient;
      return ({ confirmation }) =>
        Effect.gen(function* () {
          yield* unwrapUseCase(api.eraseAccount(confirmation));
          yield* auth.signOut().pipe(Effect.catch(() => Effect.void));
        });
    }),
  );
}

function describeSignInSessionError(error: AppQueryError): {
  readonly kind: "authentication" | "rejected" | "unconfirmed";
  readonly message: string;
} {
  if (error._tag === "AuthenticationRequired") {
    return {
      kind: "authentication",
      message: "Your session has ended. Sign in again to manage your sessions.",
    };
  }
  if (error._tag === "UseCaseRejected" && error.code === "session.input_invalid") {
    return {
      kind: "rejected",
      message: "That session is no longer listed. Refresh the list.",
    };
  }
  return {
    kind: "unconfirmed",
    message: "We could not confirm that the session ended. Refresh the list before trying again.",
  };
}

function describeExportStatusError(error: AppQueryError): string {
  if (error._tag === "AuthenticationRequired") {
    return "Your session has ended. Sign in again to check your download.";
  }
  return "We could not check your download. Refresh the page to try again.";
}

function describeErasureError(error: AppQueryError): {
  readonly kind: "authentication" | "rejected" | "unconfirmed";
  readonly message: string;
} {
  if (error._tag === "AuthenticationRequired") {
    return {
      kind: "authentication",
      message: "Your session has ended. Sign in again to erase your account.",
    };
  }
  if (error._tag === "UseCaseRejected") {
    switch (error.code) {
      case "account.confirmation_mismatch":
        return { kind: "rejected", message: "That phrase did not match. Nothing was deleted." };
      case "account.export_required":
        return {
          kind: "rejected",
          message: "Nothing was deleted. Take a fresh download, then erase.",
        };
      default:
        break;
    }
  }
  return {
    kind: "unconfirmed",
    message:
      "We could not confirm the account was erased. Sign in again to check before trying again.",
  };
}

function freshnessWindow(minutes: number): string {
  return minutes === 60 ? "hour" : `${minutes} minutes`;
}

function freshnessPhrase(minutes: number): string {
  return minutes === 60 ? "an hour" : `${minutes} minutes`;
}

function recordCountLabel(records: number): string {
  return records === 1 ? "1 record" : `${records} records`;
}

function isThemePreference(value: string): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

const themeOptions: ReadonlyArray<{ readonly value: ThemePreference; readonly label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const StoredFeedbackSchema = Schema.Struct({
  type: Schema.Literals(["success", "attention", "pending"]),
  message: Schema.String,
  needsSignIn: Schema.Boolean,
});

const AccountContentModel = Schema.Struct({
  signingOut: Schema.Boolean,
  endingId: Schema.optional(Schema.String),
  endingOthers: Schema.Boolean,
  sessionFeedback: Schema.optional(StoredFeedbackSchema),
  confirmation: Schema.String,
  confirmationError: Schema.optional(Schema.String),
  erasing: Schema.Boolean,
  accountFeedback: Schema.optional(StoredFeedbackSchema),
});

const AccountContentMessage = UiSchema.TaggedEnum({
  ChangeTheme: { value: Schema.String },
  SignOut: {},
  SignedOut: {},
  EndSession: { id: Schema.String },
  EndSessionSucceeded: {},
  EndSessionFailed: { message: Schema.String, needsSignIn: Schema.Boolean },
  EndOtherSessions: {},
  EndOtherSessionsSucceeded: {},
  EndOtherSessionsFailed: { message: Schema.String, needsSignIn: Schema.Boolean },
  RefreshSessions: {},
  RefreshExportStatus: {},
  ConfirmationChanged: { value: Schema.String },
  SubmitErase: {},
  EraseSucceeded: {},
  EraseFailed: { message: Schema.String, needsSignIn: Schema.Boolean },
  GoToSignIn: {},
});

const AccountContentBase = Html.component({
  name: "AccountContent",
  model: AccountContentModel,
  message: AccountContentMessage,
  reads: {
    theme: {
      owner: ThemeProvider,
      optional: true,
    },
  },
  queries: {
    sessions: {
      query: SignInSessionsQuery,
      args: () => ({}),
    },
    exportStatus: {
      query: AccountExportStatusQuery,
      args: () => ({}),
    },
  },
}).make({
  init: () => ({
    signingOut: false,
    endingOthers: false,
    confirmation: "",
    erasing: false,
  }),
  update: ($, message) =>
    AccountContentMessage.match(message, {
      ChangeTheme: ({ value }) =>
        isThemePreference(value)
          ? $.send(ThemeProvider, ThemeProviderMessage.SetPreference({ preference: value }))
          : $.model,
      SignOut: () =>
        $.model.signingOut
          ? $.model
          : $.evolve({ signingOut: true }).run(
              SignOutCommand.make({}).pipe(Command.as(AccountContentMessage.SignedOut())),
            ),
      SignedOut: () => {
        clearCachedTeamLayout();
        return $.evolve({ signingOut: false }).run(
          Router.replace(AppRoute, AppRoute.Landing()).pipe(Command.asNoop),
        );
      },
      EndSession: ({ id }) =>
        $.evolve({ endingId: id, sessionFeedback: undefined }).run(
          EndSignInSessionCommand.make({ session: id }).pipe(
            Command.match({
              onSuccess: () => AccountContentMessage.EndSessionSucceeded(),
              onFailure: (error) => {
                const failure = describeSignInSessionError(error);
                return AccountContentMessage.EndSessionFailed({
                  message: failure.message,
                  needsSignIn: failure.kind === "authentication",
                });
              },
            }),
          ),
        ),
      EndSessionSucceeded: () =>
        $.evolve({
          endingId: undefined,
          sessionFeedback: {
            type: "success",
            message: "That session ended. The device must sign in again.",
            needsSignIn: false,
          },
        }),
      EndSessionFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          endingId: undefined,
          sessionFeedback: { type: "attention", message: errorMessage, needsSignIn },
        }),
      EndOtherSessions: () =>
        $.evolve({ endingOthers: true, sessionFeedback: undefined }).run(
          EndOtherSignInSessionsCommand.make({}).pipe(
            Command.match({
              onSuccess: () => AccountContentMessage.EndOtherSessionsSucceeded(),
              onFailure: (error) => {
                const failure = describeSignInSessionError(error);
                return AccountContentMessage.EndOtherSessionsFailed({
                  message: failure.message,
                  needsSignIn: failure.kind === "authentication",
                });
              },
            }),
          ),
        ),
      EndOtherSessionsSucceeded: () =>
        $.evolve({
          endingOthers: false,
          sessionFeedback: {
            type: "success",
            message: "Every other session ended. Those devices must sign in again.",
            needsSignIn: false,
          },
        }),
      EndOtherSessionsFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          endingOthers: false,
          sessionFeedback: { type: "attention", message: errorMessage, needsSignIn },
        }),
      RefreshSessions: () => $.run(RefreshSessionsCommand.make({}).pipe(Command.asNoop)),
      RefreshExportStatus: () => $.run(RefreshExportStatusCommand.make({}).pipe(Command.asNoop)),
      ConfirmationChanged: ({ value }) =>
        $.evolve({ confirmation: value, confirmationError: undefined }),
      SubmitErase: () => {
        if ($.model.erasing) {
          return $.model;
        }
        if (!isErasureConfirmation($.model.confirmation)) {
          return $.evolve({
            accountFeedback: undefined,
            confirmationError: "That phrase did not match. Nothing was deleted.",
          });
        }
        return $.evolve({
          erasing: true,
          confirmationError: undefined,
          accountFeedback: {
            type: "pending",
            message: "Erasing your account…",
            needsSignIn: false,
          },
        }).run(
          EraseAccountCommand.make({ confirmation: $.model.confirmation }).pipe(
            Command.match({
              onSuccess: () => AccountContentMessage.EraseSucceeded(),
              onFailure: (error) => {
                const failure = describeErasureError(error);
                return AccountContentMessage.EraseFailed({
                  message: failure.message,
                  needsSignIn: failure.kind === "authentication",
                });
              },
            }),
          ),
        );
      },
      EraseSucceeded: () => {
        clearCachedTeamLayout();
        return $.evolve({ erasing: false }).run(
          Router.replace(AppRoute, AppRoute.Erased()).pipe(Command.asNoop),
        );
      },
      EraseFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          erasing: false,
          accountFeedback: { type: "attention", message: errorMessage, needsSignIn },
        }).run(RefreshExportStatusCommand.make({}).pipe(Command.asNoop)),
      GoToSignIn: () =>
        $.run(
          Router.push(AppRoute, AppRoute.Auth({ search: { redirect: "/account" } })).pipe(
            Command.asNoop,
          ),
        ),
    }),
  view: (h, model) => {
    const sessionsQuery = h.queries.sessions;
    const sessions = sessionsQuery._tag === "Success" ? sessionsQuery.value.sessions : [];
    const otherSessions = sessions.filter((session) => !session.current);
    const sessionsLoading = sessionsQuery._tag === "Initial";
    const sessionsFailed = sessionsQuery._tag === "Failure";

    const exportQuery = h.queries.exportStatus;
    const exportStatus = exportQuery._tag === "Success" ? exportQuery.value : undefined;
    const exportLoading = exportQuery._tag === "Initial";
    const exportFailureMessage = (() => {
      if (exportQuery._tag !== "Failure") {
        return undefined;
      }
      const error = Cause.findErrorOption(exportQuery.cause);
      return error._tag === "Some"
        ? describeExportStatusError(error.value)
        : "We could not check your download. Refresh the page to try again.";
    })();

    const toFeedback = (
      stored: typeof StoredFeedbackSchema.Type | undefined,
    ): ActionFeedbackState<typeof AccountContentMessage.Type> | undefined => {
      if (stored === undefined) {
        return undefined;
      }
      if (stored.type === "pending") {
        return { type: "pending", message: stored.message };
      }
      return {
        type: stored.type,
        message: stored.message,
        ...(stored.needsSignIn
          ? {
              recovery: {
                label: "Sign in again",
                onPress: AccountContentMessage.GoToSignIn(),
              },
            }
          : {}),
      };
    };

    return Page(h, {
      lede: "Manage your connections, sign-in sessions, and data.",
      title: "Account",
      children: PageSections(h, {
        children: [
          Stack(h, {
            as: "section",
            gap: "md",
            labelledBy: "appearance-title",
            children: [
              SectionTitle(h, { id: "appearance-title", children: "Appearance" }),
              RuleList(h, {
                children: [
                  RuleListItem(h, {
                    key: "theme",
                    dense: true,
                    layout: "columns",
                    children: [
                      Stack(h, {
                        gap: "2xs",
                        children: [
                          Text(h, { type: "body-strong", children: "Theme" }),
                          Text(h, {
                            type: "meta",
                            tone: "muted",
                            children: "System follows your device's light or dark setting.",
                          }),
                        ],
                      }),
                      Inline(h, {
                        gap: "sm",
                        justify: "end",
                        fullWidthOnSmall: true,
                        children: SelectField(h, {
                          key: "theme-select",
                          name: "theme",
                          ariaLabel: "Theme",
                          options: themeOptions,
                          value: h.reads.theme?.preference ?? "system",
                          onUpdate: ({ value }) => AccountContentMessage.ChangeTheme({ value }),
                        }),
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
          ScheduledTransactionsSection(h, { key: "scheduled-transactions-section" }),
          ConnectionsSection(h, { key: "connections-section" }),
          Stack(h, {
            as: "section",
            gap: "md",
            labelledBy: "sign-in-sessions-title",
            children: [
              SectionTitle(h, { id: "sign-in-sessions-title", children: "Sign-in sessions" }),
              sessionsLoading
                ? LoadingState(h, {
                    label: "Loading sessions",
                    children: "Loading your sessions…",
                  })
                : sessionsFailed
                  ? ActionFeedback(h, {
                      feedback: {
                        type: "attention",
                        message: "We could not load your sessions.",
                        recovery: {
                          label: "Refresh",
                          onPress: AccountContentMessage.RefreshSessions(),
                        },
                      },
                    })
                  : sessions.length === 0
                    ? EmptyState(h, {
                        title: "No sessions listed.",
                        children: "Sign in again to see where this account is signed in.",
                      })
                    : Stack(h, {
                        gap: "none",
                        children: [
                          RuleList(h, {
                            children: sessions.map((session) =>
                              RuleListItem(h, {
                                key: session.id,
                                dense: true,
                                layout: "columns",
                                children: [
                                  Stack(h, {
                                    gap: "2xs",
                                    children: [
                                      Inline(h, {
                                        gap: "sm",
                                        children: [
                                          Text(h, {
                                            as: "span",
                                            type: "body-strong",
                                            children: session.device,
                                          }),
                                          session.current &&
                                            Badge(h, {
                                              tone: "neutral",
                                              children: "This device",
                                            }),
                                        ],
                                      }),
                                      Text(h, {
                                        type: "meta",
                                        tone: "muted",
                                        children: [
                                          "Started ",
                                          Time(h, {
                                            datetime: session.startedAt,
                                            children: formatReaderTime(session.startedAt),
                                          }),
                                          " · Last used ",
                                          Time(h, {
                                            datetime: session.lastUsedAt,
                                            children: formatReaderTime(session.lastUsedAt),
                                          }),
                                        ],
                                      }),
                                    ],
                                  }),
                                  Inline(h, {
                                    gap: "sm",
                                    justify: "end",
                                    fullWidthOnSmall: true,
                                    children: !session.current
                                      ? IconButton(h, {
                                          disabled:
                                            model.endingOthers ||
                                            model.signingOut ||
                                            (model.endingId !== undefined &&
                                              model.endingId !== session.id),
                                          label: `End the ${session.device} session`,
                                          state: model.endingId === session.id ? "working" : "idle",
                                          onPress: AccountContentMessage.EndSession({
                                            id: session.id,
                                          }),
                                          children: XIcon(h, { size: "md" }),
                                        })
                                      : Button(h, {
                                          disabled:
                                            model.endingOthers || model.endingId !== undefined,
                                          state: model.signingOut ? "working" : "idle",
                                          variant: "secondary",
                                          onPress: AccountContentMessage.SignOut(),
                                          children: "Sign out this device",
                                        }),
                                  }),
                                ],
                              }),
                            ),
                          }),
                          otherSessions.length > 0 &&
                            RuleListFooter(h, {
                              children: [
                                Stack(h, {
                                  gap: "2xs",
                                  children: [
                                    Text(h, {
                                      type: "body-strong",
                                      children: "Other devices",
                                    }),
                                    Text(h, {
                                      type: "meta",
                                      tone: "muted",
                                      children:
                                        "Sign out every device except this one. Times can lag by up to five minutes.",
                                    }),
                                  ],
                                }),
                                Inline(h, {
                                  gap: "sm",
                                  justify: "end",
                                  fullWidthOnSmall: true,
                                  children: ConfirmPrompt(h, {
                                    key: "end-other-sessions",
                                    props: {
                                      title: "End every other session?",
                                      description: "Other devices will need to sign in again.",
                                      confirmLabel: "End other sessions",
                                      triggerLabel: "End all other sessions",
                                      triggerVariant: "quiet",
                                      triggerTone: "danger",
                                      triggerDisabled:
                                        model.signingOut || model.endingId !== undefined,
                                      triggerState: model.endingOthers ? "working" : "idle",
                                    },
                                    onEmit: {
                                      Confirmed: () => AccountContentMessage.EndOtherSessions(),
                                      Cancelled: () => undefined,
                                    },
                                  }),
                                }),
                              ],
                            }),
                        ],
                      }),
              otherSessions.length === 0 &&
                Text(h, {
                  type: "meta",
                  tone: "muted",
                  children: "Times can lag by up to five minutes.",
                }),
              ActionFeedback(h, { feedback: toFeedback(model.sessionFeedback) }),
            ],
          }),
          Stack(h, {
            as: "section",
            gap: "md",
            labelledBy: "data-title",
            children: [
              SectionTitle(h, { id: "data-title", children: "Your data" }),
              RuleList(h, {
                children: [
                  RuleListItem(h, {
                    key: "export-data",
                    dense: true,
                    layout: "columns",
                    children: [
                      Stack(h, {
                        gap: "2xs",
                        children: [
                          Text(h, { type: "body-strong", children: "Export your data" }),
                          Text(h, {
                            type: "meta",
                            tone: "muted",
                            children:
                              "Download a copy of your account, connections, teams, lineup runs, transaction proposals, feedback, and sign-in records. Passwords, sign-in sessions, and agent tokens stay out.",
                          }),
                          exportStatus?.latest !== undefined &&
                            Text(h, {
                              type: "meta",
                              tone: "muted",
                              children: [
                                "Last download ",
                                Time(h, {
                                  datetime: exportStatus.latest.takenAt,
                                  children: formatReaderTime(exportStatus.latest.takenAt),
                                }),
                                ` · ${recordCountLabel(exportStatus.latest.records)} · counts for ${freshnessPhrase(exportStatus.freshForMinutes)}.`,
                              ],
                            }),
                        ],
                      }),
                      Inline(h, {
                        gap: "sm",
                        justify: "end",
                        fullWidthOnSmall: true,
                        children: DownloadLink(h, {
                          href: accountExportPath,
                          children: "Download your data",
                        }),
                      }),
                    ],
                  }),
                  RuleListItem(h, {
                    key: "erase-account",
                    dense: true,
                    layout: "stack",
                    children: [
                      Stack(h, {
                        gap: "sm",
                        children: [
                          Stack(h, {
                            gap: "2xs",
                            children: [
                              Text(h, { type: "body-strong", children: "Erase account" }),
                              Text(h, {
                                type: "meta",
                                tone: "muted",
                                children:
                                  "Erasing deletes everything in that download, every sign-in session, and every agent grant immediately and cannot be undone.",
                              }),
                            ],
                          }),
                          exportLoading
                            ? Text(h, {
                                type: "meta",
                                tone: "muted",
                                children: "Checking your download…",
                              })
                            : exportFailureMessage !== undefined
                              ? ActionFeedback(h, {
                                  feedback: {
                                    type: "attention",
                                    message: exportFailureMessage,
                                    recovery: {
                                      label: "Check again",
                                      onPress: AccountContentMessage.RefreshExportStatus(),
                                    },
                                  },
                                })
                              : exportStatus?.usable === true
                                ? Fragment(h, {
                                    children: [
                                      Text(h, {
                                        type: "meta",
                                        children:
                                          "Your download is ready. After erasing, it is the only copy.",
                                      }),
                                      Form(h, {
                                        key: "erase-form",
                                        gap: "md",
                                        onSubmit: AccountContentMessage.SubmitErase(),
                                        children: [
                                          TextField(h, {
                                            key: "erase-confirmation",
                                            name: "confirmation",
                                            autocomplete: "off",
                                            error: model.confirmationError,
                                            label: "Type erase my account to confirm",
                                            value: model.confirmation,
                                            onUpdate: ({ value }) =>
                                              AccountContentMessage.ConfirmationChanged({ value }),
                                          }),
                                          Inline(h, {
                                            gap: "sm",
                                            children: Button(h, {
                                              state: model.erasing ? "working" : "idle",
                                              tone: "danger",
                                              type: "submit",
                                              variant: "primary",
                                              children: "Erase my account",
                                            }),
                                          }),
                                        ],
                                      }),
                                    ],
                                  })
                                : exportStatus?.latest !== undefined
                                  ? Text(h, {
                                      type: "meta",
                                      tone: "muted",
                                      children: [
                                        "Your last download was ",
                                        Time(h, {
                                          datetime: exportStatus.latest.takenAt,
                                          children: formatReaderTime(exportStatus.latest.takenAt),
                                        }),
                                        ", and it is too old to use. Download a fresh copy above before erasing.",
                                      ],
                                    })
                                  : Text(h, {
                                      type: "meta",
                                      tone: "muted",
                                      children: `Download a copy above before erasing; it must be from the last ${freshnessWindow(exportStatus?.freshForMinutes ?? 60)}.`,
                                    }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
              ActionFeedback(h, { feedback: toFeedback(model.accountFeedback) }),
            ],
          }),
        ],
      }),
    });
  },
});

export const AccountPage = AccountContentBase.pipe(
  Component.provide(
    Layer.mergeAll(
      SignInSessionsQuery.layer,
      AccountExportStatusQuery.layer,
      SignOutCommand.layer,
      EndSignInSessionCommand.layer,
      EndOtherSignInSessionsCommand.layer,
      RefreshSessionsCommand.layer,
      RefreshExportStatusCommand.layer,
      EraseAccountCommand.layer,
    ),
  ),
);
