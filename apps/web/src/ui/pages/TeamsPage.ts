import { Command, Component, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Effect, Layer, Schema } from "effect";

import { defaultProviderKey, defaultProviderName } from "#contracts/connections/providerLabels.ts";
import { AppShell } from "#ui/app-shell/AppShell.ts";
import {
  allTeamsIdle,
  cardFormatLabel,
  describeTeamQueryError,
  expectedAutomationStatus,
  lastCheckStatus,
  nextCheckStatus,
  optimisticAutomation,
  showsProvider,
  teamContextLabel,
  teamLastRun,
  teamsBySportThenName,
} from "#ui/pages/teams/teamHelpers.ts";
import {
  ControlTeamCommand,
  InvalidateTeamsCommand,
  RefreshTeamsCommand,
  TeamAttention,
  TeamControlsView,
  TeamProviderLink,
  TeamSeasonFacts,
} from "#ui/pages/teams/teamParts.ts";
import {
  clearCachedTeamLayout,
  readCachedTeamLayout,
  writeCachedTeamLayout,
} from "#ui/pages/teams/teamSkeletonCache.ts";
import { TeamCardsQuery, TeamsQuery } from "#ui/queries/TeamQueries.ts";
import { AppRoute } from "#ui/routes.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Badge } from "#ui/shared-ui/Badge.ts";
import { ButtonLink } from "#ui/shared-ui/ButtonLink.ts";
import { Card, CardNote } from "#ui/shared-ui/Card.ts";
import { EmptyState, LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { IconButton } from "#ui/shared-ui/IconButton.ts";
import { RefreshIcon } from "#ui/shared-ui/icons.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { Notice } from "#ui/shared-ui/Notice.ts";
import { Page, PageSections } from "#ui/shared-ui/Page.ts";
import { RuleList } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { BadgeSkeleton, TextSkeleton } from "#ui/shared-ui/Skeleton.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextLink } from "#ui/shared-ui/TextLink.ts";

const TeamActionSchema = Schema.Literals(["enable", "disable", "pause-today", "resume"]);

const TeamsPageFeedbackSchema = Schema.Struct({
  type: Schema.Literals(["success", "attention"]),
  message: Schema.String,
  needsSignIn: Schema.Boolean,
  teamId: Schema.optional(Schema.String),
});

class EnableTeamCardsCommand extends Command.Service<EnableTeamCardsCommand>()(
  "teams/EnableTeamCardsCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
  },
) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.void));
}

const TeamsPageModel = Schema.Struct({
  cardsEnabled: Schema.Boolean,
  refreshState: Schema.Literals(["idle", "working", "done"]),
  pendingControlTeamId: Schema.optional(Schema.String),
  pendingControlAction: Schema.optional(TeamActionSchema),
  settlingControlTeamId: Schema.optional(Schema.String),
  settlingControlAction: Schema.optional(TeamActionSchema),
  feedback: Schema.optional(TeamsPageFeedbackSchema),
});

const TeamsPageMessage = UiSchema.TaggedEnum({
  CardsEnabled: {},
  RefreshTeams: {},
  RefreshSucceeded: {},
  RefreshFailed: { message: Schema.String, needsSignIn: Schema.Boolean },
  ReloadList: {},
  ControlTeam: { team: Schema.String, action: TeamActionSchema },
  ControlSucceeded: {},
  ControlFailed: {
    team: Schema.String,
    message: Schema.String,
    needsSignIn: Schema.Boolean,
  },
  GoToSignIn: {},
});

const TeamsPageBase = Html.component({
  name: "TeamsPage",
  model: TeamsPageModel,
  message: TeamsPageMessage,
  queries: {
    teams: {
      query: TeamsQuery,
      args: () => ({}),
    },
    cards: {
      query: TeamCardsQuery,
      args: ({ model }) => (model.cardsEnabled ? {} : undefined),
    },
  },
}).make({
  init: ($) =>
    $.set({ cardsEnabled: false, refreshState: "idle" }).run(
      EnableTeamCardsCommand.make({}).pipe(Command.as(TeamsPageMessage.CardsEnabled())),
    ),
  update: ($, message) =>
    TeamsPageMessage.match(message, {
      CardsEnabled: () => $.evolve({ cardsEnabled: true }),
      RefreshTeams: () =>
        $.model.refreshState === "working"
          ? $.model
          : $.evolve({ refreshState: "working", feedback: undefined }).run(
              RefreshTeamsCommand.make({}).pipe(
                Command.match({
                  onSuccess: () => TeamsPageMessage.RefreshSucceeded(),
                  onFailure: (error) => {
                    const described = describeTeamQueryError(error, "refresh");
                    return TeamsPageMessage.RefreshFailed({
                      message: described.message,
                      needsSignIn: described.kind === "authentication",
                    });
                  },
                }),
              ),
            ),
      RefreshSucceeded: () => $.evolve({ refreshState: "done" }),
      RefreshFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          refreshState: "idle",
          feedback: { type: "attention", message: errorMessage, needsSignIn },
        }),
      ReloadList: () => $.run(InvalidateTeamsCommand.make({}).pipe(Command.asNoop)),
      ControlTeam: ({ team, action }) =>
        $.evolve({
          pendingControlTeamId: team,
          pendingControlAction: action,
          settlingControlTeamId: undefined,
          settlingControlAction: undefined,
          feedback: undefined,
        }).run(
          ControlTeamCommand.make({ team, action }).pipe(
            Command.match({
              onSuccess: () => TeamsPageMessage.ControlSucceeded(),
              onFailure: (error) => {
                const described = describeTeamQueryError(error, "control");
                return TeamsPageMessage.ControlFailed({
                  team,
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        ),
      ControlSucceeded: () =>
        $.evolve({
          pendingControlTeamId: undefined,
          pendingControlAction: undefined,
          settlingControlTeamId: $.model.pendingControlTeamId,
          settlingControlAction: $.model.pendingControlAction,
        }),
      ControlFailed: ({ team, message: errorMessage, needsSignIn }) =>
        $.evolve({
          pendingControlTeamId: undefined,
          pendingControlAction: undefined,
          settlingControlTeamId: undefined,
          settlingControlAction: undefined,
          feedback: { type: "attention", message: errorMessage, needsSignIn, teamId: team },
        }),
      GoToSignIn: () =>
        $.run(
          Router.push(AppRoute, AppRoute.Auth({ search: { redirect: "/teams" } })).pipe(
            Command.asNoop,
          ),
        ),
    }),
  view: (h, model) => {
    const teamsQuery = h.queries.teams;
    const cardsQuery = h.queries.cards;
    const teams = teamsQuery._tag === "Success" ? teamsQuery.value : [];
    const cards = cardsQuery._tag === "Success" ? cardsQuery.value : undefined;
    const isLoading = teamsQuery._tag === "Initial";
    const loadFailed = teamsQuery._tag === "Failure";
    const cardsLoading = cardsQuery._tag === "Initial";
    const cardsFailed = cardsQuery._tag === "Failure";
    if (teamsQuery._tag === "Success") {
      writeCachedTeamLayout(teams);
    } else if (teamsQuery._tag === "Failure") {
      const error = Cause.findErrorOption(teamsQuery.cause);
      if (error._tag === "Some" && error.value._tag === "AuthenticationRequired") {
        clearCachedTeamLayout();
      }
    }
    const cachedTeams = isLoading ? readCachedTeamLayout() : [];
    const showCachedProvider =
      cachedTeams[0] !== undefined &&
      cachedTeams.some((team) => team.provider !== cachedTeams[0]?.provider);
    const showProvider = showsProvider(teams);
    const now = new Date();

    const toFeedbackState = (
      entry: typeof TeamsPageFeedbackSchema.Type,
    ): ActionFeedbackState<typeof TeamsPageMessage.Type> => ({
      type: entry.type,
      message: entry.message,
      ...(entry.needsSignIn
        ? {
            recovery: {
              label: "Sign in again",
              onPress: TeamsPageMessage.GoToSignIn(),
            },
          }
        : {}),
    });

    const pageFeedback: ActionFeedbackState<typeof TeamsPageMessage.Type> | undefined =
      model.feedback === undefined || model.feedback.teamId !== undefined
        ? undefined
        : toFeedbackState(model.feedback);

    return AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.Teams(),
      },
      slots: {
        body: Page(h, {
          lede: "Lineup checks run every hour for each team you turn on. Pause a team to take over.",
          title: "Teams",
          children: PageSections(h, {
            children: [
              Stack(h, {
                as: "section",
                gap: "md",
                labelledBy: "teams-list-title",
                children: [
                  SectionTitle(h, {
                    id: "teams-list-title",
                    action: IconButton(h, {
                      confirmed: true,
                      disabled:
                        isLoading ||
                        model.pendingControlTeamId !== undefined ||
                        teams.some((team) => team.pending !== undefined),
                      label: "Refresh teams",
                      state: model.refreshState,
                      onPress: TeamsPageMessage.RefreshTeams(),
                      children: RefreshIcon(h, { size: "md" }),
                    }),
                    children: "Your teams",
                  }),
                  Text(h, {
                    as: "span",
                    role: "status",
                    srOnly: true,
                    children: model.refreshState === "done" ? "Teams refreshed." : "",
                  }),
                  ActionFeedback(h, { feedback: pageFeedback }),
                  !isLoading &&
                    !loadFailed &&
                    allTeamsIdle(teams) &&
                    Notice(h, {
                      tone: "neutral",
                      title: "No teams are being checked.",
                      children: Text(h, {
                        type: "meta",
                        children: "Turn on Lineup checks for the teams you want managed.",
                      }),
                    }),
                  isLoading
                    ? cachedTeams.length > 0
                      ? RuleList(h, {
                          busy: true,
                          surface: "cards",
                          children: cachedTeams.map((team) => {
                            const format = cardFormatLabel(team.scoringFormat);
                            const nameId = `team-card-${team.id}`;
                            return Card(h, {
                              key: team.id,
                              as: "li",
                              badge:
                                format === undefined
                                  ? team.connectionStatus === "ready"
                                    ? BadgeSkeleton(h)
                                    : undefined
                                  : Badge(h, { tone: "neutral", children: format }),
                              footer: Inline(h, {
                                gap: "md",
                                justify: "between",
                                fullWidth: true,
                                children: [
                                  TextSkeleton(h, { type: "meta", width: "w-24" }),
                                  TextSkeleton(h, { type: "body-strong", width: "w-36" }),
                                ],
                              }),
                              header: TextLink(h, {
                                id: nameId,
                                href: AppRoute.print(
                                  AppRoute.TeamDetail({ params: { teamId: team.id } }),
                                ),
                                type: "card-title",
                                children: team.name,
                              }),
                              labelledBy: nameId,
                              meta: Text(h, {
                                type: "meta",
                                tone: "muted",
                                children: teamContextLabel(team, showCachedProvider),
                              }),
                              children: Stack(h, {
                                gap: "sm",
                                children: [
                                  team.connectionStatus === "ready"
                                    ? TeamSeasonFacts(h, {
                                        facts: undefined,
                                        failed: false,
                                        format: team.scoringFormat,
                                        loading: true,
                                      })
                                    : TextSkeleton(h, { type: "meta", width: "w-48" }),
                                  CardNote(h, {
                                    children: Inline(h, {
                                      gap: "lg",
                                      justify: "between",
                                      align: "start",
                                      children: [
                                        Stack(h, {
                                          gap: "2xs",
                                          children: [
                                            Text(h, {
                                              type: "label",
                                              tone: "muted",
                                              children: "Next check",
                                            }),
                                            TextSkeleton(h, {
                                              type: "body-strong",
                                              width: "w-24",
                                            }),
                                            TextSkeleton(h, { type: "meta", width: "w-28" }),
                                          ],
                                        }),
                                        Stack(h, {
                                          gap: "2xs",
                                          children: [
                                            Text(h, {
                                              type: "label",
                                              tone: "muted",
                                              children: "Last check",
                                            }),
                                            TextSkeleton(h, {
                                              type: "body-strong",
                                              width: "w-24",
                                            }),
                                            TextSkeleton(h, { type: "meta", width: "w-28" }),
                                          ],
                                        }),
                                      ],
                                    }),
                                  }),
                                ],
                              }),
                            });
                          }),
                        })
                      : LoadingState(h, {
                          label: "Loading teams",
                          children: "Loading your teams…",
                        })
                    : loadFailed
                      ? ActionFeedback(h, {
                          feedback: {
                            type: "attention",
                            message: "We could not load your teams.",
                            recovery: {
                              label: "Refresh",
                              onPress: TeamsPageMessage.ReloadList(),
                            },
                          },
                        })
                      : teams.length === 0
                        ? EmptyState(h, {
                            title: "No teams yet.",
                            children: Stack(h, {
                              gap: "md",
                              align: "start",
                              children: [
                                Text(h, {
                                  type: "meta",
                                  tone: "muted",
                                  children: `Connect your ${defaultProviderName()} account to import its teams. Refresh after joining another league.`,
                                }),
                                ButtonLink(h, {
                                  href: AppRoute.print(
                                    AppRoute.Connections({
                                      search: { connect: defaultProviderKey },
                                    }),
                                  ),
                                  children: `Connect ${defaultProviderName()}`,
                                }),
                              ],
                            }),
                          })
                        : RuleList(h, {
                            busy: model.refreshState === "working",
                            surface: "cards",
                            children: teamsBySportThenName(teams).map((team) => {
                              const facts = cards?.find(
                                (card) => card.summary.team.id === team.team.id,
                              );
                              const season = facts?.season;
                              const format =
                                season === undefined
                                  ? cardFormatLabel(team.team.scoringFormat)
                                  : (cardFormatLabel(season.format) ?? season.scoringLabel);
                              const nameId = `team-card-${team.team.id}`;
                              const pendingAction =
                                model.pendingControlTeamId === team.team.id
                                  ? model.pendingControlAction
                                  : undefined;
                              const settlingAction =
                                model.settlingControlTeamId === team.team.id &&
                                model.settlingControlAction !== undefined &&
                                team.team.automation.status !==
                                  expectedAutomationStatus(model.settlingControlAction)
                                  ? model.settlingControlAction
                                  : undefined;
                              const optimisticAction = pendingAction ?? settlingAction;
                              const displayTeam =
                                optimisticAction === undefined
                                  ? team
                                  : {
                                      ...team,
                                      team: {
                                        ...team.team,
                                        automation: optimisticAutomation(
                                          team.team.automation,
                                          optimisticAction,
                                        ),
                                      },
                                    };
                              const next = nextCheckStatus(displayTeam, now);
                              const last = lastCheckStatus(teamLastRun(team), now);

                              const cardFeedback =
                                model.feedback !== undefined &&
                                model.feedback.teamId === team.team.id
                                  ? toFeedbackState(model.feedback)
                                  : undefined;

                              return Card(h, {
                                key: team.team.id,
                                as: "li",
                                badge:
                                  format === undefined
                                    ? team.connectionStatus === "ready" &&
                                      cardsLoading &&
                                      !cardsFailed
                                      ? BadgeSkeleton(h)
                                      : undefined
                                    : Badge(h, { tone: "neutral", children: format }),
                                footer: Inline(h, {
                                  gap: "md",
                                  justify: "between",
                                  fullWidth: true,
                                  children: [
                                    TeamProviderLink(h, { team: team.team, showProvider }),
                                    TeamControlsView(h, {
                                      compact: true,
                                      team: displayTeam,
                                      pendingAction,
                                      onControl: (action) =>
                                        TeamsPageMessage.ControlTeam({
                                          team: team.team.id,
                                          action,
                                        }),
                                    }),
                                  ],
                                }),
                                header: TextLink(h, {
                                  id: nameId,
                                  href: AppRoute.print(
                                    AppRoute.TeamDetail({ params: { teamId: team.team.id } }),
                                  ),
                                  type: "card-title",
                                  children: team.team.name,
                                }),
                                labelledBy: nameId,
                                meta: Text(h, {
                                  type: "meta",
                                  tone: "muted",
                                  children: teamContextLabel(team.team, showProvider),
                                }),
                                children: Stack(h, {
                                  gap: "sm",
                                  children: [
                                    team.connectionStatus === "ready"
                                      ? TeamSeasonFacts(h, {
                                          facts,
                                          failed: cardsFailed,
                                          format: season?.format ?? team.team.scoringFormat,
                                          loading: cardsLoading,
                                        })
                                      : TeamAttention(h, { team }),
                                    CardNote(h, {
                                      children: Inline(h, {
                                        gap: "lg",
                                        justify: "between",
                                        align: "start",
                                        children: [
                                          Stack(h, {
                                            gap: "2xs",
                                            children: [
                                              Text(h, {
                                                type: "label",
                                                tone: "muted",
                                                children: "Next check",
                                              }),
                                              Text(h, {
                                                type: "body-strong",
                                                children: next.value,
                                              }),
                                              next.note !== undefined &&
                                                Text(h, {
                                                  type: "meta",
                                                  tone: "muted",
                                                  children: next.note,
                                                }),
                                            ],
                                          }),
                                          Stack(h, {
                                            gap: "2xs",
                                            children: [
                                              Text(h, {
                                                type: "label",
                                                tone: "muted",
                                                children: "Last check",
                                              }),
                                              last === undefined
                                                ? Text(h, {
                                                    type: "body-strong",
                                                    children: "No checks yet",
                                                  })
                                                : Stack(h, {
                                                    gap: "2xs",
                                                    children: [
                                                      Text(h, {
                                                        type: "body-strong",
                                                        children: last.value,
                                                      }),
                                                      last.note !== undefined &&
                                                        Text(h, {
                                                          type: "meta",
                                                          tone: "muted",
                                                          children: last.note,
                                                        }),
                                                    ],
                                                  }),
                                            ],
                                          }),
                                        ],
                                      }),
                                    }),
                                    ActionFeedback(h, { feedback: cardFeedback }),
                                  ],
                                }),
                              });
                            }),
                          }),
                ],
              }),
            ],
          }),
        }),
      },
    });
  },
});

export const TeamsPage = TeamsPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      EnableTeamCardsCommand.layer,
      TeamsQuery.layer,
      TeamCardsQuery.layer,
      ControlTeamCommand.layer,
      RefreshTeamsCommand.layer,
      InvalidateTeamsCommand.layer,
    ),
  ),
);
