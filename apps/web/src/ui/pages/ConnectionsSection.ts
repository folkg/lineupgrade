import { Command, Component, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

import type { ConnectionView } from "#contracts/connections/connectionContract.ts";
import {
  defaultProviderKey,
  defaultProviderName,
  providerDisplayName,
} from "#contracts/connections/providerLabels.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { WarmHostedBrowserCommand } from "#ui/pages/hostedBrowserWarmup.ts";
import { ConnectionsQuery } from "#ui/queries/ConnectionQueries.ts";
import { AppQueryError, unwrapUseCase } from "#ui/queries/schema.ts";
import { ConnectionsTag, TeamsTag } from "#ui/queries/tags.ts";
import { AppRoute } from "#ui/routes.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Badge } from "#ui/shared-ui/Badge.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { ButtonLink } from "#ui/shared-ui/ButtonLink.ts";
import { EmptyState, LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { formatReaderTime } from "#ui/shared-ui/formatTime.ts";
import { Heading } from "#ui/shared-ui/Heading.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { MountTrigger } from "#ui/shared-ui/MountTrigger.ts";
import { RuleList, RuleListFooter, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { Time } from "#ui/shared-ui/Time.ts";

class VerifyConnectionCommand extends Command.Service<VerifyConnectionCommand>()(
  "connections/VerifyConnectionCommand",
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
          unwrapUseCase(api.verifyConnection({ id })).pipe(Effect.asVoid),
    ),
  );
}

class DisconnectConnectionCommand extends Command.Service<DisconnectConnectionCommand>()(
  "connections/DisconnectConnectionCommand",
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
          unwrapUseCase(api.disconnectConnection({ id })).pipe(Effect.asVoid),
    ),
  );
}

class RefreshConnectionsCommand extends Command.Service<RefreshConnectionsCommand>()(
  "connections/RefreshConnectionsCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
    invalidates: () => [ConnectionsTag, TeamsTag],
  },
) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.void));
}

function describeConnectionQueryError(error: AppQueryError): {
  readonly kind: "authentication" | "rejected" | "unconfirmed";
  readonly message: string;
} {
  if (error._tag === "AuthenticationRequired") {
    return {
      kind: "authentication",
      message: "Your session has ended. Sign in again to continue.",
    };
  }
  if (error._tag === "UseCaseRejected") {
    switch (error.code) {
      case "connection.link_expired":
      case "connection.link_rejected":
      case "connection.input_invalid":
      case "connection.not_found":
        return {
          kind: "rejected",
          message: "This connection is no longer available. Refresh the page before retrying.",
        };
      case "connection.credential_generation_stale":
        return {
          kind: "rejected",
          message: "This connection changed. Refresh the latest status before reconnecting.",
        };
      case "connection.provider_rejected":
        return {
          kind: "rejected",
          message: `${defaultProviderName()} rejected this sign-in. Try connecting again.`,
        };
      default:
        break;
    }
  }
  return {
    kind: "unconfirmed",
    message: "We could not confirm the change. Check the latest list before retrying.",
  };
}

function describeVerifyConnectionError(
  error: AppQueryError,
  provider: string,
): {
  readonly kind: "authentication" | "rejected" | "unconfirmed";
  readonly message: string;
} {
  if (error._tag === "AuthenticationRequired") {
    return {
      kind: "authentication",
      message: "Your session has ended. Sign in again to continue.",
    };
  }
  const providerName = providerDisplayName(provider);
  if (error._tag === "UseCaseRejected") {
    switch (error.code) {
      case "connection.provider_rejected":
        return {
          kind: "rejected",
          message: `${providerName} still requires a new sign-in. Use Reconnect to sign in again.`,
        };
      case "connection.provider_unavailable":
        return {
          kind: "unconfirmed",
          message: `We could not reach ${providerName} to check this session. Try again shortly.`,
        };
      case "connection.link_expired":
      case "connection.link_rejected":
      case "connection.input_invalid":
      case "connection.not_found":
      case "connection.credential_generation_stale":
        return {
          kind: "rejected",
          message: "This connection changed. Refresh the latest status before retrying.",
        };
      default:
        break;
    }
  }
  return {
    kind: "unconfirmed",
    message: `We could not confirm this ${providerName} session right now. Try again shortly.`,
  };
}

function teamCountLabel(teamCount: number): string {
  return teamCount === 1 ? "1 team" : `${teamCount} teams`;
}

function connectionTeamsLabel(teamNames: ReadonlyArray<string> | undefined): string | undefined {
  if (teamNames === undefined || teamNames.length === 0) {
    return undefined;
  }
  const visible = teamNames.slice(0, 3);
  const remaining = teamNames.length - visible.length;
  return remaining > 0 ? `${visible.join(", ")} (+${String(remaining)} more)` : visible.join(", ");
}

function capabilityLabel(status: ConnectionView["status"]): string {
  switch (status) {
    case "ready":
      return "Reads and sets lineups for these teams.";
    case "reconnect-required":
      return "Paused until you sign in again.";
    case "linking":
      return "Waiting for sign-in to finish.";
    case "disconnected":
      return "This connection is not active.";
  }
}

function statusLabel(status: ConnectionView["status"]): string {
  switch (status) {
    case "linking":
      return "Linking";
    case "ready":
      return "Connected";
    case "reconnect-required":
      return "Reconnect required";
    case "disconnected":
      return "Disconnected";
  }
}

const FeedbackModelSchema = Schema.Struct({
  type: Schema.Literals(["success", "attention"]),
  message: Schema.String,
  needsSignIn: Schema.Boolean,
});

const ConnectionsSectionModel = Schema.Struct({
  verifyingId: Schema.optional(Schema.String),
  disconnectingId: Schema.optional(Schema.String),
  feedback: Schema.optional(FeedbackModelSchema),
});

const ConnectionsSectionMessage = UiSchema.TaggedEnum({
  Verify: { id: Schema.String, provider: Schema.String },
  VerifySucceeded: { provider: Schema.String },
  VerifyFailed: {
    message: Schema.String,
    needsSignIn: Schema.Boolean,
  },
  Disconnect: { id: Schema.String, provider: Schema.String },
  DisconnectSucceeded: { provider: Schema.String },
  DisconnectFailed: {
    message: Schema.String,
    needsSignIn: Schema.Boolean,
  },
  Reconnect: { provider: Schema.String, id: Schema.String },
  Refresh: {},
  GoToSignIn: {},
  WarmHostedBrowser: {},
});

const ConnectionsSectionBase = Html.component({
  name: "ConnectionsSection",
  model: ConnectionsSectionModel,
  message: ConnectionsSectionMessage,
  queries: {
    connections: {
      query: ConnectionsQuery,
      args: () => ({}),
    },
  },
}).make({
  init: () => ({}),
  update: ($, message) =>
    ConnectionsSectionMessage.match(message, {
      Verify: ({ id, provider }) =>
        $.evolve({ verifyingId: id, feedback: undefined }).run(
          VerifyConnectionCommand.make({ id }).pipe(
            Command.match({
              onSuccess: () => ConnectionsSectionMessage.VerifySucceeded({ provider }),
              onFailure: (error) => {
                const described = describeVerifyConnectionError(error, provider);
                return ConnectionsSectionMessage.VerifyFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        ),
      VerifySucceeded: ({ provider }) =>
        $.evolve({
          verifyingId: undefined,
          feedback: {
            type: "success",
            message: `${providerDisplayName(provider)} connection is active again.`,
            needsSignIn: false,
          },
        }),
      VerifyFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          verifyingId: undefined,
          feedback: {
            type: "attention",
            message: errorMessage,
            needsSignIn,
          },
        }),
      Disconnect: ({ id, provider }) =>
        $.evolve({ disconnectingId: id, feedback: undefined }).run(
          DisconnectConnectionCommand.make({ id }).pipe(
            Command.match({
              onSuccess: () => ConnectionsSectionMessage.DisconnectSucceeded({ provider }),
              onFailure: (error) => {
                const described = describeConnectionQueryError(error);
                return ConnectionsSectionMessage.DisconnectFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        ),
      DisconnectSucceeded: ({ provider }) =>
        $.evolve({
          disconnectingId: undefined,
          feedback: {
            type: "success",
            message: `${providerDisplayName(provider)} connection removed.`,
            needsSignIn: false,
          },
        }),
      DisconnectFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          disconnectingId: undefined,
          feedback: {
            type: "attention",
            message: errorMessage,
            needsSignIn,
          },
        }),
      Reconnect: ({ provider, id }) =>
        $.run(
          Router.push(
            AppRoute,
            AppRoute.Connections({ search: { connect: provider, connection: id } }),
          ).pipe(Command.asNoop),
        ),
      Refresh: () => $.run(RefreshConnectionsCommand.make({}).pipe(Command.asNoop)),
      GoToSignIn: () =>
        $.run(
          Router.push(AppRoute, AppRoute.Auth({ search: { redirect: "/account" } })).pipe(
            Command.asNoop,
          ),
        ),
      WarmHostedBrowser: () => $.run(WarmHostedBrowserCommand.make({}).pipe(Command.asNoop)),
    }),
  view: (h, model) => {
    const query = h.queries.connections;
    const connections =
      query._tag === "Success"
        ? query.value.filter((connection) => connection.status !== "disconnected")
        : [];
    const isLoading = query._tag === "Initial";
    const loadFailed = query._tag === "Failure";

    const feedback: ActionFeedbackState<typeof ConnectionsSectionMessage.Type> | undefined =
      model.feedback === undefined
        ? undefined
        : {
            type: model.feedback.type,
            message: model.feedback.message,
            ...(model.feedback.needsSignIn
              ? {
                  recovery: {
                    label: "Sign in again",
                    onPress: ConnectionsSectionMessage.GoToSignIn(),
                  },
                }
              : {}),
          };

    const shouldWarmHostedBrowser =
      !isLoading &&
      !loadFailed &&
      (connections.length === 0 ||
        connections.some((connection) => connection.status === "reconnect-required"));

    return Stack(h, {
      as: "section",
      gap: "md",
      labelledBy: "connections-title",
      children: [
        shouldWarmHostedBrowser &&
          MountTrigger(h, {
            onMount: ConnectionsSectionMessage.WarmHostedBrowser(),
          }),
        SectionTitle(h, { id: "connections-title", children: "Connections" }),
        isLoading
          ? LoadingState(h, {
              label: "Loading connections",
              children: "Loading your connections…",
            })
          : loadFailed
            ? ActionFeedback(h, {
                feedback: {
                  type: "attention",
                  message: "We could not load your connections.",
                  recovery: {
                    label: "Refresh",
                    onPress: ConnectionsSectionMessage.Refresh(),
                  },
                },
              })
            : connections.length === 0
              ? EmptyState(h, {
                  title: "No connections yet.",
                  children: Stack(h, {
                    gap: "md",
                    align: "start",
                    children: [
                      Text(h, {
                        type: "meta",
                        tone: "muted",
                        children: `Connect your ${defaultProviderName()} account to import its teams. Lineupgrade stores the encrypted sign-in session, not your password.`,
                      }),
                      ButtonLink(h, {
                        href: AppRoute.print(
                          AppRoute.Connections({ search: { connect: defaultProviderKey } }),
                        ),
                        children: `Connect ${defaultProviderName()}`,
                      }),
                    ],
                  }),
                })
              : Stack(h, {
                  gap: "none",
                  children: [
                    RuleList(h, {
                      children: connections.map((connection) => {
                        const timestamp = connection.approvedAt ?? connection.createdAt;
                        const timeLabel =
                          connection.approvedAt === undefined ? "Started" : "Connected";
                        const providerName = providerDisplayName(connection.provider);
                        const teamsLabel = connectionTeamsLabel(connection.teamNames);

                        return RuleListItem(h, {
                          key: connection.id,
                          dense: true,
                          layout: "columns",
                          children: [
                            Stack(h, {
                              gap: "2xs",
                              children: [
                                Inline(h, {
                                  gap: "sm",
                                  children: [
                                    Heading(h, {
                                      level: 3,
                                      type: "body-strong",
                                      children: `${providerName} connection`,
                                    }),
                                    Badge(h, {
                                      tone: connection.status === "ready" ? "neutral" : "accent",
                                      children: statusLabel(connection.status),
                                    }),
                                  ],
                                }),
                                teamsLabel !== undefined &&
                                  Text(h, {
                                    type: "meta",
                                    children: teamsLabel,
                                  }),
                                Text(h, {
                                  numeric: true,
                                  type: "meta",
                                  tone: "muted",
                                  children: [
                                    `${teamCountLabel(connection.teamCount)} · ${timeLabel} `,
                                    Time(h, {
                                      datetime: timestamp,
                                      children: formatReaderTime(timestamp),
                                    }),
                                    ` · ${capabilityLabel(connection.status)}`,
                                  ],
                                }),
                                connection.linkingExpiresAt !== undefined &&
                                  Text(h, {
                                    type: "meta",
                                    tone: "muted",
                                    children: [
                                      "This sign-in expires ",
                                      Time(h, {
                                        datetime: connection.linkingExpiresAt,
                                        children: formatReaderTime(connection.linkingExpiresAt),
                                      }),
                                      ".",
                                    ],
                                  }),
                              ],
                            }),
                            Inline(h, {
                              gap: "sm",
                              justify: "end",
                              fullWidthOnSmall: true,
                              children: [
                                connection.status === "reconnect-required" &&
                                  Button(h, {
                                    disabled:
                                      model.verifyingId === connection.id ||
                                      model.disconnectingId === connection.id,
                                    onPress: ConnectionsSectionMessage.Reconnect({
                                      provider: connection.provider,
                                      id: connection.id,
                                    }),
                                    children: "Reconnect",
                                  }),
                                connection.status === "reconnect-required" &&
                                  Button(h, {
                                    state: model.verifyingId === connection.id ? "working" : "idle",
                                    disabled: model.disconnectingId === connection.id,
                                    variant: "secondary",
                                    onPress: ConnectionsSectionMessage.Verify({
                                      id: connection.id,
                                      provider: connection.provider,
                                    }),
                                    children: "Check session",
                                  }).attr(
                                    "aria-label",
                                    `Check the ${providerName} connection session`,
                                  ),
                                (connection.status === "ready" ||
                                  connection.status === "reconnect-required") &&
                                  Button(h, {
                                    state:
                                      model.disconnectingId === connection.id ? "working" : "idle",
                                    disabled: model.verifyingId === connection.id,
                                    tone: "danger",
                                    variant: "quiet",
                                    onPress: ConnectionsSectionMessage.Disconnect({
                                      id: connection.id,
                                      provider: connection.provider,
                                    }),
                                    children: "Remove",
                                  }).attr("aria-label", `Remove the ${providerName} connection`),
                              ],
                            }),
                          ],
                        });
                      }),
                    }),
                    RuleListFooter(h, {
                      children: [
                        Stack(h, {
                          gap: "2xs",
                          children: [
                            Text(h, {
                              type: "body-strong",
                              children: "Add a provider account",
                            }),
                            Text(h, {
                              type: "meta",
                              tone: "muted",
                              children:
                                "Lineupgrade stores the encrypted sign-in session, not your password.",
                            }),
                          ],
                        }),
                        Inline(h, {
                          gap: "sm",
                          justify: "end",
                          fullWidthOnSmall: true,
                          children: ButtonLink(h, {
                            href: AppRoute.print(
                              AppRoute.Connections({ search: { connect: defaultProviderKey } }),
                            ),
                            variant: "secondary",
                            children: "Connect another account",
                          }),
                        }),
                      ],
                    }),
                  ],
                }),
        ActionFeedback(h, { feedback }),
      ],
    });
  },
});

export const ConnectionsSection = ConnectionsSectionBase.pipe(
  Component.provide(
    Layer.mergeAll(
      ConnectionsQuery.layer,
      VerifyConnectionCommand.layer,
      DisconnectConnectionCommand.layer,
      RefreshConnectionsCommand.layer,
      WarmHostedBrowserCommand.layer,
    ),
  ),
);
