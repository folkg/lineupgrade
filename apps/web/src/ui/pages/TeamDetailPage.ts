import { Command, Component, Router, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

import type {
  LineupRunView,
  TeamNoteSaveResult,
  TeamOverviewView,
  TeamSummaryView,
} from "#contracts/connections/teamContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { AppShell } from "#ui/app-shell/AppShell.ts";
import { UnsavedChangesProvider } from "#ui/app-shell/UnsavedChanges.ts";
import {
  cardFormatLabel,
  categoryStat,
  describeTeamQueryError,
  formatNumber,
  groupRuns,
  matchupFacts,
  matchupLine,
  runExplanation,
  runStatusLabel,
  seasonFacts,
  type SeasonFactsData,
  showsProvider,
  targetLabel,
  teamContextLabel,
  teamLastRun,
} from "#ui/pages/teams/teamHelpers.ts";
import {
  ControlTeamCommand,
  MatchupLeadLine,
  ScorePair,
  TeamAttention,
  TeamControlsView,
  TeamProviderLink,
} from "#ui/pages/teams/teamParts.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { TeamsTag } from "#ui/queries/tags.ts";
import { TeamOverviewQuery, TeamsQuery } from "#ui/queries/TeamQueries.ts";
import { AppRoute } from "#ui/routes.ts";
import { ActionBar } from "#ui/shared-ui/ActionBar.ts";
import { ActionFeedback, type ActionFeedbackState } from "#ui/shared-ui/ActionFeedback.ts";
import { Badge } from "#ui/shared-ui/Badge.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { EmptyState, LoadingState } from "#ui/shared-ui/CollectionState.ts";
import { Form } from "#ui/shared-ui/Form.ts";
import { formatRangeEnd, formatRangeStart, formatReaderTime } from "#ui/shared-ui/formatTime.ts";
import { ArrowLeftIcon } from "#ui/shared-ui/icons.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { Page } from "#ui/shared-ui/Page.ts";
import { RuleList, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { Split } from "#ui/shared-ui/Split.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Table } from "#ui/shared-ui/Table.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextArea } from "#ui/shared-ui/TextArea.ts";
import { TextLink } from "#ui/shared-ui/TextLink.ts";
import { Time } from "#ui/shared-ui/Time.ts";

class SaveTeamNoteCommand extends Command.Service<SaveTeamNoteCommand>()(
  "teams/SaveTeamNoteCommand",
  {
    args: {
      team: Schema.String,
      note: Schema.String,
    },
    success: jsonView<TeamNoteSaveResult>(),
    error: AppQueryError,
    invalidates: () => [TeamsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, note }) =>
          unwrapUseCase(api.saveTeamNote({ team, note })),
    ),
  );
}

const TeamActionSchema = Schema.Literals(["enable", "disable", "pause-today", "resume"]);

const TeamDetailFeedbackSchema = Schema.Struct({
  type: Schema.Literals(["success", "attention"]),
  message: Schema.String,
  needsSignIn: Schema.Boolean,
});

const TeamDetailModel = Schema.Struct({
  pendingAction: Schema.optional(TeamActionSchema),
  controlFeedback: Schema.optional(TeamDetailFeedbackSchema),
  noteDraft: Schema.optional(Schema.String),
  noteBaseline: Schema.optional(Schema.String),
  noteError: Schema.optional(Schema.String),
  noteState: Schema.Literals(["idle", "working", "done"]),
  noteFeedback: Schema.optional(TeamDetailFeedbackSchema),
});

const TeamDetailMessage = UiSchema.TaggedEnum({
  Control: { action: TeamActionSchema },
  ControlSucceeded: {},
  ControlFailed: { message: Schema.String, needsSignIn: Schema.Boolean },
  NoteChanged: { value: Schema.String, baseline: Schema.String },
  SubmitNote: { team: Schema.String, limit: Schema.Number, baseline: Schema.String },
  SaveNoteSucceeded: { note: Schema.String },
  SaveNoteRejected: { message: Schema.String },
  SaveNoteFailed: { message: Schema.String, needsSignIn: Schema.Boolean },
  GoToSignIn: {},
});

function renderRunActivity<M>(
  h: Html.H<M>,
  runs: ReadonlyArray<LineupRunView>,
): View.Content<M, never> {
  return RuleList(h, {
    children: groupRuns(runs).map((entry): View.Content<M> => {
      const isQuietGroup =
        entry.type === "quiet" &&
        !(entry.runs.length === 1 && entry.runs[0]?.outcome?.kind === "skipped");

      if (isQuietGroup) {
        const newest = entry.runs[0];
        const oldest = entry.runs[entry.runs.length - 1];
        if (newest === undefined || oldest === undefined) {
          return RuleListItem(h, { children: null });
        }
        const from = oldest.updatedAt;
        const to = newest.updatedAt;
        const prefix =
          entry.runs.length === 1
            ? "1 lineup run made no change "
            : `${String(entry.runs.length)} lineup runs made no change `;
        return RuleListItem(h, {
          children: Text(h, {
            type: "meta",
            tone: "muted",
            children:
              from === to
                ? [prefix, "at ", Time(h, { datetime: from, children: formatRangeStart(from, to) })]
                : [
                    prefix,
                    "from ",
                    Time(h, { datetime: from, children: formatRangeStart(from, to) }),
                    " to ",
                    Time(h, { datetime: to, children: formatRangeEnd(from, to) }),
                  ],
          }),
        });
      }

      const run = entry.type === "run" ? entry.run : entry.runs[0];
      if (run === undefined) {
        return RuleListItem(h, { children: null });
      }
      return RuleListItem(h, {
        children: Stack(h, {
          gap: "xs",
          children: [
            Inline(h, {
              gap: "sm",
              justify: "between",
              children: [
                Text(h, {
                  type: "body-strong",
                  children: `${runStatusLabel(run.status)} · ${targetLabel(run.target)}`,
                }),
                Text(h, {
                  type: "meta",
                  tone: "muted",
                  children: Time(h, {
                    datetime: run.updatedAt,
                    children: formatReaderTime(run.updatedAt),
                  }),
                }),
              ],
            }),
            Text(h, { type: "meta", tone: "muted", children: runExplanation(run) }),
            run.outcome?.kind !== "skipped" &&
              run.outcome?.kind !== "superseded" &&
              TextLink(h, {
                href: AppRoute.print(AppRoute.RunDetail({ params: { runId: run.run } })),
                children: "View run",
              }),
          ],
        }),
      });
    }),
  });
}

function renderSeasonOverview<M>(
  h: Html.H<M>,
  overview: TeamOverviewView | undefined,
  failed: boolean,
): View.Content<M> {
  if (overview === undefined || overview.reason !== undefined) {
    return Stack(h, {
      as: "section",
      gap: "sm",
      labelledBy: "team-season-title",
      children: [
        SectionTitle(h, { id: "team-season-title", children: "Season" }),
        Text(h, {
          type: "meta",
          tone: "muted",
          children: failed
            ? "Season facts did not load. Lineup runs still work."
            : (overview?.reason ?? "Season facts were not published."),
        }),
      ],
    });
  }

  const data: SeasonFactsData = {
    ...(overview.format === undefined ? {} : { format: overview.format }),
    ...(overview.league?.teamCount === undefined ? {} : { teamCount: overview.league.teamCount }),
    ...(overview.seasonOver === undefined ? {} : { seasonOver: overview.seasonOver }),
    ...(overview.seasonProgress?.currentPeriod === undefined
      ? {}
      : { currentPeriod: overview.seasonProgress.currentPeriod }),
    ...(overview.seasonProgress?.lastPeriod === undefined
      ? {}
      : { lastPeriod: overview.seasonProgress.lastPeriod }),
    ...(overview.seasonProgress?.usesPlayoffs === undefined
      ? {}
      : { usesPlayoffs: overview.seasonProgress.usesPlayoffs }),
    ...(overview.seasonProgress?.playoffStartWeek === undefined
      ? {}
      : { playoffStartWeek: overview.seasonProgress.playoffStartWeek }),
    ...(overview.standing === undefined ? {} : { standing: overview.standing }),
    ...(overview.record === undefined ? {} : { record: overview.record }),
    ...(overview.matchup === undefined ? {} : { matchup: overview.matchup }),
  };

  const facts = seasonFacts(data);
  const matchup = matchupFacts(data);
  const format = cardFormatLabel(overview.format) ?? overview.league?.scoringLabel;
  const title = overview.format === "rotisserie" ? "My categories" : "This week";
  const categoryRows = (overview.categoryPoints ?? []).filter(
    (row) => row.scoring !== "informational",
  );

  return Split(h, {
    aside: Stack(h, {
      as: "section",
      gap: "sm",
      labelledBy: "team-season-title",
      children: [
        SectionTitle(h, { id: "team-season-title", children: "Season" }),
        Stack(h, {
          gap: "xs",
          children: [
            facts.place !== undefined &&
              Text(h, { numeric: true, type: "body-strong", children: facts.place }),
            facts.record !== undefined &&
              Text(h, { numeric: true, type: "meta", tone: "muted", children: facts.record }),
            facts.period !== undefined &&
              Text(h, { type: "meta", tone: "muted", children: facts.period.headline }),
            facts.pointsLine !== undefined &&
              Text(h, { numeric: true, type: "meta", tone: "muted", children: facts.pointsLine }),
          ],
        }),
      ],
    }),
    children: Stack(h, {
      as: "section",
      gap: "md",
      labelledBy: "team-week-title",
      children: [
        SectionTitle(h, {
          id: "team-week-title",
          action:
            format === undefined ? undefined : Badge(h, { tone: "neutral", children: format }),
          children: title,
        }),
        matchup !== undefined
          ? Stack(h, {
              gap: "xs",
              children: [
                matchup.lead !== undefined && MatchupLeadLine(h, { lead: matchup.lead }),
                matchup.projected !== undefined &&
                  Text(h, {
                    numeric: true,
                    type: "meta",
                    tone: "muted",
                    children: ["Projected ", ScorePair(h, { score: matchup.projected })],
                  }),
                Text(h, { type: "meta", tone: "muted", children: matchupLine(matchup) }),
              ],
            })
          : categoryRows.length > 0
            ? Table(h, {
                label: "Category standings",
                columns: [
                  { label: "Category" },
                  { label: "Value", align: "end" },
                  { label: "Points", align: "end" },
                ],
                rows: categoryRows.map((row) => [
                  row.name,
                  row.value === null ? "–" : categoryStat(row.value),
                  row.total === null ? "–" : formatNumber(row.total),
                ]),
              })
            : Text(h, {
                type: "meta",
                tone: "muted",
                children: "No active matchup is scheduled for this period.",
              }),
      ],
    }),
  });
}

const TeamDetailContentBase = Html.component({
  name: "TeamDetailContent",
  props: Schema.Struct({ teamId: Schema.String }),
  model: TeamDetailModel,
  message: TeamDetailMessage,
  reads: {
    unsaved: {
      owner: UnsavedChangesProvider,
      optional: true,
      report: (model) =>
        model.noteDraft !== undefined &&
        model.noteBaseline !== undefined &&
        model.noteDraft !== model.noteBaseline,
    },
  },
  queries: {
    teams: {
      query: TeamsQuery,
      args: () => ({}),
    },
    overview: {
      query: TeamOverviewQuery,
      args: ({ props: routeProps }) => ({ team: routeProps.teamId }),
    },
  },
}).make({
  init: () => ({ noteState: "idle" }),
  update: ($, message) =>
    TeamDetailMessage.match(message, {
      Control: ({ action }) =>
        $.evolve({ pendingAction: action, controlFeedback: undefined }).run(
          ControlTeamCommand.make({ team: $.props.teamId, action }).pipe(
            Command.match({
              onSuccess: () => TeamDetailMessage.ControlSucceeded(),
              onFailure: (error) => {
                const described = describeTeamQueryError(error, "control");
                return TeamDetailMessage.ControlFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        ),
      ControlSucceeded: () => $.evolve({ pendingAction: undefined }),
      ControlFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          pendingAction: undefined,
          controlFeedback: { type: "attention", message: errorMessage, needsSignIn },
        }),
      NoteChanged: ({ value, baseline }) =>
        $.evolve({
          noteDraft: value,
          noteBaseline: $.model.noteBaseline ?? baseline,
          noteError: undefined,
          noteFeedback: undefined,
          noteState: "idle",
        }),
      SubmitNote: ({ team, limit, baseline }) => {
        if ($.model.noteState === "working") {
          return $.model;
        }
        const draft = $.model.noteDraft ?? baseline;
        if (Array.from(draft.trim()).length > limit) {
          return $.evolve({
            noteError: `A team note can be up to ${String(limit)} characters. Shorten it and save again.`,
            noteFeedback: {
              type: "attention",
              message: "The note was not saved.",
              needsSignIn: false,
            },
            noteState: "idle",
          });
        }
        return $.evolve({
          noteState: "working",
          noteError: undefined,
          noteFeedback: undefined,
        }).run(
          SaveTeamNoteCommand.make({ team, note: draft }).pipe(
            Command.match({
              onSuccess: (result) =>
                result.outcome === "rejected"
                  ? TeamDetailMessage.SaveNoteRejected({ message: result.message })
                  : TeamDetailMessage.SaveNoteSucceeded({ note: result.note ?? "" }),
              onFailure: (error) => {
                const described = describeTeamQueryError(error, "note");
                return TeamDetailMessage.SaveNoteFailed({
                  message: described.message,
                  needsSignIn: described.kind === "authentication",
                });
              },
            }),
          ),
        );
      },
      SaveNoteSucceeded: ({ note }) =>
        $.evolve({
          noteDraft: note,
          noteBaseline: note,
          noteError: undefined,
          noteFeedback: undefined,
          noteState: "done",
        }),
      SaveNoteRejected: ({ message: errorMessage }) =>
        $.evolve({
          noteError: errorMessage,
          noteFeedback: {
            type: "attention",
            message: "The note was not saved.",
            needsSignIn: false,
          },
          noteState: "idle",
        }),
      SaveNoteFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          noteFeedback: { type: "attention", message: errorMessage, needsSignIn },
          noteState: "idle",
        }),
      GoToSignIn: () =>
        $.run(
          Router.push(
            AppRoute,
            AppRoute.Auth({ search: { redirect: `/teams/${$.props.teamId}` } }),
          ).pipe(Command.asNoop),
        ),
    }),
  view: (h, model) => {
    const teamsQuery = h.queries.teams;
    const overviewQuery = h.queries.overview;
    const teams = teamsQuery._tag === "Success" ? teamsQuery.value : [];
    const team: TeamSummaryView | undefined = teams.find((item) => item.team.id === h.props.teamId);
    const isLoading = teamsQuery._tag === "Initial";
    const showProvider = showsProvider(teams);
    const overview = overviewQuery._tag === "Success" ? overviewQuery.value : undefined;
    const overviewFailed = overviewQuery._tag === "Failure";

    const toFeedback = (
      stored: typeof TeamDetailFeedbackSchema.Type | undefined,
    ): ActionFeedbackState<typeof TeamDetailMessage.Type> | undefined =>
      stored === undefined
        ? undefined
        : {
            type: stored.type,
            message: stored.message,
            ...(stored.needsSignIn
              ? {
                  recovery: {
                    label: "Sign in again",
                    onPress: TeamDetailMessage.GoToSignIn(),
                  },
                }
              : {}),
          };

    const baselineNote = team?.team.ownerNote ?? "";
    const noteDraft = model.noteDraft ?? baselineNote;
    const noteCount = Array.from(noteDraft).length;
    const lastRun = team === undefined ? undefined : teamLastRun(team);

    return Page(h, {
      back: TextLink(h, {
        leadingIcon: ArrowLeftIcon(h, { size: "sm" }),
        href: AppRoute.print(AppRoute.Teams()),
        type: "meta",
        children: "All teams",
      }),
      title: team?.team.name ?? "Team",
      titleVariant: "name",
      children: Stack(h, {
        gap: "lg",
        children: [
          isLoading
            ? LoadingState(h, { label: "Loading team", children: "Loading this team…" })
            : team === undefined
              ? EmptyState(h, {
                  title: "Team not found.",
                  children:
                    "This team is not available to the current account. Return to the team list.",
                })
              : Stack(h, {
                  gap: "xl",
                  children: [
                    Stack(h, {
                      gap: "md",
                      children: [
                        Stack(h, {
                          gap: "2xs",
                          children: [
                            Text(h, {
                              type: "meta",
                              tone: "muted",
                              children: teamContextLabel(team.team, showProvider),
                            }),
                            TeamAttention(h, { team }),
                          ],
                        }),
                        Inline(h, {
                          gap: "md",
                          justify: "between",
                          fullWidth: true,
                          children: [
                            TeamProviderLink(h, { team: team.team, showProvider }),
                            TeamControlsView(h, {
                              team,
                              pendingAction: model.pendingAction,
                              onControl: (action) => TeamDetailMessage.Control({ action }),
                            }),
                          ],
                        }),
                        ActionFeedback(h, { feedback: toFeedback(model.controlFeedback) }),
                      ],
                    }),
                    renderSeasonOverview(h, overview, overviewFailed),
                    Stack(h, {
                      as: "section",
                      gap: "sm",
                      labelledBy: "team-activity-title",
                      children: [
                        SectionTitle(h, { id: "team-activity-title", children: "Lineup runs" }),
                        team.recentRuns.length > 0
                          ? renderRunActivity(h, team.recentRuns)
                          : EmptyState(h, {
                              title: "No lineup runs today.",
                              children:
                                lastRun === undefined
                                  ? "Runs appear after the first scheduled or manual check."
                                  : [
                                      "Last run: ",
                                      Time(h, {
                                        datetime: lastRun.updatedAt,
                                        children: formatReaderTime(lastRun.updatedAt),
                                      }),
                                    ],
                            }),
                      ],
                    }),
                    Stack(h, {
                      as: "section",
                      gap: "sm",
                      labelledBy: "team-note-title",
                      children: [
                        SectionTitle(h, { id: "team-note-title", children: "Owner note" }),
                        Text(h, {
                          type: "body",
                          tone: "muted",
                          children: "This note is private and never sent to your league.",
                        }),
                        Form(h, {
                          key: "team-note-form",
                          gap: "md",
                          onSubmit: TeamDetailMessage.SubmitNote({
                            team: team.team.id,
                            limit: team.team.ownerNoteLimit,
                            baseline: baselineNote,
                          }),
                          children: [
                            TextArea(h, {
                              key: "team-note-textarea",
                              ariaLabel: "Note for this team",
                              error: model.noteError,
                              rows: 5,
                              value: noteDraft,
                              onUpdate: ({ value }) =>
                                TeamDetailMessage.NoteChanged({ value, baseline: baselineNote }),
                            }),
                            Text(h, {
                              type: "meta",
                              tone: "muted",
                              children: `${String(noteCount)} of ${String(team.team.ownerNoteLimit)} characters`,
                            }),
                            ActionBar(h, {
                              primary: Button(h, {
                                confirmed: true,
                                state: model.noteState,
                                type: "submit",
                                children: "Save note",
                              }),
                            }),
                          ],
                        }),
                        Text(h, {
                          as: "span",
                          role: "status",
                          srOnly: true,
                          children: model.noteState === "done" ? "Note saved." : "",
                        }),
                        ActionFeedback(h, { feedback: toFeedback(model.noteFeedback) }),
                      ],
                    }),
                    Inline(h, {
                      gap: "sm",
                      children: TextLink(h, {
                        href: AppRoute.print(
                          AppRoute.Feedback({
                            search: {
                              surface: "team",
                              team: team.team.id,
                              teamName: team.team.name,
                            },
                          }),
                        ),
                        tone: "quiet",
                        type: "meta",
                        children: "Report a problem with this team",
                      }),
                    }),
                  ],
                }),
        ],
      }),
    });
  },
});

const TeamDetailContent = TeamDetailContentBase.pipe(
  Component.provide(
    Layer.mergeAll(
      TeamsQuery.layer,
      TeamOverviewQuery.layer,
      ControlTeamCommand.layer,
      SaveTeamNoteCommand.layer,
    ),
  ),
);

export const TeamDetailPage = Html.component({
  name: "TeamDetailPage",
  props: Schema.Struct({ teamId: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.TeamDetail({ params: { teamId: h.props.teamId } }),
      },
      slots: {
        body: TeamDetailContent(h, {
          key: `team-${h.props.teamId}`,
          props: { teamId: h.props.teamId },
        }),
      },
    }),
});
