import { Command, Component, Router, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema, Stream } from "effect";

import type { StartHostedLinkingView } from "#contracts/connections/connectionContract.ts";
import {
  type HostedBrowserInput,
  type HostedBrowserMessage,
  type HostedBrowserRefusalReason,
  type HostedBrowserStatus,
  maximumHostedBrowserTextLength,
  viewportProfileForClientWidth,
  viewportSize,
} from "#contracts/connections/hostedBrowserProtocol.ts";
import { defaultProviderName, providerDisplayName } from "#contracts/connections/providerLabels.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { AppShell } from "#ui/app-shell/AppShell.ts";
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
    },
    success: jsonView<StartHostedLinkingView>(),
    error: AppQueryError,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => ({ provider, connectionId }) => {
      const width = typeof window === "undefined" ? 1280 : window.innerWidth;
      return unwrapUseCase(
        api.startHostedLinking({
          provider,
          viewport: viewportProfileForClientWidth(width),
          ...(connectionId === undefined ? {} : { connectionId }),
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
  starting: Schema.Boolean,
  ready: Schema.Boolean,
  failureMessage: Schema.optional(Schema.String),
});

const ConnectionsPageMessage = UiSchema.TaggedEnum({
  Start: {},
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
  BrowserInput: { input: jsonView<HostedBrowserInput>() },
  BackToAccount: {},
});

const AutoStartHostedLinking = Command.make("AutoStartHostedLinking", {}, () =>
  Effect.succeed(ConnectionsPageMessage.Start()),
);

function describeStartOrCancelError(error: AppQueryError): string {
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
        return `${defaultProviderName()} rejected this sign-in. Try connecting again.`;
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
): string {
  switch (reason) {
    case "session_rejected":
      return `${defaultProviderName()} did not accept the sign-in. Try again, or use a different sign-in method in the browser.`;
    case "provider_unavailable":
      return `${defaultProviderName()} could not be reached. Try again in a moment.`;
    case "browser_unavailable":
      return "The private browser could not open. Try again.";
    case "page_unavailable":
      return "The private browser closed before sign-in finished. Try again.";
    case "expired":
      return `This sign-in session expired. Start again to reconnect ${defaultProviderName()}.`;
    case "completion_failed":
      return `${defaultProviderName()} took the sign-in, but we could not confirm it. Try again.`;
  }
}

function statusMessage(status: HostedBrowserStatus): string {
  switch (status) {
    case "starting":
      return "Starting a private browser session…";
    case "loading":
      return `Loading the ${defaultProviderName()} sign-in page…`;
    case "waiting":
      return "Sign in on the page above. This window updates on its own.";
    case "two-factor":
      return `${defaultProviderName()} asked for an additional verification step. Complete it here.`;
    case "blocked":
      return `${defaultProviderName()} blocked this sign-in. Cancel and sign in again, or use a different sign-in method.`;
    case "identifier-refused":
      return `${defaultProviderName()} refused this sign-in address.`;
    case "finishing":
      return `You're signed in. Reading your ${defaultProviderName()} teams…`;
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
                      message: failureMessage(event.message.reason),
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
      starting: false,
      ready: false,
    }).run(AutoStartHostedLinking.make({})),
  subscriptions: ({ model }) =>
    model.sessionId !== undefined && model.streamPath !== undefined
      ? [makeHostedStreamSubscription(model.sessionId, model.streamPath)]
      : [],
  update: ($, message) =>
    ConnectionsPageMessage.match(message, {
      Start: () => {
        if ($.model.starting || $.model.sessionId !== undefined) {
          return $.model;
        }
        return $.evolve({
          starting: true,
          ready: false,
          failureMessage: undefined,
        }).run(
          StartHostedLinkingCommand.make({
            provider: $.props.provider,
            ...($.props.connectionId === undefined ? {} : { connectionId: $.props.connectionId }),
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
                  message: describeStartOrCancelError(error),
                }),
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
      StreamStatus: ({ status }) => $.evolve({ status }),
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
          failureMessage: `This sign-in session expired. Start again to reconnect ${defaultProviderName()}.`,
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
                      message: describeStartOrCancelError(error),
                    }),
                }),
              ),
            );
      },
      CancelFailed: ({ message: errorMessage }) => $.evolve({ failureMessage: errorMessage }),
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
    }),
  view: (h, model) => {
    const provider = defaultProviderName();
    const displayProvider = providerDisplayName(h.props.provider);
    const feedback: ActionFeedbackState<typeof ConnectionsPageMessage.Type> | undefined =
      model.failureMessage === undefined
        ? undefined
        : { type: "attention", message: model.failureMessage };

    return AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.Connections({
          search: {
            connect: h.props.provider,
            ...(h.props.connectionId === undefined ? {} : { connection: h.props.connectionId }),
          },
        }),
      },
      slots: {
        body: Page(h, {
          title:
            h.props.connectionId === undefined
              ? `Connect ${displayProvider}`
              : `Reconnect ${displayProvider}`,
          lede: "This page is only for this sign-in. The private browser closes when you cancel or finish.",
          children: Stack(h, {
            gap: "md",
            children: [
              Disclosure(h, {
                summary: "Signing in with Google?",
                children: Stack(h, {
                  gap: "xs",
                  children: [
                    Text(h, {
                      type: "body-strong",
                      children: `${provider} refuses Gmail addresses in this browser.`,
                    }),
                    Text(h, {
                      type: "meta",
                      tone: "muted",
                      children: `Choose "Forgot username", then "Use recovery phone number" (or the account's recovery email) and follow the code. If ${provider} only resets the password, sign in with the phone number and that password.`,
                    }),
                  ],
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
                            frameUrl: model.frameUrl,
                            notice:
                              model.status === "identifier-refused"
                                ? Stack(h, {
                                    gap: "xs",
                                    children: [
                                      Text(h, {
                                        type: "body-strong",
                                        children: `${provider} refuses Gmail addresses in this browser.`,
                                      }),
                                      Text(h, {
                                        type: "meta",
                                        tone: "muted",
                                        children: `Choose "Forgot username", then "Use recovery phone number" (or the recovery email on the account), and follow the code. If ${provider} only resets the password, sign in with the phone number and that password. "Sign in with Google" does not work in this browser.`,
                                      }),
                                    ],
                                  })
                                : undefined,
                            statusLabel: statusMessage(model.status),
                            viewport: viewportSize(model.viewportProfile),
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
                                : statusMessage(model.status),
                            }),
                          model.frameUrl !== undefined &&
                            Text(h, {
                              type: "meta",
                              tone: "muted",
                              children: `Type on the page as usual. Lineupgrade sends your keystrokes to ${provider} through the private browser and does not store them.`,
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
                              onPress: ConnectionsPageMessage.Start(),
                              children:
                                model.failureMessage === undefined
                                  ? `Connect ${provider}`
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
        }),
      },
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
