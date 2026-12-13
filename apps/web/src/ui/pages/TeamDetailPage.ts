import { Command, Component, Router, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { TeamScoringFormat } from "@lineupgrade/backend/connections/FantasyTeam";
import { Effect, Layer, Schema } from "effect";

import type {
  LineupRunView,
  TeamMatchupPlayerView,
  TeamNoteSaveResult,
  TeamOverviewView,
  TeamSummaryView,
} from "#contracts/connections/teamContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { UnsavedChangesProvider } from "#ui/app-shell/UnsavedChanges.ts";
import {
  cardFormatLabel,
  categoryStat,
  describeTeamQueryError,
  expectedAutomationStatus,
  formatNumber,
  groupRuns,
  matchupFacts,
  optimisticAutomation,
  ordinal,
  pauseResumeLabel,
  runExplanation,
  runStatusLabel,
  scoreText,
  seasonFacts,
  type SeasonFactsData,
  showsProvider,
  targetLabel,
  teamAutomation,
  teamContextLabel,
  teamLastRun,
  totalCategoryPoints,
  toTeamOverviewFromCard,
} from "#ui/pages/teams/teamHelpers.ts";
import {
  ControlTeamCommand,
  MatchupLeadLine,
  ScorePair,
  TeamAttention,
  TeamControlsSkeleton,
  TeamControlsView,
  TeamProviderLink,
} from "#ui/pages/teams/teamParts.ts";
import {
  type CachedTeamDetailCounts,
  readCachedTeamDetailCounts,
  readCachedTeamLayout,
  writeCachedTeamDetailCounts,
} from "#ui/pages/teams/teamSkeletonCache.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { TeamsTag } from "#ui/queries/tags.ts";
import { TeamCardsQuery, TeamOverviewQuery, TeamsQuery } from "#ui/queries/TeamQueries.ts";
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
import { Page, PageSections } from "#ui/shared-ui/Page.ts";
import { RuleList, RuleListItem } from "#ui/shared-ui/RuleList.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { BadgeSkeleton, TableSkeleton, TextSkeleton } from "#ui/shared-ui/Skeleton.ts";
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
  settlingAction: Schema.optional(TeamActionSchema),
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

const pointsPlayerColumnsWithProj = [
  { label: "Slot", width: "w-20" },
  { label: "Player" },
  { label: "Proj", align: "end" as const, width: "w-16" },
  { label: "Pts", align: "end" as const, width: "w-16" },
];

const pointsPlayerColumnsWithoutProj = [
  { label: "Slot", width: "w-20" },
  { label: "Player" },
  { label: "Pts", align: "end" as const, width: "w-16" },
];

function renderPointsPlayersSkeleton<M>(
  h: Html.H<M>,
  counts: CachedTeamDetailCounts | undefined,
): View.Content<M> {
  const starterRows = counts?.starterCount ?? 9;
  const benchRows = counts?.benchCount ?? 6;
  const showProjected = counts?.hasProjectedPlayers === true;
  const columns = showProjected ? pointsPlayerColumnsWithProj : pointsPlayerColumnsWithoutProj;
  const skeletonRows = (count: number): ReadonlyArray<ReadonlyArray<View.Content<M>>> =>
    Array.from({ length: count }, () => [
      TextSkeleton(h, { type: "label", width: "w-8" }),
      Stack(h, {
        gap: "2xs",
        children: [
          TextSkeleton(h, { type: "body", width: "w-32" }),
          TextSkeleton(h, { type: "meta", width: "w-20" }),
        ],
      }),
      ...(showProjected ? [TextSkeleton(h, { type: "body", width: "w-full" })] : []),
      TextSkeleton(h, { type: "body", width: "w-full" }),
    ]);

  return Stack(h, {
    gap: "md",
    children: [
      Table(h, {
        label: "Loading starting lineup",
        columns,
        rows: skeletonRows(starterRows),
        footer: Inline(h, {
          gap: "sm",
          justify: "between",
          fullWidth: true,
          children: [
            TextSkeleton(h, { type: "body-strong", width: "w-24" }),
            TextSkeleton(h, { type: "body-strong", width: "w-14" }),
          ],
        }),
      }),
      benchRows > 0 &&
        Stack(h, {
          gap: "xs",
          children: [
            Text(h, { type: "label", tone: "muted", children: "Bench" }),
            Table(h, {
              label: "Loading bench",
              columns,
              rows: skeletonRows(benchRows),
            }),
          ],
        }),
    ],
  });
}

function playerMetaLine(player: TeamMatchupPlayerView): string {
  const parts = [
    ...(player.proTeam === undefined ? [] : [player.proTeam]),
    ...(player.opponent === undefined ? [] : [player.opponent]),
    ...(player.injuryCode === undefined ? [] : [player.injuryCode]),
  ];
  return parts.length === 0 ? "\u00A0" : parts.join(" · ");
}

function sumPlayerNumbers(
  players: ReadonlyArray<TeamMatchupPlayerView>,
  pick: (player: TeamMatchupPlayerView) => number | null,
): number | undefined {
  let total = 0;
  let seen = false;
  for (const player of players) {
    const value = pick(player);
    if (value !== null) {
      total += value;
      seen = true;
    }
  }
  return seen ? total : undefined;
}

function renderPointsPlayersSection<M>(
  h: Html.H<M>,
  players: ReadonlyArray<TeamMatchupPlayerView>,
): View.Content<M> {
  const starters = players.filter((player) => !player.isBench);
  const bench = players.filter((player) => player.isBench);
  const showProjected = players.some((player) => player.projectedPoints !== null);
  const columns = showProjected ? pointsPlayerColumnsWithProj : pointsPlayerColumnsWithoutProj;
  const starterPointsTotal = sumPlayerNumbers(starters, (player) => player.points);
  const starterProjectedTotal = sumPlayerNumbers(starters, (player) => player.projectedPoints);

  const playerRow = (
    player: TeamMatchupPlayerView,
    muted: boolean,
  ): ReadonlyArray<View.Content<M>> => [
    Text(h, {
      type: "label",
      tone: muted ? "faint" : "muted",
      nowrap: true,
      children: player.slot,
    }),
    Stack(h, {
      gap: "2xs",
      children: [
        Text(h, {
          type: "body",
          tone: muted ? "muted" : "default",
          truncate: true,
          children: player.name,
        }),
        Text(h, {
          type: "meta",
          tone: muted ? "faint" : "muted",
          truncate: true,
          children: playerMetaLine(player),
        }),
      ],
    }),
    ...(showProjected
      ? [
          Text(h, {
            numeric: true,
            nowrap: true,
            type: "body",
            tone: player.projectedPoints === null || muted ? "faint" : "muted",
            children: scoreText(player.projectedPoints),
          }),
        ]
      : []),
    Text(h, {
      numeric: true,
      nowrap: true,
      type: !muted && player.points !== null && player.points > 0 ? "body-strong" : "body",
      tone:
        player.points === null
          ? "faint"
          : muted
            ? "muted"
            : player.points > 0
              ? "default"
              : "muted",
      children: scoreText(player.points),
    }),
  ];

  return Stack(h, {
    gap: "md",
    children: [
      starters.length > 0 &&
        Table(h, {
          label: "Starting lineup",
          columns,
          rows: starters.map((player) => playerRow(player, false)),
          footer: Inline(h, {
            gap: "sm",
            justify: "between",
            fullWidth: true,
            children: [
              Text(h, { type: "body-strong", children: "Starters total" }),
              Inline(h, {
                gap: "md",
                align: "baseline",
                nowrap: true,
                children: [
                  showProjected &&
                    starterProjectedTotal !== undefined &&
                    Text(h, {
                      numeric: true,
                      type: "meta",
                      tone: "muted",
                      children: `Proj ${scoreText(starterProjectedTotal)}`,
                    }),
                  Text(h, {
                    numeric: true,
                    type: "body-strong",
                    children: scoreText(starterPointsTotal ?? null),
                  }),
                ],
              }),
            ],
          }),
        }),
      bench.length > 0 &&
        Stack(h, {
          gap: "xs",
          children: [
            Text(h, { type: "label", tone: "muted", children: "Bench" }),
            Table(h, {
              label: "Bench players",
              columns,
              rows: bench.map((player) => playerRow(player, true)),
            }),
          ],
        }),
    ],
  });
}

function renderSeasonOverviewSkeleton<M>(
  h: Html.H<M>,
  format: TeamScoringFormat | undefined,
  counts: CachedTeamDetailCounts | undefined,
): View.Content<M> {
  const formatLabel = cardFormatLabel(format);
  const title = format === "rotisserie" ? "My categories" : "This week";
  const points = format === "head_to_head_points" || format === "points" || format === "rotisserie";
  const pointsLineup = format === "head_to_head_points" || format === "points";
  const period = format !== "rotisserie";
  const remainingGames = format === "head_to_head_categories";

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
            TextSkeleton(h, { type: "body-strong", width: "w-24" }),
            TextSkeleton(h, { type: "meta", width: "w-28" }),
            period && TextSkeleton(h, { type: "meta", width: "w-32" }),
            period && TextSkeleton(h, { type: "meta", width: "w-36" }),
            points && TextSkeleton(h, { type: "meta", width: "w-36" }),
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
            formatLabel === undefined
              ? BadgeSkeleton(h)
              : Badge(h, { tone: "neutral", children: formatLabel }),
          children: title,
        }),
        format === "rotisserie"
          ? TableSkeleton(h, {
              label: "Loading category standings",
              columns: [
                { label: "Category" },
                { label: "Stat", align: "end", width: "w-16" },
                { label: "Place", align: "end", width: "w-14" },
                { label: "Pts", align: "end", width: "w-12" },
              ],
              rows: counts?.categoryCount ?? 10,
              footerLabel: "Total points",
            })
          : Stack(h, {
              gap: "md",
              children: [
                Stack(h, {
                  gap: "xs",
                  children: [
                    TextSkeleton(h, { type: "body-strong", width: "w-28" }),
                    TextSkeleton(h, { type: "meta", width: "w-48" }),
                    points && TextSkeleton(h, { type: "meta", width: "w-40" }),
                    remainingGames && TextSkeleton(h, { type: "meta", width: "w-40" }),
                  ],
                }),
                format === "head_to_head_categories" &&
                  TableSkeleton(h, {
                    label: "Loading matchup categories",
                    columns: [
                      { label: "Category" },
                      { label: "You", align: "end", width: "w-16" },
                      { label: "Them", align: "end", width: "w-16" },
                    ],
                    rows: counts?.categoryCount ?? 10,
                  }),
                pointsLineup && renderPointsPlayersSkeleton(h, counts),
              ],
            }),
      ],
    }),
  });
}

function renderSeasonOverview<M>(
  h: Html.H<M>,
  overview: TeamOverviewView | undefined,
  options: {
    readonly loading: boolean;
    readonly failed: boolean;
    readonly scoringFormat: TeamScoringFormat | undefined;
    readonly categoryValuesLoading: boolean;
    readonly playersLoading: boolean;
    readonly cachedCounts: CachedTeamDetailCounts | undefined;
  },
): View.Content<M> {
  if (overview === undefined) {
    if (options.loading) {
      return renderSeasonOverviewSkeleton(h, options.scoringFormat, options.cachedCounts);
    }
    return Stack(h, {
      as: "section",
      gap: "sm",
      labelledBy: "team-season-title",
      children: [
        SectionTitle(h, { id: "team-season-title", children: "Season" }),
        Text(h, {
          type: "meta",
          tone: "muted",
          children: options.failed
            ? "Season facts did not load. Lineup runs still work."
            : "Season facts were not published.",
        }),
      ],
    });
  }

  if (overview.reason !== undefined) {
    return Stack(h, {
      as: "section",
      gap: "sm",
      labelledBy: "team-season-title",
      children: [
        SectionTitle(h, { id: "team-season-title", children: "Season" }),
        Text(h, {
          type: "meta",
          tone: "muted",
          children: options.failed
            ? "Season facts did not load. Lineup runs still work."
            : overview.reason,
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
  const effectiveFormat = overview.format ?? options.scoringFormat;
  const format = cardFormatLabel(effectiveFormat) ?? overview.league?.scoringLabel;
  const title = effectiveFormat === "rotisserie" ? "My categories" : "This week";
  const categoryRows = (overview.categoryPoints ?? []).filter(
    (row) => row.scoring !== "informational",
  );
  const matchupCategories = (overview.matchup?.categories ?? []).filter(
    (row) => row.scoring !== "informational",
  );
  const totalPoints = totalCategoryPoints(categoryRows);
  const gamesCaps = overview.league?.gamesCaps;
  const gamesUsage = overview.gamesUsage;

  const rotoCell = (formatted: string | undefined): View.Content<M> =>
    formatted !== undefined
      ? Text(h, { numeric: true, type: "body", children: formatted })
      : options.categoryValuesLoading
        ? TextSkeleton(h, { type: "body", width: "w-full" })
        : Text(h, { numeric: true, type: "body", tone: "muted", children: "–" });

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
            ...(facts.period?.details ?? []).map((detail) =>
              Text(h, { type: "meta", tone: "muted", children: detail }),
            ),
            facts.pointsLine !== undefined &&
              Text(h, { numeric: true, type: "meta", tone: "muted", children: facts.pointsLine }),
            gamesCaps?.gamesPlayed !== undefined &&
              Text(h, {
                numeric: true,
                type: "meta",
                tone: "muted",
                children: `Max games: ${formatNumber(gamesCaps.gamesPlayed)}`,
              }),
            gamesCaps?.inningsPitched !== undefined &&
              Text(h, {
                numeric: true,
                type: "meta",
                tone: "muted",
                children: `Max innings: ${formatNumber(gamesCaps.inningsPitched)}`,
              }),
            gamesUsage?.status === "available" &&
              gamesUsage.games.length > 0 &&
              Stack(h, {
                gap: "2xs",
                children: gamesUsage.games.map((entry) =>
                  Text(h, {
                    numeric: true,
                    type: "meta",
                    tone: "muted",
                    children: `${entry.position}: ${formatNumber(entry.played)} played · ${formatNumber(entry.projected)} proj`,
                  }),
                ),
              }),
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
              gap: "md",
              children: [
                Stack(h, {
                  gap: "xs",
                  children: [
                    matchup.lead !== undefined && MatchupLeadLine(h, { lead: matchup.lead }),
                    Text(h, { type: "meta", tone: "muted", children: matchup.opponent }),
                    matchup.projected !== undefined &&
                      Text(h, {
                        numeric: true,
                        type: "meta",
                        tone: "muted",
                        children: [
                          "Projected ",
                          ScorePair(h, { score: matchup.projected, type: "meta" }),
                          matchup.winChance !== undefined && ` · ${matchup.winChance}`,
                        ],
                      }),
                    matchup.remaining !== undefined &&
                      Text(h, {
                        numeric: true,
                        type: "meta",
                        tone: "muted",
                        children:
                          matchup.projected === undefined && matchup.winChance !== undefined
                            ? `${matchup.remaining} · ${matchup.winChance}`
                            : matchup.remaining,
                      }),
                    matchup.projected === undefined &&
                      matchup.remaining === undefined &&
                      matchup.winChance !== undefined &&
                      Text(h, {
                        numeric: true,
                        type: "meta",
                        tone: "muted",
                        children: matchup.winChance,
                      }),
                  ],
                }),
                effectiveFormat === "head_to_head_categories" &&
                  matchupCategories.length > 0 &&
                  Table(h, {
                    label: "Matchup categories",
                    columns: [
                      { label: "Category" },
                      { label: "You", align: "end", width: "w-16" },
                      { label: "Them", align: "end", width: "w-16" },
                    ],
                    rows: matchupCategories.map((row) => [
                      Text(h, {
                        type: "body",
                        children: row.name,
                      }),
                      Text(h, {
                        numeric: true,
                        type: row.result === "win" ? "body-strong" : "body",
                        tone:
                          row.own === null ? "faint" : row.result === "win" ? "default" : "faint",
                        emphasis: row.result === "win" ? "strong" : undefined,
                        children: row.own === null ? "–" : categoryStat(row.own, row.name),
                      }),
                      Text(h, {
                        numeric: true,
                        type: row.result === "loss" ? "body-strong" : "body",
                        tone:
                          row.opponent === null
                            ? "faint"
                            : row.result === "loss"
                              ? "default"
                              : "faint",
                        emphasis: row.result === "loss" ? "strong" : undefined,
                        children:
                          row.opponent === null ? "–" : categoryStat(row.opponent, row.name),
                      }),
                    ]),
                  }),
                (effectiveFormat === "head_to_head_points" || effectiveFormat === "points") &&
                  (overview.matchupPlayers !== undefined && overview.matchupPlayers.length > 0
                    ? renderPointsPlayersSection(h, overview.matchupPlayers)
                    : options.playersLoading
                      ? renderPointsPlayersSkeleton(h, options.cachedCounts)
                      : null),
              ],
            })
          : categoryRows.length > 0
            ? Table(h, {
                label: "Category standings",
                columns: [
                  { label: "Category" },
                  { label: "Stat", align: "end", width: "w-16" },
                  { label: "Place", align: "end", width: "w-14" },
                  { label: "Pts", align: "end", width: "w-12" },
                ],
                rows: categoryRows.map((row) => [
                  Text(h, { type: "body", children: row.name }),
                  rotoCell(row.total === null ? undefined : categoryStat(row.total, row.name)),
                  rotoCell(row.place === null ? undefined : ordinal(row.place)),
                  rotoCell(row.value === null ? undefined : formatNumber(row.value)),
                ]),
                footer: Inline(h, {
                  gap: "sm",
                  justify: "between",
                  fullWidth: true,
                  children: [
                    Text(h, { type: "body-strong", children: "Total points" }),
                    totalPoints !== undefined
                      ? Text(h, {
                          numeric: true,
                          type: "body-strong",
                          children: formatNumber(totalPoints),
                        })
                      : options.categoryValuesLoading
                        ? TextSkeleton(h, { type: "body-strong", width: "w-12" })
                        : Text(h, {
                            numeric: true,
                            type: "body-strong",
                            tone: "muted",
                            children: "–",
                          }),
                  ],
                }),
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
    cards: {
      query: TeamCardsQuery,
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
        $.evolve({
          pendingAction: action,
          settlingAction: undefined,
          controlFeedback: undefined,
        }).run(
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
      ControlSucceeded: () =>
        $.evolve({
          pendingAction: undefined,
          settlingAction: $.model.pendingAction,
        }),
      ControlFailed: ({ message: errorMessage, needsSignIn }) =>
        $.evolve({
          pendingAction: undefined,
          settlingAction: undefined,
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
    const cardsQuery = h.queries.cards;
    const overviewQuery = h.queries.overview;
    const teams = teamsQuery._tag === "Success" ? teamsQuery.value : [];
    const cards = cardsQuery._tag === "Success" ? cardsQuery.value : [];
    const team: TeamSummaryView | undefined = teams.find((item) => item.team.id === h.props.teamId);
    const cachedCard = cards.find((card) => card.summary.team.id === h.props.teamId);
    const isLoading = teamsQuery._tag === "Initial";
    const cachedTeams = isLoading ? readCachedTeamLayout() : [];
    const cachedTeam = cachedTeams.find((item) => item.id === h.props.teamId);
    const showCachedProvider =
      cachedTeams[0] !== undefined &&
      cachedTeams.some((item) => item.provider !== cachedTeams[0]?.provider);
    const showProvider = showsProvider(teams);
    const fetchedOverview = overviewQuery._tag === "Success" ? overviewQuery.value : undefined;
    if (fetchedOverview !== undefined) {
      const players = fetchedOverview.matchupPlayers;
      const matchupCats = (fetchedOverview.matchup?.categories ?? []).filter(
        (row) => row.scoring !== "informational",
      );
      const rotoCats = (fetchedOverview.categoryPoints ?? []).filter(
        (row) => row.scoring !== "informational",
      );
      const categoryCount =
        matchupCats.length > 0
          ? matchupCats.length
          : rotoCats.length > 0
            ? rotoCats.length
            : undefined;
      writeCachedTeamDetailCounts(h.props.teamId, {
        ...(players === undefined
          ? {}
          : {
              starterCount: players.filter((player) => !player.isBench).length,
              benchCount: players.filter((player) => player.isBench).length,
              hasProjectedPlayers: players.some((player) => player.projectedPoints !== null),
            }),
        ...(categoryCount === undefined ? {} : { categoryCount }),
      });
    }
    const cachedCounts = readCachedTeamDetailCounts(h.props.teamId);
    const overview =
      cachedCard !== undefined
        ? toTeamOverviewFromCard(cachedCard, fetchedOverview)
        : fetchedOverview;
    const overviewLoading =
      overview === undefined && (overviewQuery._tag === "Initial" || cardsQuery._tag === "Initial");
    const overviewFailed = overview === undefined && overviewQuery._tag === "Failure";
    const categoryValuesLoading =
      overviewQuery._tag === "Initial" &&
      (overview?.format === "rotisserie" || team?.team.scoringFormat === "rotisserie");
    const playersLoading =
      overviewQuery._tag === "Initial" &&
      (overview?.format === "head_to_head_points" ||
        overview?.format === "points" ||
        team?.team.scoringFormat === "head_to_head_points" ||
        team?.team.scoringFormat === "points");

    const settlingAction =
      team !== undefined &&
      model.settlingAction !== undefined &&
      team.team.automation.status !== expectedAutomationStatus(model.settlingAction)
        ? model.settlingAction
        : undefined;
    const optimisticAction = model.pendingAction ?? settlingAction;
    const displayTeam =
      team === undefined || optimisticAction === undefined
        ? team
        : {
            ...team,
            team: {
              ...team.team,
              automation: optimisticAutomation(team.team.automation, optimisticAction),
            },
          };
    const pauseNote =
      displayTeam === undefined ? undefined : pauseResumeLabel(teamAutomation(displayTeam));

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
    const noteChanged = noteDraft !== baselineNote;
    const noteCount = Array.from(noteDraft).length;
    const lastRun = team === undefined ? undefined : teamLastRun(team);

    return Page(h, {
      back: TextLink(h, {
        leadingIcon: ArrowLeftIcon(h, { size: "sm" }),
        href: AppRoute.print(AppRoute.Teams()),
        type: "meta",
        children: "All teams",
      }),
      title: team?.team.name ?? cachedTeam?.name ?? "Team",
      titleVariant: "name",
      children: Stack(h, {
        gap: "lg",
        children: [
          isLoading
            ? cachedTeam !== undefined
              ? PageSections(h, {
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
                              children: teamContextLabel(cachedTeam, showCachedProvider),
                            }),
                          ],
                        }),
                        Inline(h, {
                          gap: "md",
                          justify: "between",
                          fullWidth: true,
                          children: [
                            TextSkeleton(h, { type: "meta", width: "w-24" }),
                            TeamControlsSkeleton(h),
                          ],
                        }),
                      ],
                    }),
                    renderSeasonOverview(h, undefined, {
                      loading: true,
                      failed: false,
                      scoringFormat: cachedTeam.scoringFormat,
                      categoryValuesLoading: false,
                      playersLoading: true,
                      cachedCounts,
                    }),
                  ],
                })
              : LoadingState(h, { label: "Loading team", children: "Loading this team…" })
            : team === undefined
              ? EmptyState(h, {
                  title: "Team not found.",
                  children:
                    "This team is not available to the current account. Return to the team list.",
                })
              : PageSections(h, {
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
                        Stack(h, {
                          gap: "2xs",
                          children: [
                            Inline(h, {
                              gap: "md",
                              justify: "between",
                              fullWidth: true,
                              children: [
                                TeamProviderLink(h, { team: team.team, showProvider }),
                                TeamControlsView(h, {
                                  team: displayTeam ?? team,
                                  pendingAction: model.pendingAction,
                                  onControl: (action) => TeamDetailMessage.Control({ action }),
                                }),
                              ],
                            }),
                            pauseNote !== undefined &&
                              Text(h, { type: "meta", tone: "muted", children: pauseNote }),
                          ],
                        }),
                        ActionFeedback(h, { feedback: toFeedback(model.controlFeedback) }),
                      ],
                    }),
                    renderSeasonOverview(h, overview, {
                      loading: overviewLoading,
                      failed: overviewFailed,
                      scoringFormat: team.team.scoringFormat,
                      categoryValuesLoading,
                      playersLoading,
                      cachedCounts,
                    }),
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
                                disabled: !noteChanged,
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

export const TeamDetailPage = TeamDetailContentBase.pipe(
  Component.provide(
    Layer.mergeAll(
      TeamsQuery.layer,
      TeamCardsQuery.layer,
      TeamOverviewQuery.layer,
      ControlTeamCommand.layer,
      SaveTeamNoteCommand.layer,
    ),
  ),
);
