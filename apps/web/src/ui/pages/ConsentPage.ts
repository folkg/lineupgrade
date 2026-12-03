import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

import { AppApi, AppApiError } from "#ui/api/AppApi.ts";
import { AppShell } from "#ui/app-shell/AppShell.ts";
import { ConsentRequestQuery } from "#ui/queries/ConsentQueries.ts";
import { AppRoute } from "#ui/routes.ts";
import { ExternalNavigation } from "#ui/session/externalNavigation.ts";
import { ActionBar } from "#ui/shared-ui/ActionBar.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { Form } from "#ui/shared-ui/Form.ts";
import { Page } from "#ui/shared-ui/Page.ts";
import { RuleList, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";

const ConsentDecisionResult = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("Redirected"), url: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("Invalid") }),
]);

class DecideConsentCommand extends Command.Service<DecideConsentCommand>()(
  "consent/DecideConsentCommand",
  {
    args: {
      query: Schema.String,
      accept: Schema.Boolean,
    },
    success: ConsentDecisionResult,
    error: AppApiError,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* AppApi;
      const navigation = yield* ExternalNavigation;
      return ({ query, accept }) =>
        Effect.gen(function* () {
          const result = yield* api.decideConsent({ query, accept });
          if (result._tag === "Invalid") {
            return { _tag: "Invalid" as const };
          }
          yield* navigation.assign(result.data);
          return { _tag: "Redirected" as const, url: result.data };
        });
    }),
  );
}

const ConsentModel = Schema.Struct({
  pendingDecision: Schema.Union([
    Schema.Literal("idle"),
    Schema.Literal("approving"),
    Schema.Literal("denying"),
  ]),
  failed: Schema.Boolean,
});

const ConsentMessage = UiSchema.TaggedEnum({
  SubmittedApprove: {},
  SubmittedDeny: {},
  DecisionSucceeded: {},
  DecisionFailed: {},
});

const ConsentPageBase = Html.component({
  name: "ConsentPage",
  props: Schema.Struct({
    query: Schema.String,
  }),
  model: ConsentModel,
  message: ConsentMessage,
  queries: {
    request: {
      query: ConsentRequestQuery,
      args: ({ props: routeProps }) => ({ query: routeProps.query }),
    },
  },
}).make({
  init: () => ({ pendingDecision: "idle", failed: false }),
  update: ($, message) =>
    ConsentMessage.match(message, {
      SubmittedApprove: () =>
        $.model.pendingDecision !== "idle"
          ? $.model
          : $.evolve({ pendingDecision: "approving", failed: false }).run(
              DecideConsentCommand.make({ query: $.props.query, accept: true }).pipe(
                Command.match({
                  onSuccess: (outcome) =>
                    outcome._tag === "Redirected"
                      ? ConsentMessage.DecisionSucceeded()
                      : ConsentMessage.DecisionFailed(),
                  onFailure: () => ConsentMessage.DecisionFailed(),
                }),
              ),
            ),
      SubmittedDeny: () =>
        $.model.pendingDecision !== "idle"
          ? $.model
          : $.evolve({ pendingDecision: "denying", failed: false }).run(
              DecideConsentCommand.make({ query: $.props.query, accept: false }).pipe(
                Command.match({
                  onSuccess: (outcome) =>
                    outcome._tag === "Redirected"
                      ? ConsentMessage.DecisionSucceeded()
                      : ConsentMessage.DecisionFailed(),
                  onFailure: () => ConsentMessage.DecisionFailed(),
                }),
              ),
            ),
      DecisionSucceeded: () => $.evolve({ pendingDecision: "idle", failed: false }),
      DecisionFailed: () => $.evolve({ pendingDecision: "idle", failed: true }),
    }),
  view: (h, model) => {
    const isLoading = h.queries.request._tag === "Initial";
    const requestData =
      h.queries.request._tag === "Success" &&
      h.queries.request.value._tag === "Ok" &&
      h.queries.request.value.data.status === "valid"
        ? h.queries.request.value.data
        : undefined;
    const isPending = model.pendingDecision !== "idle";
    const feedback: ActionFeedbackState<typeof ConsentMessage.Type> | undefined = model.failed
      ? {
          type: "attention",
          message:
            "We couldn't confirm your decision. Return to your client and start again; no access is confirmed here.",
        }
      : undefined;

    return AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.Consent(),
        hideFooter: true,
      },
      slots: {
        body: Page(h, {
          title: isLoading
            ? "Authorization request"
            : requestData === undefined
              ? "Invalid authorization request"
              : "Connect a client?",
          lede: isLoading
            ? "Checking the permissions requested by this client."
            : requestData === undefined
              ? "No access can be granted from this page."
              : "Connect only a client you trust, after reviewing the permissions.",
          children: isLoading
            ? LoadingState(h, {
                label: "Loading authorization request",
                children: "Loading request details…",
              })
            : requestData === undefined
              ? Text(h, {
                  children:
                    "Return to your client and start again; this request is missing, invalid, or expired.",
                })
              : Stack(h, {
                  gap: "lg",
                  children: [
                    Text(h, { children: `Connecting to ${requestData.client.host}` }),
                    requestData.client.name !== null &&
                      Text(h, {
                        tone: "muted",
                        children: `It calls itself “${requestData.client.name}”, but names are not verified.`,
                      }),
                    Stack(h, {
                      gap: "sm",
                      children: [
                        Text(h, { type: "label", tone: "muted", children: "Client identifier" }),
                        Text(h, { type: "body", wrap: "words", children: requestData.client.id }),
                      ],
                    }),
                    Stack(h, {
                      gap: "sm",
                      children: [
                        SectionTitle(h, {
                          id: "consent-permissions-title",
                          children: "Permissions",
                        }),
                        RuleList(h, {
                          children: requestData.scopes.map((scope) =>
                            RuleListItem(h, {
                              key: scope.name,
                              dense: true,
                              children: Text(h, { type: "body", children: scope.description }),
                            }),
                          ),
                        }),
                      ],
                    }),
                    ActionBar(h, {
                      primary: Form(h, {
                        key: "approve-form",
                        gap: "md",
                        onSubmit: ConsentMessage.SubmittedApprove(),
                        children: Button(h, {
                          type: "submit",
                          state: model.pendingDecision === "approving" ? "working" : "idle",
                          disabled: isPending,
                          children: "Allow access",
                        }),
                      }),
                      secondary: Form(h, {
                        key: "deny-form",
                        gap: "md",
                        onSubmit: ConsentMessage.SubmittedDeny(),
                        children: Button(h, {
                          type: "submit",
                          variant: "secondary",
                          state: model.pendingDecision === "denying" ? "working" : "idle",
                          disabled: isPending,
                          children: "Deny access",
                        }),
                      }),
                    }),
                    ActionFeedback(h, { feedback }),
                  ],
                }),
        }),
      },
    });
  },
});

export const ConsentPage = ConsentPageBase.pipe(
  Component.provide(Layer.mergeAll(ConsentRequestQuery.layer, DecideConsentCommand.layer)),
);
