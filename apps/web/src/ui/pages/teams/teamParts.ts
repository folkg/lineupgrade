import { Command, type View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { TeamScoringFormat } from "@lineupgrade/backend/connections/FantasyTeam";
import { Effect, Schema } from "effect";

import { providerDisplayName } from "#contracts/connections/providerLabels.ts";
import type {
  TeamCardView,
  TeamControlData,
  TeamSummaryView,
  TeamView,
} from "#contracts/connections/teamContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import {
  matchupFacts,
  type MatchupLead,
  optimisticAutomation,
  type ScoreView,
  scoreText,
  seasonFacts,
  type SeasonFactsData,
  teamAutomation,
} from "#ui/pages/teams/teamHelpers.ts";
import { AppQueryError, unwrapUseCase } from "#ui/queries/schema.ts";
import { TeamsTag } from "#ui/queries/tags.ts";
import { AppRoute } from "#ui/routes.ts";
import { CardNote } from "#ui/shared-ui/Card.ts";
import { ExternalTextLink } from "#ui/shared-ui/ExternalTextLink.ts";
import { IconButton } from "#ui/shared-ui/IconButton.ts";
import { ArrowUpRightIcon, PauseIcon, PlayIcon } from "#ui/shared-ui/icons.ts";
import { Inline } from "#ui/shared-ui/Inline.ts";
import { IconButtonSkeleton, SwitchSkeleton, TextSkeleton } from "#ui/shared-ui/Skeleton.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Switch } from "#ui/shared-ui/Switch.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextLink } from "#ui/shared-ui/TextLink.ts";

export class ControlTeamCommand extends Command.Service<ControlTeamCommand>()(
  "teams/ControlTeamCommand",
  {
    args: {
      team: Schema.String,
      action: Schema.Literals(["enable", "disable", "pause-today", "resume"]),
    },
    success: Schema.Void,
    error: AppQueryError,
    invalidates: () => [TeamsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team, action }) =>
          unwrapUseCase(api.controlTeam({ team, action })).pipe(Effect.asVoid),
    ),
  );
}

export class RefreshTeamsCommand extends Command.Service<RefreshTeamsCommand>()(
  "teams/RefreshTeamsCommand",
  {
    args: {},
    success: Schema.Void,
    error: AppQueryError,
    invalidates: () => [TeamsTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.refreshTeams()).pipe(Effect.asVoid)),
  );
}

export class InvalidateTeamsCommand extends Command.Service<InvalidateTeamsCommand>()(
  "teams/InvalidateTeamsCommand",
  {
    args: {},
    success: Schema.Void,
    error: Schema.Never,
    invalidates: () => [TeamsTag],
  },
) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.void));
}

export function TeamAttention<M>(
  h: Html.H<M>,
  options: { readonly team: TeamSummaryView },
): View.Content<M> | null {
  if (options.team.connectionStatus === "ready") {
    return null;
  }
  const provider = providerDisplayName(options.team.team.provider);
  return Stack(h, {
    gap: "xs",
    children: [
      options.team.connectionStatus === "reconnect-required" &&
        Text(h, {
          as: "span",
          type: "meta",
          children: [
            `${provider} needs a new sign-in before lineup checks can run. `,
            TextLink(h, {
              href: AppRoute.print(AppRoute.Account()),
              type: "meta",
              children: "Reconnect",
            }),
          ],
        }),
      options.team.connectionStatus === "disconnected" &&
        Text(h, {
          as: "span",
          type: "meta",
          children: [
            `${provider} is disconnected, so lineup checks cannot run. `,
            TextLink(h, {
              href: AppRoute.print(AppRoute.Account()),
              type: "meta",
              children: "Reconnect",
            }),
          ],
        }),
      options.team.connectionStatus === "linking" &&
        Text(h, { type: "meta", children: `${provider} sign-in is in progress.` }),
    ],
  });
}

export function TeamProviderLink<M>(
  h: Html.H<M>,
  options: { readonly team: TeamView; readonly showProvider: boolean },
): View.Content<M> | null {
  if (options.team.providerUrl === undefined) {
    return null;
  }
  const provider = providerDisplayName(options.team.provider);
  return ExternalTextLink(h, {
    href: options.team.providerUrl,
    label: `Open ${options.team.name} in ${provider}`,
    tone: "quiet",
    trailingIcon: ArrowUpRightIcon(h, { size: "sm" }),
    type: "meta",
    children: options.showProvider ? "Open" : `Open in ${provider}`,
  });
}

export function ScorePair<M>(
  h: Html.H<M>,
  options: {
    readonly score: ScoreView;
    readonly type: "body-strong" | "meta";
  },
): View.Content<M> {
  return Inline(h, {
    as: "span",
    gap: "2xs",
    align: "baseline",
    nowrap: true,
    children: [
      Text(h, { as: "span", type: options.type, children: scoreText(options.score.points) }),
      Text(h, { as: "span", type: options.type, tone: "muted", children: "–" }),
      Text(h, {
        as: "span",
        type: options.type,
        children: scoreText(options.score.opponentPoints),
      }),
    ],
  });
}

export function MatchupLeadLine<M>(
  h: Html.H<M>,
  options: { readonly lead: MatchupLead },
): View.Content<M> {
  return options.lead.kind === "categories"
    ? Text(h, { numeric: true, type: "body-strong", children: options.lead.record })
    : Text(h, {
        numeric: true,
        type: "body-strong",
        children: ScorePair(h, { score: options.lead.score, type: "body-strong" }),
      });
}

function CardSeasonFactsSkeleton<M>(
  h: Html.H<M>,
  format: TeamScoringFormat | undefined,
): View.Content<M> {
  const points = format === "head_to_head_points" || format === "points" || format === "rotisserie";
  const period = format !== "rotisserie";
  const matchup =
    format === "head_to_head_categories" || format === "head_to_head_points" || format === "points";
  const projected = format === "head_to_head_points" || format === "points";
  const remainingGames = format === "head_to_head_categories";

  return Stack(h, {
    gap: "sm",
    children: [
      Stack(h, {
        gap: "2xs",
        children: [
          TextSkeleton(h, { type: "label", width: "w-14" }),
          TextSkeleton(h, { type: "body-strong", width: "w-32" }),
          period && TextSkeleton(h, { type: "meta", width: "w-36" }),
          period && TextSkeleton(h, { type: "meta", width: "w-44" }),
          points && TextSkeleton(h, { type: "meta", width: "w-48" }),
        ],
      }),
      matchup &&
        CardNote(h, {
          children: Stack(h, {
            gap: "2xs",
            children: [
              TextSkeleton(h, { type: "label", width: "w-28" }),
              TextSkeleton(h, { type: "body-strong", width: "w-24" }),
              TextSkeleton(h, { type: "meta", width: "w-44" }),
              projected && TextSkeleton(h, { type: "meta", width: "w-36" }),
              remainingGames && TextSkeleton(h, { type: "meta", width: "w-40" }),
            ],
          }),
        }),
    ],
  });
}

export function TeamSeasonFacts<M>(
  h: Html.H<M>,
  options: {
    readonly facts: TeamCardView | undefined;
    readonly failed: boolean;
    readonly format: TeamScoringFormat | undefined;
    readonly loading: boolean;
  },
): View.Content<M> {
  const season = options.facts?.season;
  if (season === undefined) {
    if (options.loading) {
      return CardSeasonFactsSkeleton(h, options.format);
    }
    return Text(h, {
      type: "meta",
      tone: "muted",
      children: options.failed
        ? "Season facts did not load. Runs and controls still work."
        : (options.facts?.reason ?? "Season facts were not published for this team."),
    });
  }

  const data: SeasonFactsData = {
    format: season.format,
    teamCount: season.teamCount,
    seasonOver: season.seasonOver,
    ...(season.currentWeek === undefined ? {} : { currentPeriod: season.currentWeek }),
    ...(season.endWeek === undefined ? {} : { lastPeriod: season.endWeek }),
    ...(season.usesPlayoffs === undefined ? {} : { usesPlayoffs: season.usesPlayoffs }),
    ...(season.playoffStartWeek === undefined ? {} : { playoffStartWeek: season.playoffStartWeek }),
    standing: season.standing,
    record: season.standing?.record,
    ...(season.matchup === undefined ? {} : { matchup: season.matchup }),
  };

  const facts = seasonFacts(data);
  const matchup = matchupFacts(data);

  return Stack(h, {
    gap: "sm",
    children: [
      Stack(h, {
        gap: "2xs",
        children: [
          Text(h, { type: "label", tone: "muted", children: "Season" }),
          (facts.place !== undefined || facts.record !== undefined) &&
            Inline(h, {
              gap: "sm",
              align: "baseline",
              children: [
                facts.place !== undefined &&
                  Text(h, { numeric: true, type: "body-strong", children: facts.place }),
                facts.record !== undefined &&
                  Text(h, { numeric: true, type: "meta", tone: "muted", children: facts.record }),
              ],
            }),
          facts.period !== undefined &&
            Text(h, { type: "meta", tone: "muted", children: facts.period.headline }),
          facts.period !== undefined &&
            facts.period.details.length > 0 &&
            Text(h, {
              type: "meta",
              tone: "muted",
              children: facts.period.details.join(" · "),
            }),
          facts.pointsLine !== undefined &&
            Text(h, { numeric: true, type: "meta", tone: "muted", children: facts.pointsLine }),
        ],
      }),
      matchup !== undefined &&
        CardNote(h, {
          children: Stack(h, {
            gap: "2xs",
            children: [
              Text(h, { type: "label", tone: "muted", children: "Current matchup" }),
              matchup.lead !== undefined && MatchupLeadLine(h, { lead: matchup.lead }),
              Text(h, {
                type: "meta",
                tone: "muted",
                children: matchup.opponent,
              }),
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
        }),
    ],
  });
}

export function TeamControlsSkeleton<M>(
  h: Html.H<M>,
  options: { readonly compact?: boolean | undefined } = {},
): View.Content<M> {
  return Inline(h, {
    gap: "sm",
    children: [SwitchSkeleton(h, { compact: options.compact }), IconButtonSkeleton(h)],
  });
}

export function TeamControlsView<M>(
  h: Html.H<M>,
  options: {
    readonly team: TeamSummaryView;
    readonly compact?: boolean | undefined;
    readonly pendingAction?: TeamControlData["action"] | undefined;
    readonly onControl: (action: TeamControlData["action"]) => NoInfer<M>;
  },
): View.Content<M> {
  const automation = optimisticAutomation(teamAutomation(options.team), options.pendingAction);
  const enabled = automation.status !== "disabled";
  const paused = automation.status === "paused-until-fantasy-day-end";
  const busy = options.pendingAction !== undefined || options.team.pending !== undefined;
  const switchWorking =
    options.pendingAction === "enable" ||
    options.pendingAction === "disable" ||
    options.team.pending?.action === "enable" ||
    options.team.pending?.action === "disable";
  const pauseWorking =
    options.pendingAction === "pause-today" ||
    options.pendingAction === "resume" ||
    options.team.pending?.action === "pause" ||
    options.team.pending?.action === "resume";

  return Inline(h, {
    gap: "sm",
    children: [
      Switch(h, {
        compact: options.compact,
        checked: enabled,
        disabled: busy,
        name: `Lineup checks for ${options.team.team.name}`,
        state: switchWorking ? "working" : "idle",
        onToggle: () => options.onControl(enabled ? "disable" : "enable"),
        children: "Lineup checks",
      }),
      IconButton(h, {
        disabled: !enabled || busy,
        label: paused
          ? "Resume lineup checks"
          : "Pause lineup checks for the rest of the fantasy day",
        title: !enabled ? "Turn on lineup checks to pause the rest of the fantasy day." : undefined,
        state: pauseWorking ? "working" : "idle",
        onPress: options.onControl(paused ? "resume" : "pause-today"),
        children: paused ? PlayIcon(h, { size: "md" }) : PauseIcon(h, { size: "md" }),
      }),
    ],
  });
}
