import { Command, Component, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { FeedbackKind, FeedbackStatus } from "@lineupkeep/backend/feedback/Feedback";
import { Effect, Layer, Schema } from "effect";

import type {
  FeedbackContextView,
  FeedbackDraftData,
  FeedbackReportView,
} from "#contracts/feedback/feedbackContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { AppShell } from "#ui/app-shell/AppShell.ts";
import { UnsavedChangesProvider } from "#ui/app-shell/UnsavedChanges.ts";
import { FeedbackListQuery } from "#ui/queries/FeedbackQueries.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { FeedbackTag } from "#ui/queries/tags.ts";
import { AppRoute, FeedbackSurfaceSchema } from "#ui/routes.ts";
import { ActionBar } from "#ui/shared-ui/ActionBar.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { EmptyState, LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { Form } from "#ui/shared-ui/Form.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { Page, PageSections } from "#ui/shared-ui/Page.ts";
import { RuleList, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { SelectField } from "#ui/shared-ui/SelectField.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextArea } from "#ui/shared-ui/TextArea.ts";
import { TextField } from "#ui/shared-ui/TextField.ts";

const feedbackKinds = [
  "bug",
  "data-issue",
  "friction",
  "wishlist",
  "other",
] as const satisfies ReadonlyArray<FeedbackKind>;

const FeedbackKindOrEmptySchema = Schema.Literals([
  "",
  "bug",
  "data-issue",
  "friction",
  "wishlist",
  "other",
]);

const titleLimit = 120;
const bodyLimit = 4_000;

function isFeedbackKind(value: string): value is FeedbackKind {
  return (feedbackKinds as ReadonlyArray<string>).includes(value);
}

function feedbackKindLabel(kind: FeedbackKind): string {
  switch (kind) {
    case "bug":
      return "Bug";
    case "data-issue":
      return "Wrong data";
    case "friction":
      return "Difficult to use";
    case "wishlist":
      return "Idea";
    case "other":
      return "Other";
  }
}

function feedbackStatusLabel(status: FeedbackStatus): string {
  switch (status) {
    case "open":
      return "Open";
    case "acknowledged":
      return "Acknowledged";
    case "resolved":
      return "Resolved";
    case "wontfix":
      return "Not planned";
  }
}

function feedbackStatusDetail(report: FeedbackReportView): string {
  switch (report.status) {
    case "open":
      return "Received. Nobody has reviewed it yet.";
    case "acknowledged":
      return "Reviewed and being worked on.";
    case "resolved":
      return report.resolutionNote === undefined
        ? "Closed as resolved."
        : `Resolved: ${report.resolutionNote}`;
    case "wontfix":
      return report.resolutionNote === undefined
        ? "Closed as not planned."
        : `Not planned: ${report.resolutionNote}`;
  }
}

function feedbackContextSummary(
  context: FeedbackContextView,
  teamName?: string,
): string | undefined {
  if (context.surface === "team" || (context.surface === undefined && context.team !== undefined)) {
    return teamName === undefined ? "Report about this team." : `Report about ${teamName}.`;
  }
  switch (context.surface) {
    case "run":
      return "About this lineup run";
    case "teams":
      return "About the teams list";
    case "connections":
      return "About connections";
    case "mcp":
      return "About an MCP client";
    case "app":
      return "About the app";
    case undefined:
      return undefined;
  }
}

function formatFeedbackDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function describeFeedbackQueryError(error: AppQueryError): {
  readonly kind: "authentication" | "rejected" | "unconfirmed";
  readonly message: string;
} {
  if (error._tag === "AuthenticationRequired") {
    return {
      kind: "authentication",
      message: "Your session has ended. Sign in again to send this report.",
    };
  }
  if (error._tag === "UseCaseRejected") {
    switch (error.code) {
      case "feedback.rate_limited":
        return {
          kind: "rejected",
          message:
            "You have sent several reports in the last hour. Try again a little later; your draft is still here.",
        };
      case "feedback.content_invalid":
      case "feedback.input_invalid":
        return {
          kind: "rejected",
          message: "Check the kind, title, and details, then send the report again.",
        };
      default:
        break;
    }
  }
  return {
    kind: "unconfirmed",
    message: "We could not confirm the report was recorded. Check your reports before resending.",
  };
}

class SubmitFeedbackCommand extends Command.Service<SubmitFeedbackCommand>()(
  "feedback/SubmitFeedbackCommand",
  {
    args: {
      submission: jsonView<FeedbackDraftData>(),
    },
    success: Schema.Void,
    error: AppQueryError,
    invalidates: () => [FeedbackTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ submission }) =>
          unwrapUseCase(api.submitFeedback(submission)).pipe(Effect.asVoid),
    ),
  );
}

class RefreshFeedbackCommand extends Command.Service<RefreshFeedbackCommand>()(
  "feedback/RefreshFeedbackCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
    invalidates: () => [FeedbackTag],
  },
) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.void));
}

const FeedbackPageProps = Schema.Struct({
  surface: Schema.optional(FeedbackSurfaceSchema),
  team: Schema.optional(Schema.String),
  teamName: Schema.optional(Schema.String),
});

const FeedbackStoredBannerSchema = Schema.Struct({
  type: Schema.Literals(["success", "attention", "pending"]),
  message: Schema.String,
  needsSignIn: Schema.Boolean,
});

const FeedbackContentModel = Schema.Struct({
  kind: FeedbackKindOrEmptySchema,
  title: Schema.String,
  body: Schema.String,
  initialTitle: Schema.String,
  kindError: Schema.optional(Schema.String),
  titleError: Schema.optional(Schema.String),
  bodyError: Schema.optional(Schema.String),
  submitting: Schema.Boolean,
  feedback: Schema.optional(FeedbackStoredBannerSchema),
});

const FeedbackContentMessage = UiSchema.TaggedEnum({
  KindChanged: { value: Schema.String },
  TitleChanged: { value: Schema.String },
  BodyChanged: { value: Schema.String },
  Submit: {},
  SubmitSucceeded: {},
  SubmitFailed: { message: Schema.String, needsSignIn: Schema.Boolean },
  Refresh: {},
  GoToSignIn: {},
});

function buildContext(input: typeof FeedbackPageProps.Type): FeedbackContextView {
  return {
    ...(input.surface === undefined ? {} : { surface: input.surface }),
    ...(input.team === undefined ? {} : { team: input.team }),
  };
}

function hasContext(context: FeedbackContextView): boolean {
  return (
    context.tool !== undefined ||
    context.team !== undefined ||
    context.client !== undefined ||
    context.surface !== undefined
  );
}

function initialFeedbackTitle(teamName: string | undefined): string {
  return teamName === undefined || teamName.trim() === "" ? "" : `Problem with ${teamName.trim()}`;
}

const FeedbackContentBase = Html.component({
  name: "FeedbackContent",
  props: FeedbackPageProps,
  model: FeedbackContentModel,
  message: FeedbackContentMessage,
  reads: {
    unsaved: {
      owner: UnsavedChangesProvider,
      optional: true,
      report: (model) =>
        model.kind !== "" || model.title !== model.initialTitle || model.body.trim() !== "",
    },
  },
  queries: {
    reports: {
      query: FeedbackListQuery,
      args: () => ({}),
    },
  },
}).make({
  init: ({ props }) => {
    const initialTitle = initialFeedbackTitle(props.teamName);
    return {
      kind: "",
      title: initialTitle,
      body: "",
      initialTitle,
      submitting: false,
    };
  },
  update: ($, message) =>
    FeedbackContentMessage.match(message, {
      KindChanged: ({ value }) =>
        $.evolve({
          kind: isFeedbackKind(value) ? value : "",
          kindError: undefined,
        }),
      TitleChanged: ({ value }) => $.evolve({ title: value, titleError: undefined }),
      BodyChanged: ({ value }) => $.evolve({ body: value, bodyError: undefined }),
      Submit: () => {
        if ($.model.submitting) {
          return $.model;
        }
        const trimmedTitle = $.model.title.trim();
        const trimmedBody = $.model.body.trim();
        const kindError = $.model.kind === "" ? "Choose what kind of report this is." : undefined;
        const titleError =
          trimmedTitle.length === 0
            ? "Add a short title."
            : trimmedTitle.length > titleLimit
              ? `Keep the title to ${titleLimit} characters or fewer.`
              : undefined;
        const bodyError =
          trimmedBody.length === 0
            ? "Describe what happened."
            : trimmedBody.length > bodyLimit
              ? `Keep the details to ${bodyLimit} characters or fewer.`
              : undefined;

        if (
          $.model.kind === "" ||
          kindError !== undefined ||
          titleError !== undefined ||
          bodyError !== undefined
        ) {
          return $.evolve({
            kindError,
            titleError,
            bodyError,
            feedback: {
              type: "attention",
              message: "Check the highlighted fields.",
              needsSignIn: false,
            },
          });
        }

        const context = buildContext($.props);
        const submission: FeedbackDraftData = {
          kind: $.model.kind,
          title: trimmedTitle,
          body: trimmedBody,
          ...(hasContext(context) ? { context } : {}),
        };

        return $.evolve({
          submitting: true,
          kindError: undefined,
          titleError: undefined,
          bodyError: undefined,
          feedback: {
            type: "pending",
            message: "Sending your report…",
            needsSignIn: false,
          },
        }).run(
          SubmitFeedbackCommand.make({ submission }).pipe(
            Command.match({
              onSuccess: () => FeedbackContentMessage.SubmitSucceeded(),
              onFailure: (error) => {
                const failure = describeFeedbackQueryError(error);
                return FeedbackContentMessage.SubmitFailed({
                  message: failure.message,
                  needsSignIn: failure.kind === "authentication",
                });
              },
            }),
          ),
        );
      },
      SubmitSucceeded: () =>
        $.evolve({
          kind: "",
          title: $.model.initialTitle,
          body: "",
          kindError: undefined,
          titleError: undefined,
          bodyError: undefined,
          submitting: false,
          feedback: {
            type: "success",
            message: "Thanks, your report is recorded.",
            needsSignIn: false,
          },
        }),
      SubmitFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          submitting: false,
          feedback: {
            type: "attention",
            message: errorMessage,
            needsSignIn,
          },
        }),
      Refresh: () => $.run(RefreshFeedbackCommand.make({}).pipe(Command.asNoop)),
      GoToSignIn: () =>
        $.run(
          Router.push(AppRoute, AppRoute.Auth({ search: { redirect: "/feedback" } })).pipe(
            Command.asNoop,
          ),
        ),
    }),
  view: (h, model) => {
    const context = buildContext(h.props);
    const about = feedbackContextSummary(context, h.props.teamName);
    const reportsQuery = h.queries.reports;
    const reports = reportsQuery._tag === "Success" ? reportsQuery.value.reports : [];
    const isLoading = reportsQuery._tag === "Initial";
    const loadFailed = reportsQuery._tag === "Failure";

    const feedback: ActionFeedbackState<typeof FeedbackContentMessage.Type> | undefined =
      model.feedback === undefined
        ? undefined
        : model.feedback.type === "pending"
          ? { type: "pending", message: model.feedback.message }
          : {
              type: model.feedback.type,
              message: model.feedback.message,
              ...(model.feedback.needsSignIn
                ? {
                    recovery: {
                      label: "Sign in again",
                      onPress: FeedbackContentMessage.GoToSignIn(),
                    },
                  }
                : {}),
            };

    return Page(h, {
      lede: "Report a bug, wrong data, or anything that got in your way. Agents can send reports for this account too.",
      title: "Feedback",
      children: PageSections(h, {
        children: [
          Stack(h, {
            as: "section",
            gap: "md",
            labelledBy: "feedback-form-title",
            children: [
              SectionTitle(h, { id: "feedback-form-title", children: "Send a report" }),
              about !== undefined && Text(h, { type: "body", children: about }),
              Form(h, {
                key: "feedback-form",
                gap: "md",
                onSubmit: FeedbackContentMessage.Submit(),
                children: [
                  SelectField(h, {
                    key: "feedback-kind",
                    name: "kind",
                    description: "Choose the closest match.",
                    error: model.kindError,
                    label: "Kind",
                    options: feedbackKinds.map((kind) => ({
                      value: kind,
                      label: feedbackKindLabel(kind),
                    })),
                    placeholder: "Choose a kind",
                    value: model.kind,
                    onUpdate: ({ value }) => FeedbackContentMessage.KindChanged({ value }),
                  }),
                  TextField(h, {
                    key: "feedback-title",
                    name: "title",
                    autocomplete: "off",
                    description: `Keep it short, up to ${titleLimit} characters.`,
                    error: model.titleError,
                    label: "Title",
                    value: model.title,
                    onUpdate: ({ value }) => FeedbackContentMessage.TitleChanged({ value }),
                  }),
                  TextArea(h, {
                    key: "feedback-body",
                    name: "body",
                    description: `What you did, what happened, and what you expected, up to ${bodyLimit} characters.`,
                    error: model.bodyError,
                    label: "Details",
                    value: model.body,
                    onUpdate: ({ value }) => FeedbackContentMessage.BodyChanged({ value }),
                  }),
                  Text(h, {
                    type: "meta",
                    tone: "muted",
                    children:
                      "Do not include passwords or sign-in details. Reports are stored as plain text, and only this account can read them.",
                  }),
                  ActionBar(h, {
                    primary: Button(h, {
                      state: model.submitting ? "working" : "idle",
                      type: "submit",
                      children: "Send report",
                    }),
                  }),
                ],
              }),
              ActionFeedback(h, { feedback }),
            ],
          }),
          Stack(h, {
            as: "section",
            gap: "md",
            labelledBy: "feedback-reports-title",
            children: [
              SectionTitle(h, {
                id: "feedback-reports-title",
                action: Button(h, {
                  variant: "quiet",
                  onPress: FeedbackContentMessage.Refresh(),
                  children: "Refresh",
                }),
                children: "Your reports",
              }),
              isLoading
                ? LoadingState(h, {
                    label: "Loading reports",
                    children: "Loading your reports…",
                  })
                : loadFailed
                  ? ActionFeedback(h, {
                      feedback: {
                        type: "attention",
                        message: "We could not load your reports.",
                        recovery: {
                          label: "Refresh",
                          onPress: FeedbackContentMessage.Refresh(),
                        },
                      },
                    })
                  : reports.length === 0
                    ? EmptyState(h, {
                        title: "No reports yet.",
                        children: "Send one above to track it here.",
                      })
                    : RuleList(h, {
                        children: reports.map((report) => {
                          const reportAbout = feedbackContextSummary(report.context);
                          return RuleListItem(h, {
                            key: report.id,
                            children: [
                              Inline(h, {
                                gap: "sm",
                                children: [
                                  Text(h, { type: "body-strong", children: report.title }),
                                  Text(h, {
                                    as: "span",
                                    type: "meta",
                                    tone: "muted",
                                    children: `${feedbackKindLabel(report.kind)} · ${feedbackStatusLabel(report.status)}`,
                                  }),
                                ],
                              }),
                              Text(h, {
                                type: "meta",
                                tone: "muted",
                                wrap: "preserve",
                                children: report.body,
                              }),
                              Text(h, {
                                type: "meta",
                                tone: "muted",
                                children: feedbackStatusDetail(report),
                              }),
                              Inline(h, {
                                gap: "sm",
                                children: [
                                  Text(h, {
                                    as: "span",
                                    numeric: true,
                                    type: "meta",
                                    tone: "muted",
                                    children: `Reported ${formatFeedbackDate(report.createdAt)}`,
                                  }),
                                  reportAbout !== undefined &&
                                    Text(h, {
                                      as: "span",
                                      type: "meta",
                                      tone: "muted",
                                      children: reportAbout,
                                    }),
                                  Text(h, {
                                    as: "span",
                                    type: "meta",
                                    tone: "muted",
                                    children: `From ${report.submitter === "agent" ? "an agent" : "this account"}`,
                                  }),
                                ],
                              }),
                            ],
                          });
                        }),
                      }),
              Text(h, {
                type: "meta",
                tone: "muted",
                children: "Closed reports are removed after 180 days.",
              }),
            ],
          }),
        ],
      }),
    });
  },
});

const FeedbackContent = FeedbackContentBase.pipe(
  Component.provide(
    Layer.mergeAll(
      FeedbackListQuery.layer,
      SubmitFeedbackCommand.layer,
      RefreshFeedbackCommand.layer,
    ),
  ),
);

export const FeedbackPage = Html.component({
  name: "FeedbackPage",
  props: FeedbackPageProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.Feedback({
          search: {
            ...(h.props.surface === undefined ? {} : { surface: h.props.surface }),
            ...(h.props.team === undefined ? {} : { team: h.props.team }),
            ...(h.props.teamName === undefined ? {} : { teamName: h.props.teamName }),
          },
        }),
      },
      slots: {
        body: FeedbackContent(h, {
          key: "content",
          props: h.props,
        }),
      },
    }),
});
