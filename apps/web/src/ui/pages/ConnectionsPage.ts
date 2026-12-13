import { Command, Component, Router, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema, Stream } from "effect";

import type { StartHostedLinkingView } from "#contracts/connections/connectionContract.ts";
import {
  hostedBrowserProvider,
  type HostedBrowserInput,
  type HostedBrowserMessage,
  type HostedBrowserRefusalReason,
  type HostedBrowserStatus,
  maximumHostedBrowserTextLength,
  viewportProfileForClientWidth,
  viewportSize,
} from "#contracts/connections/hostedBrowserProtocol.ts";
import { providerDisplayName } from "#contracts/connections/providerLabels.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { HostedBrowserClient } from "#ui/pages/hostedBrowserClient.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { ConnectionsTag, TeamsTag } from "#ui/queries/tags.ts";
import { AppRoute } from "#ui/routes.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { BrowserFrame, type BrowserFrameEvent } from "#ui/shared-ui/BrowserFrame.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { Disclosure } from "#ui/shared-ui/Disclosure.ts";
import { formatReaderTime } from "#ui/shared-ui/formatTime.ts";
import { Fragment } from "#ui/shared-ui/Fragment.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { Page } from "#ui/shared-ui/Page.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { Time } from "#ui/shared-ui/Time.ts";

class StartHostedLinkingCommand extends Command.Service<StartHostedLinkingCommand>()(
  "connections/StartHostedLinkingCommand",
  {
    args: {
      provider: Schema.String,
      connectionId: Schema.optional(Schema.String),
      entry: Schema.optional(Schema.String),
    },
    success: jsonView<StartHostedLinkingView>(),
    error: AppQueryError,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => ({ provider, connectionId, entry }) => {
      const width = typeof window === "undefined" ? 1280 : window.innerWidth;
      return unwrapUseCase(
        api.startHostedLinking({
          provider,
          viewport: viewportProfileForClientWidth(width),
          ...(connectionId === undefined ? {} : { connectionId }),
          ...(entry === undefined ? {} : { entry }),
        }),
      );
    }),
  );
}

class CancelHostedLinkingCommand extends Command.Service<CancelHostedLinkingCommand>()(
  "connections/CancelHostedLinkingCommand",
  {
    args: { id: Schema.String },
    success: Schema.Void,
    error: AppQueryError,
    invalidates: () => [ConnectionsTag, TeamsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ id }) =>
          unwrapUseCase(api.cancelHostedLinking({ id })).pipe(Effect.asVoid),
    ),
  );
}

class RefreshAfterLinkingCommand extends Command.Service<RefreshAfterLinkingCommand>()(
  "connections/RefreshAfterLinkingCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
    invalidates: () => [ConnectionsTag, TeamsTag],
  },
) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.void));
}

class SendHostedInputCommand extends Command.Service<SendHostedInputCommand>()(
  "connections/SendHostedInputCommand",
  {
    args: {
      sessionId: Schema.String,
      input: jsonView<HostedBrowserInput>(),
    },
    success: Schema.Void,
    error: Schema.Never,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(HostedBrowserClient, (client) => ({ sessionId, input }) => {
      if (input._tag === "Text") {
        const chunks: Array<string> = [];
        for (let index = 0; index < input.text.length; index += maximumHostedBrowserTextLength) {
          chunks.push(input.text.slice(index, index + maximumHostedBrowserTextLength));
        }
        return Effect.forEach(chunks, (chunk) =>
          client.send(sessionId, { _tag: "Text", text: chunk }),
        ).pipe(Effect.asVoid);
      }
      return client.send(sessionId, input);
    }),
  );
}

const HostedStatusSchema = Schema.Literals([
  "starting",
  "loading",
  "waiting",
  "two-factor",
  "blocked",
  "identifier-refused",
  "finishing",
]);

const HostedViewportSchema = Schema.Literals(["desktop", "phone"]);

const ConnectionsPageModel = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  streamPath: Schema.optional(Schema.String),
  expiresAt: Schema.optional(Schema.String),
  frameUrl: Schema.optional(Schema.String),
  status: HostedStatusSchema,
  viewportProfile: HostedViewportSchema,
  selectedEntry: Schema.optional(Schema.String),
  codeEntryOpen: Schema.Boolean,
  codeValue: Schema.String,
  starting: Schema.Boolean,
  ready: Schema.Boolean,
  failureMessage: Schema.optional(Schema.String),
});

const ConnectionsPageMessage = UiSchema.TaggedEnum({
  Start: { entry: Schema.optional(Schema.String) },
  SwitchEntry: { entry: Schema.optional(Schema.String) },
  StartSucceeded: {
    sessionId: Schema.String,
    streamPath: Schema.String,
    expiresAt: Schema.String,
    viewport: HostedViewportSchema,
  },
  StartFailed: { message: Schema.String },
  StreamStatus: { status: HostedStatusSchema },
  StreamFrame: { url: Schema.String },
  StreamRefused: { message: Schema.String },
  StreamReady: {},
  LinkedRefreshed: {},
  StreamFailed: { message: Schema.String },
  StreamExpired: {},
  StreamDisconnected: {},
  StreamError: {},
  Cancel: {},
  CancelFailed: { message: Schema.String },
  ToggleCodeEntry: {},
  CodeChanged: { value: Schema.String },
  SubmitCode: {},
  BrowserInput: { input: jsonView<HostedBrowserInput>() },
  BackToAccount: {},
});

const AutoStartHostedLinking = Command.make("AutoStartHostedLinking", {}, () =>
  Effect.succeed(ConnectionsPageMessage.Start({})),
);

function describeStartOrCancelError(error: AppQueryError, provider: string): string {
  if (error._tag === "AuthenticationRequired") {
    return "Your session has ended. Sign in again to continue.";
  }
  if (error._tag === "UseCaseRejected") {
    switch (error.code) {
      case "hosted_browser.unsupported":
        return "The private browser is not available here. Try again from the Lineupgrade app.";
      case "hosted_linking.session_active":
        return "A sign-in is already open. Finish or cancel it first.";
      case "hosted_linking.rate_limited":
        return "Too many sign-in attempts. Wait a minute and try again.";
      case "hosted_linking.expired":
      case "hosted_linking.not_active":
      case "hosted_linking.not_found":
      case "hosted_linking.ticket_rejected":
      case "hosted_linking.input_invalid":
        return "This sign-in session ended. Start a new one.";
      case "hosted_linking.persistence_failed":
        return "We could not start the private browser. Try again.";
      case "connection.provider_rejected":
        return `${provider} rejected this sign-in. Try connecting again.`;
      default:
        break;
    }
  }
  return "We could not confirm the change. Check the latest list before retrying.";
}

function refusalMessage(host: string, reason: HostedBrowserRefusalReason): string {
  switch (reason) {
    case "non_public_address":
      return `The private browser cannot open ${host} because it is on a private network. Try a different sign-in method.`;
    case "unresolvable":
      return `The private browser cannot open ${host} because the address was not found. Try a different sign-in method.`;
    case "invalid_destination":
      return `The private browser cannot open ${host}. Try a different sign-in method.`;
  }
}

function failureMessage(
  reason: Extract<HostedBrowserMessage, { _tag: "Failed" }>["reason"],
  provider: string,
): string {
  switch (reason) {
    case "session_rejected":
      return `${provider} did not accept the sign-in. Try again, or use a different sign-in method in the browser.`;
    case "provider_unavailable":
      return `${provider} could not be reached. Try again in a moment.`;
    case "browser_unavailable":
      return "The private browser could not open. Try again.";
    case "page_unavailable":
      return "The private browser closed before sign-in finished. Try again.";
    case "expired":
      return `This sign-in session expired. Start again to reconnect ${provider}.`;
    case "completion_failed":
      return `${provider} took the sign-in, but we could not confirm it. Try again.`;
  }
}

function statusMessage(status: HostedBrowserStatus, provider: string): string {
  switch (status) {
    case "starting":
      return "Starting a private browser session…";
    case "loading":
      return `Loading the ${provider} sign-in page…`;
    case "waiting":
      return "Sign in on the page above. This window updates on its own.";
    case "two-factor":
      return `${provider} asked for an additional verification step. Complete it here.`;
    case "blocked":
      return `${provider} blocked this sign-in. Cancel and sign in again, or use a different sign-in method.`;
    case "identifier-refused":
      return `${provider} refused this sign-in address.`;
    case "finishing":
      return `You're signed in. Reading your ${provider} teams…`;
  }
}

function toHostedInput(event: BrowserFrameEvent): HostedBrowserInput {
  switch (event._tag) {
    case "Pointer":
      return { _tag: "Click", x: event.x, y: event.y };
    case "Text":
      return { _tag: "Text", text: event.text };
    case "Key":
      return { _tag: "Key", key: event.key };
    case "Scroll":
      return { _tag: "Scroll", deltaY: event.deltaY };
  }
}

function makeHostedStreamSubscription(
  sessionId: string,
  streamPath: string,
  providerLabel: string,
): Subscription.Subscription<typeof ConnectionsPageMessage.Type, HostedBrowserClient> {
  return Subscription.make("HostedBrowserStream", [sessionId, streamPath], ([id, path]) =>
    Stream.unwrap(
      Effect.map(HostedBrowserClient, (client) =>
        client.connect(id, path).pipe(
          Stream.map((event): typeof ConnectionsPageMessage.Type | undefined => {
            switch (event._tag) {
              case "Frame":
                return ConnectionsPageMessage.StreamFrame({ url: event.url });
              case "Disconnected":
                return ConnectionsPageMessage.StreamDisconnected();
              case "ConnectionError":
                return ConnectionsPageMessage.StreamError();
              case "Message":
                switch (event.message._tag) {
                  case "Status":
                    return ConnectionsPageMessage.StreamStatus({ status: event.message.status });
                  case "AcceptsInput":
                    return undefined;
                  case "Refused":
                    return ConnectionsPageMessage.StreamRefused({
                      message: refusalMessage(event.message.host, event.message.reason),
                    });
                  case "Ready":
                    return ConnectionsPageMessage.StreamReady();
                  case "Failed":
                    return ConnectionsPageMessage.StreamFailed({
                      message: failureMessage(event.message.reason, providerLabel),
                    });
                  case "Expired":
                    return ConnectionsPageMessage.StreamExpired();
                }
            }
          }),
          Stream.filter((msg): msg is typeof ConnectionsPageMessage.Type => msg !== undefined),
        ),
      ),
    ),
  );
}

const ConnectionsPageBase = Html.component({
  name: "ConnectionsPage",
  props: Schema.Struct({
    provider: Schema.String,
    connectionId: Schema.optional(Schema.String),
  }),
  model: ConnectionsPageModel,
  message: ConnectionsPageMessage,
  restore: false,
}).make({
  init: ($) =>
    $.set({
      status: "starting",
      viewportProfile: "desktop",
      codeEntryOpen: false,
      codeValue: "",
      starting: false,
      ready: false,
    }).run(AutoStartHostedLinking.make({})),
  subscriptions: ({ model, props }) =>
    model.sessionId !== undefined && model.streamPath !== undefined
      ? [
          makeHostedStreamSubscription(
            model.sessionId,
            model.streamPath,
            providerDisplayName(props.provider),
          ),
        ]
      : [],
  update: ($, message) => {
    const displayProvider = providerDisplayName($.props.provider);
    return ConnectionsPageMessage.match(message, {
      Start: ({ entry }) => {
        if ($.model.starting || $.model.sessionId !== undefined) {
          return $.model;
        }
        const resolvedEntry = entry ?? $.model.selectedEntry;
        return $.evolve({
          starting: true,
          ready: false,
          selectedEntry: resolvedEntry,
          failureMessage: undefined,
        }).run(
          StartHostedLinkingCommand.make({
            provider: $.props.provider,
            ...($.props.connectionId === undefined ? {} : { connectionId: $.props.connectionId }),
            ...(resolvedEntry === undefined ? {} : { entry: resolvedEntry }),
          }).pipe(
            Command.match({
              onSuccess: (view) =>
                ConnectionsPageMessage.StartSucceeded({
                  sessionId: view.session.id,
                  streamPath: view.streamPath,
                  expiresAt: view.session.expiresAt,
                  viewport: view.viewport,
                }),
              onFailure: (error) =>
                ConnectionsPageMessage.StartFailed({
                  message: describeStartOrCancelError(error, displayProvider),
                }),
            }),
          ),
        );
      },
      SwitchEntry: ({ entry }) => {
        const activeSessionId = $.model.sessionId;
        const next = $.evolve({
          sessionId: undefined,
          streamPath: undefined,
          expiresAt: undefined,
          frameUrl: undefined,
          status: "starting",
          selectedEntry: entry,
          codeEntryOpen: false,
          codeValue: "",
          starting: false,
          ready: false,
          failureMessage: undefined,
        });
        if (activeSessionId === undefined) {
          return next.run(
            Command.make("RestartWithEntry", {}, () =>
              Effect.succeed(ConnectionsPageMessage.Start({ entry })),
            ).make({}),
          );
        }
        return next.run(
          CancelHostedLinkingCommand.make({ id: activeSessionId }).pipe(
            Command.match({
              onSuccess: () => ConnectionsPageMessage.Start({ entry }),
              onFailure: () => ConnectionsPageMessage.Start({ entry }),
            }),
          ),
        );
      },
      StartSucceeded: ({ sessionId, streamPath, expiresAt, viewport }) =>
        $.evolve({
          starting: false,
          sessionId,
          streamPath,
          expiresAt,
          viewportProfile: viewport,
          status: "starting",
          frameUrl: undefined,
        }),
      StartFailed: ({ message: errorMessage }) =>
        $.evolve({
          starting: false,
          failureMessage: errorMessage,
        }),
      StreamStatus: ({ status }) =>
        $.evolve({
          status,
          ...(status === "two-factor" ? { codeEntryOpen: true } : {}),
        }),
      StreamFrame: ({ url }) => $.evolve({ frameUrl: url }),
      StreamRefused: ({ message: errorMessage }) => $.evolve({ failureMessage: errorMessage }),
      StreamReady: () =>
        $.evolve({
          ready: true,
          sessionId: undefined,
          streamPath: undefined,
          expiresAt: undefined,
          frameUrl: undefined,
        }).run(
          RefreshAfterLinkingCommand.make({}).pipe(
            Command.as(ConnectionsPageMessage.LinkedRefreshed()),
          ),
        ),
      LinkedRefreshed: () => $.run(Router.push(AppRoute, AppRoute.Teams()).pipe(Command.asNoop)),
      StreamFailed: ({ message: errorMessage }) => {
        const activeSessionId = $.model.sessionId;
        const next = $.evolve({
          sessionId: undefined,
          streamPath: undefined,
          expiresAt: undefined,
          frameUrl: undefined,
          ready: false,
          failureMessage: errorMessage,
        });
        return activeSessionId === undefined
          ? next.run(RefreshAfterLinkingCommand.make({}).pipe(Command.asNoop))
          : next.run(
              CancelHostedLinkingCommand.make({ id: activeSessionId }).pipe(
                Command.match({
                  onSuccess: () => Component.noop,
                  onFailure: () => Component.noop,
                }),
              ),
            );
      },
      StreamExpired: () => {
        const activeSessionId = $.model.sessionId;
        const next = $.evolve({
          sessionId: undefined,
          streamPath: undefined,
          expiresAt: undefined,
          frameUrl: undefined,
          ready: false,
          failureMessage: `This sign-in session expired. Start again to reconnect ${displayProvider}.`,
        });
        return activeSessionId === undefined
          ? next.run(RefreshAfterLinkingCommand.make({}).pipe(Command.asNoop))
          : next.run(
              CancelHostedLinkingCommand.make({ id: activeSessionId }).pipe(
                Command.match({
                  onSuccess: () => Component.noop,
                  onFailure: () => Component.noop,
                }),
              ),
            );
      },
      StreamDisconnected: () => {
        if ($.model.ready || $.model.sessionId === undefined) {
          return $.model;
        }
        const activeSessionId = $.model.sessionId;
        return $.evolve({
          sessionId: undefined,
          streamPath: undefined,
          expiresAt: undefined,
          frameUrl: undefined,
          ready: false,
          failureMessage: "The private browser disconnected before sign-in finished. Try again.",
        }).run(
          CancelHostedLinkingCommand.make({ id: activeSessionId }).pipe(
            Command.match({
              onSuccess: () => Component.noop,
              onFailure: () => Component.noop,
            }),
          ),
        );
      },
      StreamError: () => {
        const activeSessionId = $.model.sessionId;
        const next = $.evolve({
          sessionId: undefined,
          streamPath: undefined,
          expiresAt: undefined,
          frameUrl: undefined,
          ready: false,
          status: "starting",
          failureMessage: "The private browser could not connect. Try again.",
        });
        return activeSessionId === undefined
          ? next
          : next.run(
              CancelHostedLinkingCommand.make({ id: activeSessionId }).pipe(
                Command.match({
                  onSuccess: () => Component.noop,
                  onFailure: () => Component.noop,
                }),
              ),
            );
      },
      Cancel: () => {
        const activeSessionId = $.model.sessionId;
        const next = $.evolve({
          sessionId: undefined,
          streamPath: undefined,
          expiresAt: undefined,
          frameUrl: undefined,
          ready: false,
          status: "starting",
        });
        return activeSessionId === undefined
          ? next
          : next.run(
              CancelHostedLinkingCommand.make({ id: activeSessionId }).pipe(
                Command.match({
                  onSuccess: () => Component.noop,
                  onFailure: (error) =>
                    ConnectionsPageMessage.CancelFailed({
                      message: describeStartOrCancelError(error, displayProvider),
                    }),
                }),
              ),
            );
      },
      CancelFailed: ({ message: errorMessage }) => $.evolve({ failureMessage: errorMessage }),
      ToggleCodeEntry: () => $.evolve({ codeEntryOpen: !$.model.codeEntryOpen }),
      CodeChanged: ({ value }) => $.evolve({ codeValue: value }),
      SubmitCode: () => {
        const text = $.model.codeValue.trim();
        if (text === "" || $.model.sessionId === undefined) {
          return $.model;
        }
        return $.evolve({ codeValue: "" }).run(
          SendHostedInputCommand.make({
            sessionId: $.model.sessionId,
            input: { _tag: "Text", text },
          }).pipe(Command.asNoop),
        );
      },
      BrowserInput: ({ input }) =>
        $.model.sessionId === undefined
          ? $.model
          : $.run(
              SendHostedInputCommand.make({
                sessionId: $.model.sessionId,
                input,
              }).pipe(Command.asNoop),
            ),
      BackToAccount: () => $.run(Router.push(AppRoute, AppRoute.Account()).pipe(Command.asNoop)),
    });
  },
  view: (h, model) => {
    const displayProvider = providerDisplayName(h.props.provider);
    const providerConfig = hostedBrowserProvider(h.props.provider);
    const alternateEntry = providerConfig?.alternateEntry;
    const signInHelp = providerConfig?.signInHelp;
    const refusedIdentifier = providerConfig?.refusedIdentifier;
    const feedback: ActionFeedbackState<typeof ConnectionsPageMessage.Type> | undefined =
      model.failureMessage === undefined
        ? undefined
        : { type: "attention", message: model.failureMessage };

    return Page(h, {
      title:
        h.props.connectionId === undefined
          ? `Connect ${displayProvider}`
          : `Reconnect ${displayProvider}`,
      lede: "This page is only for this sign-in. The private browser closes when you cancel or finish.",
      children: Stack(h, {
        gap: "md",
        children: [
          signInHelp !== undefined &&
            Disclosure(h, {
              summary: signInHelp.summary,
              children: Stack(h, {
                gap: "xs",
                children: [
                  Text(h, {
                    type: "body-strong",
                    children: signInHelp.heading,
                  }),
                  Text(h, {
                    type: "meta",
                    tone: "muted",
                    children: signInHelp.guidance,
                  }),
                ],
              }),
            }),
          alternateEntry !== undefined &&
            Inline(h, {
              gap: "sm",
              children:
                model.selectedEntry === alternateEntry.id
                  ? Button(h, {
                      variant: "quiet",
                      onPress: ConnectionsPageMessage.SwitchEntry({ entry: undefined }),
                      children: `Use standard ${displayProvider} sign-in`,
                    })
                  : Button(h, {
                      variant: "secondary",
                      onPress: ConnectionsPageMessage.SwitchEntry({ entry: alternateEntry.id }),
                      children: alternateEntry.label,
                    }),
            }),
          Stack(h, {
            gap: "sm",
            children: [
              model.sessionId !== undefined && model.expiresAt !== undefined
                ? Stack(h, {
                    gap: "sm",
                    children: [
                      BrowserFrame(h, {
                        providerLabel: displayProvider,
                        frameUrl: model.frameUrl,
                        notice:
                          model.status === "identifier-refused" && refusedIdentifier !== undefined
                            ? Stack(h, {
                                gap: "xs",
                                children: [
                                  Text(h, {
                                    type: "body-strong",
                                    children: refusedIdentifier.heading,
                                  }),
                                  Text(h, {
                                    type: "meta",
                                    tone: "muted",
                                    children: refusedIdentifier.guidance,
                                  }),
                                ],
                              })
                            : undefined,
                        statusLabel: statusMessage(model.status, displayProvider),
                        viewport: viewportSize(model.viewportProfile),
                        showCodeEntry: model.codeEntryOpen,
                        codeValue: model.codeValue,
                        onToggleCodeEntry: ConnectionsPageMessage.ToggleCodeEntry(),
                        onCodeChange: (value) => ConnectionsPageMessage.CodeChanged({ value }),
                        onCodeSubmit: ConnectionsPageMessage.SubmitCode(),
                        onBack: ConnectionsPageMessage.BrowserInput({
                          input: { _tag: "Back" },
                        }),
                        onCancel: ConnectionsPageMessage.Cancel(),
                        onInputEvent: (event) =>
                          ConnectionsPageMessage.BrowserInput({ input: toHostedInput(event) }),
                      }),
                      model.status !== "identifier-refused" &&
                        model.frameUrl !== undefined &&
                        Text(h, {
                          live: "polite",
                          role: "status",
                          type: "meta",
                          tone: "muted",
                          children: model.ready
                            ? "Connected. Opening your teams…"
                            : statusMessage(model.status, displayProvider),
                        }),
                      model.frameUrl !== undefined &&
                        Text(h, {
                          type: "meta",
                          tone: "muted",
                          children: `Type on the page as usual. Lineupgrade sends your keystrokes to ${displayProvider} through the private browser and does not store them.`,
                        }),
                      Text(h, {
                        type: "meta",
                        tone: "muted",
                        children: [
                          "This sign-in expires ",
                          Time(h, {
                            datetime: model.expiresAt,
                            children: formatReaderTime(model.expiresAt),
                          }),
                          ". Cancelling closes the private browser and discards its data.",
                        ],
                      }),
                    ],
                  })
                : Fragment(h, {
                    children: [
                      Text(h, {
                        type: "body",
                        tone: "muted",
                        children:
                          "Sign in as usual in a private browser used only for this sign-in.",
                      }),
                      Inline(h, {
                        gap: "sm",
                        children: Button(h, {
                          state: model.starting ? "working" : "idle",
                          onPress: ConnectionsPageMessage.Start({}),
                          children:
                            model.failureMessage === undefined
                              ? `Connect ${displayProvider}`
                              : "Try again",
                        }),
                      }),
                    ],
                  }),
              ActionFeedback(h, { feedback }),
            ],
          }),
          Inline(h, {
            gap: "sm",
            children: Button(h, {
              variant: "secondary",
              onPress: ConnectionsPageMessage.BackToAccount(),
              children: "Back to account",
            }),
          }),
        ],
      }),
    });
  },
});

export const ConnectionsPage = ConnectionsPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      StartHostedLinkingCommand.layer,
      CancelHostedLinkingCommand.layer,
      RefreshAfterLinkingCommand.layer,
      SendHostedInputCommand.layer,
    ),
  ),
);
