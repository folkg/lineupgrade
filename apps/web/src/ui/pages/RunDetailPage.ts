import { Component } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Layer, Schema } from "effect";

import { providerDisplayName } from "#contracts/connections/providerLabels.ts";
import { AppShell } from "#ui/app-shell/AppShell.ts";
import {
  provenanceExplanation,
  runExplanation,
  runIsInProgress,
  runStatusLabel,
  targetLabel,
  triggerLabel,
} from "#ui/pages/teams/teamHelpers.ts";
import type { AppQueryError } from "#ui/queries/schema.ts";
import { LineupRunQuery, TeamsQuery } from "#ui/queries/TeamQueries.ts";
import { AppRoute } from "#ui/routes.ts";
import { LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { Definition, DefinitionList } from "#ui/shared-ui/DefinitionList.ts";
import { formatDateTime, formatReaderTime } from "#ui/shared-ui/formatTime.ts";
import { IconNavLink } from "#ui/shared-ui/IconNavLink.ts";
import { ArrowLeftIcon } from "#ui/shared-ui/icons.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { Page } from "#ui/shared-ui/Page.ts";
import { RuleList, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextLink } from "#ui/shared-ui/TextLink.ts";

function describeRunQueryError(error: AppQueryError): string {
  if (error._tag === "AuthenticationRequired") {
    return "Your session has ended. Sign in again to view this run.";
  }
  if (error._tag === "UseCaseRejected" && error.code === "lineup.run_not_found") {
    return "This run is not available to the current account.";
  }
  return "We could not load this lineup run right now.";
}

function confirmedLine(providerName: string | undefined): string {
  return providerName === undefined ? "Confirmed." : `Confirmed on ${providerName}.`;
}

const RunDetailPageBase = Html.component({
  name: "RunDetailPage",
  props: Schema.Struct({ runId: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    run: {
      query: LineupRunQuery,
      args: ({ props: routeProps }) => ({ run: routeProps.runId }),
    },
    teams: {
      query: TeamsQuery,
      args: () => ({}),
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const runQuery = h.queries.run;
    const teamsQuery = h.queries.teams;
    const isLoading = runQuery._tag === "Initial";
    const run = runQuery._tag === "Success" ? runQuery.value.run : undefined;
    const teams = teamsQuery._tag === "Success" ? teamsQuery.value : [];
    const team = run === undefined ? undefined : teams.find((item) => item.team.id === run.team);
    const providerName = team === undefined ? undefined : providerDisplayName(team.team.provider);
    const teamName = team?.team.name ?? "Unknown team";

    const failureText = (() => {
      if (runQuery._tag !== "Failure") {
        return "This run is not available to the current account.";
      }
      const err = Cause.findErrorOption(runQuery.cause);
      return err._tag === "Some"
        ? describeRunQueryError(err.value)
        : "We could not load this lineup run right now.";
    })();

    return AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.RunDetail({ params: { runId: h.props.runId } }),
      },
      slots: {
        body: Page(h, {
          back:
            team === undefined
              ? IconNavLink(h, {
                  label: "Back to teams",
                  href: AppRoute.print(AppRoute.Teams()),
                  children: ArrowLeftIcon(h, { size: "md" }),
                })
              : IconNavLink(h, {
                  label: `Back to ${team.team.name}`,
                  href: AppRoute.print(AppRoute.TeamDetail({ params: { teamId: team.team.id } })),
                  children: ArrowLeftIcon(h, { size: "md" }),
                }),
          title: "Lineup run",
          children: Stack(h, {
            gap: "lg",
            children: [
              isLoading
                ? LoadingState(h, { label: "Loading run", children: "Loading this run…" })
                : run === undefined
                  ? Text(h, { type: "body", tone: "muted", children: failureText })
                  : Stack(h, {
                      gap: "lg",
                      children: [
                        Stack(h, {
                          gap: "sm",
                          children: [
                            SectionTitle(h, { children: teamName }),
                            Inline(h, {
                              gap: "sm",
                              children: [
                                Text(h, {
                                  type: "meta",
                                  children: `${runStatusLabel(run.status)} · ${targetLabel(run.target)}`,
                                }),
                                Text(h, {
                                  type: "meta",
                                  tone: "muted",
                                  children: triggerLabel(run),
                                }),
                              ],
                            }),
                            Text(h, { type: "body", children: runExplanation(run) }),
                          ],
                        }),
                        DefinitionList(h, {
                          children: [
                            Definition(h, {
                              term: "Started",
                              value: formatDateTime(run.createdAt),
                            }),
                            Definition(h, {
                              term: runIsInProgress(run.status) ? "Updated" : "Finished",
                              value: formatDateTime(run.updatedAt),
                            }),
                            Definition(h, {
                              term: "Attempts",
                              value: String(run.attempts),
                            }),
                            Definition(h, {
                              term: "Team",
                              value: teamName,
                            }),
                            run.pending?.retryAt !== undefined &&
                              Definition(h, {
                                term: "Retry at",
                                value: formatReaderTime(run.pending.retryAt),
                              }),
                          ],
                        }),
                        run.outcome !== undefined &&
                          Stack(h, {
                            gap: "sm",
                            children: [
                              SectionTitle(h, { children: "What the run found" }),
                              run.outcome.provenance !== undefined &&
                                Text(h, {
                                  type: "meta",
                                  tone: "muted",
                                  children: provenanceExplanation(run.outcome.provenance),
                                }),
                              Text(h, {
                                type: "meta",
                                tone: "muted",
                                children: `${run.outcome.verified ? confirmedLine(providerName) : "Not yet confirmed."}${run.outcome.reconciled ? " Checked again after the first result was unclear." : ""}`,
                              }),
                              run.outcome.changes.length === 0
                                ? Text(h, {
                                    type: "meta",
                                    tone: "muted",
                                    children: "No player changes were needed.",
                                  })
                                : RuleList(h, {
                                    children: run.outcome.changes.map((change) =>
                                      RuleListItem(h, {
                                        children: [
                                          Text(h, {
                                            type: "body-strong",
                                            children: change.name,
                                          }),
                                          Text(h, {
                                            type: "meta",
                                            tone: "muted",
                                            children: `${change.from} → ${change.to}`,
                                          }),
                                        ],
                                      }),
                                    ),
                                  }),
                              run.outcome.leftInPlace !== undefined &&
                                run.outcome.leftInPlace.length > 0 &&
                                Stack(h, {
                                  gap: "sm",
                                  children: [
                                    SectionTitle(h, { level: 3, children: "Left in place" }),
                                    RuleList(h, {
                                      children: run.outcome.leftInPlace.map((player) =>
                                        RuleListItem(h, {
                                          children: [
                                            Inline(h, {
                                              gap: "sm",
                                              align: "baseline",
                                              children: [
                                                Text(h, {
                                                  type: "body-strong",
                                                  children: player.name,
                                                }),
                                                Text(h, {
                                                  type: "meta",
                                                  tone: "muted",
                                                  children: player.slot,
                                                }),
                                              ],
                                            }),
                                            Text(h, {
                                              type: "body",
                                              tone: "muted",
                                              children: player.reason,
                                            }),
                                          ],
                                        }),
                                      ),
                                    }),
                                  ],
                                }),
                              Text(h, {
                                type: "meta",
                                tone: "muted",
                                children: `${String(run.outcome.lockedPlayers)} locked · ${String(run.outcome.editablePlayers)} editable`,
                              }),
                            ],
                          }),
                      ],
                    }),
              run !== undefined &&
                Inline(h, {
                  gap: "sm",
                  children: TextLink(h, {
                    href: AppRoute.print(
                      AppRoute.Feedback({ search: { surface: "run", team: run.team } }),
                    ),
                    tone: "quiet",
                    children: "Report a problem with this run",
                  }),
                }),
            ],
          }),
        }),
      },
    });
  },
});

export const RunDetailPage = RunDetailPageBase.pipe(
  Component.provide(Layer.mergeAll(LineupRunQuery.layer, TeamsQuery.layer)),
);
