import type { TeamScoringFormat } from "@lineupgrade/backend/connections/FantasyTeam";

import { providerDisplayName } from "#contracts/connections/providerLabels.ts";
import type {
  LineupRunView,
  TeamAutomationView,
  TeamCardView,
  TeamControlData,
  TeamOverviewView,
  TeamSummaryView,
  TeamView,
} from "#contracts/connections/teamContract.ts";
import { leagueDisplayName, sportDisplayName } from "#contracts/connections/teamVocabulary.ts";
import type { AppQueryError } from "#ui/queries/schema.ts";
import {
  formatClockTime,
  formatDateTime,
  formatReaderTime,
  formatWeekday,
} from "#ui/shared-ui/formatTime.ts";

export function teamAutomation(team: TeamSummaryView): TeamAutomationView {
  return team.pending?.automation ?? team.team.automation;
}

export function teamLastRun(team: TeamSummaryView): LineupRunView | undefined {
  return team.pending === undefined ? team.lastRun : team.pending.lastRun;
}

export function teamContextLabel(
  team: {
    readonly league: TeamView["league"];
    readonly leagueName?: string | undefined;
    readonly provider: string;
    readonly season: number;
    readonly sport: TeamView["sport"];
  },
  showProvider: boolean,
): string {
  const sportAndSeason =
    team.leagueName === undefined
      ? `${sportDisplayName(team.sport)} · ${leagueDisplayName(team.league)} ${String(team.season)}`
      : `${team.leagueName} · ${sportDisplayName(team.sport)} · ${String(team.season)}`;
  return showProvider
    ? `${sportAndSeason} · ${providerDisplayName(team.provider)}`
    : sportAndSeason;
}

export function showsProvider(teams: ReadonlyArray<TeamSummaryView>): boolean {
  const first = teams[0];
  return first !== undefined && teams.some((team) => team.team.provider !== first.team.provider);
}

export function teamsBySportThenName(
  teams: ReadonlyArray<TeamSummaryView>,
): ReadonlyArray<TeamSummaryView> {
  return [...teams].sort((left, right) => {
    const sport = sportDisplayName(left.team.sport).localeCompare(
      sportDisplayName(right.team.sport),
    );
    return sport === 0 ? left.team.name.localeCompare(right.team.name) : sport;
  });
}

export function allTeamsIdle(teams: ReadonlyArray<TeamSummaryView>): boolean {
  return (
    teams.length > 0 &&
    teams.every(
      (summary) =>
        summary.connectionStatus === "ready" && teamAutomation(summary).status === "disabled",
    )
  );
}

export type LastCheckStatus = {
  readonly value: string;
  readonly note?: string | undefined;
};

export function lastCheckStatus(
  run: LineupRunView | undefined,
  now?: Date,
): LastCheckStatus | undefined {
  if (run === undefined) {
    return undefined;
  }
  if (run.outcome === undefined) {
    if (run.status === "queued") {
      return { value: "Not started", note: formatReaderTime(run.createdAt, now) };
    }
    return {
      value: `Started ${formatReaderTime(run.createdAt, now)}`,
      note: runStatusLabel(run.status),
    };
  }
  return {
    value: formatReaderTime(run.updatedAt, now),
    note: lastCheckNote(run.outcome),
  };
}

function lastCheckNote(outcome: NonNullable<LineupRunView["outcome"]>): string {
  switch (outcome.kind) {
    case "changed":
      return `Changed ${outcome.changes.length === 1 ? "1 player" : `${String(outcome.changes.length)} players`}`;
    case "no_op":
      return "Changed nothing";
    case "blocked":
      return "Was blocked";
    case "failed":
      return "Failed";
    case "uncertain":
      return "Not confirmed";
    case "skipped":
      return "Had nothing to do";
    case "superseded":
      return "Replaced later";
  }
}

export type CheckStatus = {
  readonly value: string;
  readonly note?: string | undefined;
};

export function nextCheckStatus(team: TeamSummaryView, now: Date): CheckStatus {
  const lastRun = teamLastRun(team);
  if (lastRun?.status === "queued") {
    return { value: "Waiting to start", note: "Queued for the next check." };
  }
  if (lastRun !== undefined && runIsCheckingNow(lastRun.status)) {
    return { value: "Checking now", note: "Usually under a minute." };
  }
  const automation = teamAutomation(team);
  switch (automation.status) {
    case "paused-until-fantasy-day-end":
      return {
        value: "Paused today",
        note:
          automation.resumesAt === undefined
            ? "Resumes after the fantasy day."
            : `Resumes at ${formatClockTime(automation.resumesAt)}`,
      };
    case "disabled":
      return { value: "Checks are off", note: "Turn them on to check hourly." };
    case "enabled": {
      const next = new Date(now.getTime());
      next.setUTCMinutes(55, 0, 0);
      if (next.getTime() <= now.getTime()) {
        next.setUTCHours(next.getUTCHours() + 1);
      }
      return { value: formatClockTime(next), note: "Scheduled hourly." };
    }
  }
}

export function pauseResumeLabel(automation: TeamAutomationView): string | undefined {
  if (automation.status !== "paused-until-fantasy-day-end") {
    return undefined;
  }
  if (automation.resumesAt === undefined) {
    return "Paused for the rest of the fantasy day.";
  }
  return `Paused for the rest of the fantasy day. Resumes after ${formatDateTime(automation.resumesAt)}.`;
}

export function runStatusLabel(status: LineupRunView["status"]): string {
  switch (status) {
    case "queued":
      return "Waiting to start";
    case "reading":
      return "Reading lineup";
    case "planning":
      return "Choosing players";
    case "validating":
      return "Checking the lineup";
    case "applying":
      return "Setting the lineup";
    case "verifying":
      return "Confirming the result";
    case "completed":
      return "Completed";
    case "skipped":
      return "No action needed";
    case "blocked":
      return "Blocked";
    case "retry-wait":
      return "Waiting to retry";
    case "failed":
      return "Failed";
    case "uncertain":
      return "Not confirmed";
    case "superseded":
      return "Replaced by a later run";
  }
}

export function runIsCheckingNow(status: LineupRunView["status"]): boolean {
  return (
    status === "reading" ||
    status === "planning" ||
    status === "validating" ||
    status === "applying" ||
    status === "verifying"
  );
}

export function runIsInProgress(status: LineupRunView["status"]): boolean {
  return status === "queued" || status === "retry-wait" || runIsCheckingNow(status);
}

export function provenanceExplanation(
  provenance: NonNullable<NonNullable<LineupRunView["outcome"]>["provenance"]>,
): string {
  switch (provenance.kind) {
    case "planned":
      return `Scored from ${provenance.label}.`;
    case "refused":
      return `Not scored by the custom policy (${provenance.label}).`;
  }
}

export function runExplanation(run: LineupRunView): string {
  if (run.outcome !== undefined) {
    if (run.outcome.kind === "skipped" && run.outcome.nextTickAt !== undefined) {
      const sentenceClock = (value: string): string =>
        `${formatClockTime(value).replace(/\.$/u, "")}.`;
      if (run.outcome.nextGameAt === undefined) {
        return `Nothing to check; the next check is at ${sentenceClock(run.outcome.nextTickAt)}`;
      }
      return `Nothing to check; the next game is ${formatWeekday(run.outcome.nextGameAt)} at ${sentenceClock(run.outcome.nextGameAt)}`;
    }
    return run.outcome.summary;
  }
  if (run.pending !== undefined) {
    return run.pending.detail;
  }
  switch (run.status) {
    case "queued":
      return "This run is waiting to start; the lineup has not been checked yet.";
    case "reading":
    case "planning":
    case "validating":
    case "applying":
    case "verifying":
      return "The run is in progress; its result is not confirmed yet.";
    case "uncertain":
      return "Lineupgrade could not confirm the result; a later run will check again.";
    case "superseded":
      return "A later run replaced this one.";
    case "completed":
    case "skipped":
    case "blocked":
    case "failed":
      return "No outcome was recorded.";
    case "retry-wait":
      return "Waiting to try again.";
  }
}

export function targetLabel(target: LineupRunView["target"]): string {
  switch (target.coverage) {
    case "current":
      return "Current scoring period";
    case "week":
      return `Week ${String(target.week)}`;
    case "date":
      return target.date;
  }
}

export function triggerLabel(run: LineupRunView): string {
  return run.trigger === "scheduled" ? "Scheduled check" : "Manual run";
}

export type RunActivityEntry =
  | { readonly type: "run"; readonly run: LineupRunView }
  | { readonly type: "quiet"; readonly runs: ReadonlyArray<LineupRunView> };

export function groupRuns(runs: ReadonlyArray<LineupRunView>): ReadonlyArray<RunActivityEntry> {
  const entries: Array<RunActivityEntry> = [];
  let quiet: Array<LineupRunView> = [];

  const flushQuiet = (): void => {
    if (quiet.length > 0) {
      entries.push({ type: "quiet", runs: quiet });
    }
    quiet = [];
  };

  for (const run of runs) {
    const madeNoChange =
      run.outcome !== undefined &&
      run.outcome.changes.length === 0 &&
      (run.outcome.kind === "no_op" || run.outcome.kind === "skipped");
    if (madeNoChange) {
      quiet.push(run);
      continue;
    }
    flushQuiet();
    entries.push({ type: "run", run });
  }
  flushQuiet();
  return entries;
}

export function cardFormatLabel(format: string | undefined): string | undefined {
  switch (format) {
    case "head_to_head_categories":
      return "H2H Categories";
    case "head_to_head_points":
      return "H2H Points";
    case "points":
      return "Points";
    case "rotisserie":
      return "Rotisserie";
    case undefined:
    default:
      return undefined;
  }
}

export function ordinal(value: number): string {
  const mod100 = value % 100;
  if (mod100 >= 11 && mod100 <= 13) {
    return `${String(value)}th`;
  }
  switch (value % 10) {
    case 1:
      return `${String(value)}st`;
    case 2:
      return `${String(value)}nd`;
    case 3:
      return `${String(value)}rd`;
    default:
      return `${String(value)}th`;
  }
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

const THREE_DECIMAL_CATEGORY = /\b(save\s*percentage|sv%|batting\s*avg|avg|obp|slg)\b/i;
const TWO_DECIMAL_CATEGORY = /\b(goals\s*against\s*average|gaa|era|whip)\b/i;

export function categoryStat(value: number, name?: string): string {
  if (name !== undefined && THREE_DECIMAL_CATEGORY.test(name)) {
    return new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(value);
  }
  if (name !== undefined && TWO_DECIMAL_CATEGORY.test(name)) {
    return new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  }
  if (Number.isInteger(value)) {
    return formatNumber(value);
  }
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  }).format(value);
}

export function totalCategoryPoints(
  rows: ReadonlyArray<{
    readonly value: number | null;
    readonly scoring: "informational" | undefined;
  }>,
): number | undefined {
  let total = 0;
  let seen = false;
  for (const row of rows) {
    if (row.scoring === "informational" || row.value === null) {
      continue;
    }
    total += row.value;
    seen = true;
  }
  return seen ? total : undefined;
}

export function expectedAutomationStatus(
  action: TeamControlData["action"],
): TeamAutomationView["status"] {
  switch (action) {
    case "enable":
    case "resume":
      return "enabled";
    case "disable":
      return "disabled";
    case "pause-today":
      return "paused-until-fantasy-day-end";
  }
}

export function optimisticAutomation(
  current: TeamAutomationView,
  action: TeamControlData["action"] | undefined,
): TeamAutomationView {
  if (action === undefined) {
    return current;
  }
  switch (action) {
    case "enable":
    case "resume":
      return { status: "enabled", changedAt: current.changedAt };
    case "disable":
      return { status: "disabled", changedAt: current.changedAt };
    case "pause-today":
      return {
        status: "paused-until-fantasy-day-end",
        changedAt: current.changedAt,
        ...(current.status === "paused-until-fantasy-day-end" && current.resumesAt !== undefined
          ? { resumesAt: current.resumesAt }
          : {}),
      };
  }
}

export function toTeamOverviewFromCard(
  card: TeamCardView,
  overview?: Pick<TeamOverviewView, "categoryPoints" | "gamesUsage" | "matchupPlayers">,
): TeamOverviewView {
  const season = card.season;
  if (season === undefined) {
    return { reason: card.reason ?? "Season facts were not published." };
  }
  const standing = season.standing;
  const league =
    season.teamCount === undefined
      ? undefined
      : {
          teamCount: season.teamCount,
          scoringType: season.scoringType,
          ...(season.scoringLabel === undefined ? {} : { scoringLabel: season.scoringLabel }),
          ...(season.weeklyDeadline === undefined ? {} : { weeklyDeadline: season.weeklyDeadline }),
          ...(season.startDate === undefined ? {} : { startDate: season.startDate }),
          ...(season.endDate === undefined ? {} : { endDate: season.endDate }),
          gamesCaps: {
            ...(season.maxGamesPlayed === undefined ? {} : { gamesPlayed: season.maxGamesPlayed }),
            ...(season.maxInningsPitched === undefined
              ? {}
              : { inningsPitched: season.maxInningsPitched }),
          },
        };
  return {
    ...(card.reason === undefined ? {} : { reason: card.reason }),
    ...(season.seasonOver === undefined ? {} : { seasonOver: season.seasonOver }),
    format: season.format,
    ...(league === undefined
      ? { leagueReason: "League settings were not published." }
      : { league }),
    ...(season.currentWeek === undefined &&
    season.endWeek === undefined &&
    season.endDate === undefined &&
    season.usesPlayoffs === undefined &&
    season.playoffStartWeek === undefined
      ? {}
      : {
          seasonProgress: {
            ...(season.currentWeek === undefined ? {} : { currentPeriod: season.currentWeek }),
            ...(season.endWeek === undefined ? {} : { lastPeriod: season.endWeek }),
            ...(season.usesPlayoffs === undefined ? {} : { usesPlayoffs: season.usesPlayoffs }),
            ...(season.playoffStartWeek === undefined
              ? {}
              : { playoffStartWeek: season.playoffStartWeek }),
            ...(season.endDate === undefined ? {} : { endDate: season.endDate }),
          },
        }),
    ...(standing === undefined
      ? { standingReason: "Standings were not published." }
      : {
          standing: {
            rank: standing.rank,
            points: standing.points,
            pointsFor: standing.pointsFor,
            pointsAgainst: standing.pointsAgainst,
            pointsBack: standing.pointsBack,
          },
        }),
    ...(standing?.record === undefined
      ? { recordReason: "Record not published." }
      : { record: standing.record }),
    ...(season.matchup === undefined
      ? { matchupReason: "Matchup was not published." }
      : { matchup: season.matchup }),
    ...(overview?.categoryPoints !== undefined && overview.categoryPoints.length > 0
      ? { categoryPoints: overview.categoryPoints }
      : season.categoryPoints === undefined
        ? { categoryReason: "Season category points were not published." }
        : { categoryPoints: season.categoryPoints }),
    ...(overview?.matchupPlayers === undefined ? {} : { matchupPlayers: overview.matchupPlayers }),
    ...(overview?.gamesUsage === undefined ? {} : { gamesUsage: overview.gamesUsage }),
  };
}

export function scoreText(value: number | null): string {
  return value === null
    ? "–"
    : new Intl.NumberFormat("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value);
}

export type PeriodParts = {
  readonly headline: string;
  readonly details: ReadonlyArray<string>;
};

export type SeasonFactsData = {
  readonly format?: TeamScoringFormat | undefined;
  readonly teamCount?: number | undefined;
  readonly seasonOver?: boolean | undefined;
  readonly currentPeriod?: number | undefined;
  readonly lastPeriod?: number | undefined;
  readonly usesPlayoffs?: boolean | undefined;
  readonly playoffStartWeek?: number | undefined;
  readonly standing?:
    | {
        readonly rank: number | null;
        readonly points: number | null;
        readonly pointsFor: number | null;
        readonly pointsAgainst: number | null;
        readonly pointsBack: number | null;
      }
    | undefined;
  readonly record?:
    | {
        readonly wins: number;
        readonly losses: number;
        readonly ties: number;
        readonly percentage: number | null;
      }
    | undefined;
  readonly matchup?: TeamOverviewView["matchup"] | undefined;
};

export type SeasonFactsView = {
  readonly place: string | undefined;
  readonly record: string | undefined;
  readonly period: PeriodParts | undefined;
  readonly pointsLine: string | undefined;
};

export type ScoreView = {
  readonly points: number | null;
  readonly opponentPoints: number | null;
};

export type MatchupLead =
  | { readonly kind: "categories"; readonly record: string }
  | { readonly kind: "points"; readonly score: ScoreView };

export type MatchupFactsView = {
  readonly lead: MatchupLead | undefined;
  readonly projected: ScoreView | undefined;
  readonly winChance: string | undefined;
  readonly opponent: string;
  readonly remaining: string | undefined;
};

export function seasonFacts(data: SeasonFactsData): SeasonFactsView {
  const rank = data.standing?.rank;
  const place =
    rank === null || rank === undefined || data.teamCount === undefined
      ? undefined
      : `${ordinal(rank)} of ${String(data.teamCount)}`;
  const record =
    data.record === undefined
      ? undefined
      : (() => {
          const totals = `${String(data.record.wins)}-${String(data.record.losses)}-${String(data.record.ties)}`;
          return data.record.percentage === null
            ? totals
            : `${totals} (${data.record.percentage.toFixed(3).replace(/^0/u, "")})`;
        })();

  const period = ((): PeriodParts | undefined => {
    if (data.currentPeriod === undefined || data.seasonOver === true) {
      return undefined;
    }
    if (data.lastPeriod === undefined) {
      return { headline: `Week ${String(data.currentPeriod)}`, details: [] };
    }
    if (data.currentPeriod > data.lastPeriod) {
      return undefined;
    }
    if (
      data.usesPlayoffs !== true ||
      data.playoffStartWeek === undefined ||
      data.playoffStartWeek <= 1 ||
      data.playoffStartWeek > data.lastPeriod
    ) {
      return {
        headline: `Week ${String(data.currentPeriod)} of ${String(data.lastPeriod)}`,
        details: [],
      };
    }
    const regularLastPeriod = data.playoffStartWeek - 1;
    const playoffWeeks = data.lastPeriod - regularLastPeriod;
    if (data.currentPeriod > regularLastPeriod) {
      return {
        headline: `Playoffs · Week ${String(data.currentPeriod - regularLastPeriod)} of ${String(playoffWeeks)}`,
        details: [],
      };
    }
    const regularWeeksLeft = regularLastPeriod - data.currentPeriod;
    return {
      headline: `Week ${String(data.currentPeriod)} of ${String(regularLastPeriod)} regular`,
      details: [
        ...(regularWeeksLeft === 0
          ? []
          : [
              `${String(regularWeeksLeft)} regular ${regularWeeksLeft === 1 ? "week" : "weeks"} left`,
            ]),
        `${String(playoffWeeks)} ${playoffWeeks === 1 ? "playoff week" : "playoff weeks"}`,
      ],
    };
  })();

  const showsPoints = data.format !== "head_to_head_categories";
  const showsAgainst = data.format === "head_to_head_points" || data.format === "points";
  const pointsLine = (() => {
    const standing = data.standing;
    if (!showsPoints || standing === undefined) {
      return undefined;
    }
    const rotisserie = data.format === "rotisserie";
    const total = rotisserie ? (standing.points ?? undefined) : (standing.pointsFor ?? undefined);
    const parts = [
      ...(total === undefined
        ? []
        : [`${formatNumber(total)} ${rotisserie ? "points" : "points for"}`]),
      ...(showsAgainst && standing.pointsAgainst !== null
        ? [`${formatNumber(standing.pointsAgainst)} against`]
        : []),
      ...(showsAgainst && standing.pointsBack !== null
        ? [`${formatNumber(standing.pointsBack)} behind`]
        : []),
    ];
    return parts.length === 0 ? undefined : parts.join(" · ");
  })();

  return { place, record, period, pointsLine };
}

function formatSideGames(
  completed: number | undefined,
  live: number | undefined,
  remaining: number | undefined,
): string | undefined {
  if (completed !== undefined && remaining !== undefined) {
    const total = completed + (live ?? 0) + remaining;
    const base = `${formatNumber(completed)}/${formatNumber(total)}`;
    return live !== undefined && live > 0 ? `${base} (${formatNumber(live)} live)` : base;
  }
  const parts: Array<string> = [];
  if (completed !== undefined) {
    parts.push(`${formatNumber(completed)} played`);
  }
  if (live !== undefined && live > 0) {
    parts.push(`${formatNumber(live)} live`);
  }
  if (remaining !== undefined) {
    parts.push(`${formatNumber(remaining)} left`);
  }
  return parts.length === 0 ? undefined : parts.join(", ");
}

function matchupGamesSummary(matchup: NonNullable<SeasonFactsData["matchup"]>): string | undefined {
  if (matchup.completedGames !== undefined || matchup.opponentCompletedGames !== undefined) {
    const own = formatSideGames(matchup.completedGames, matchup.liveGames, matchup.remainingGames);
    const opp = formatSideGames(
      matchup.opponentCompletedGames,
      matchup.opponentLiveGames,
      matchup.opponentRemainingGames,
    );
    if (own !== undefined && opp !== undefined) {
      return `Games ${own} vs ${opp}`;
    }
    if (own !== undefined) {
      return `Games ${own}`;
    }
    if (opp !== undefined) {
      return `Them ${opp}`;
    }
    return undefined;
  }
  return matchup.remainingGames === undefined
    ? undefined
    : `${formatNumber(matchup.remainingGames)} games left${
        matchup.opponentRemainingGames === undefined
          ? ""
          : ` · ${formatNumber(matchup.opponentRemainingGames)} for them`
      }`;
}

function formatWinChance(probability: number | null | undefined): string | undefined {
  if (probability === null || probability === undefined || !Number.isFinite(probability)) {
    return undefined;
  }
  const percent = probability <= 1 && probability >= 0 ? probability * 100 : probability;
  if (percent < 0 || percent > 100) {
    return undefined;
  }
  return `${String(Math.round(percent))}% win`;
}

export function matchupFacts(data: SeasonFactsData): MatchupFactsView | undefined {
  const matchup = data.matchup;
  if (matchup === undefined) {
    return undefined;
  }
  const showsPoints = data.format !== "head_to_head_categories";
  const lead: MatchupLead | undefined =
    data.format === "head_to_head_categories"
      ? {
          kind: "categories",
          record: `${String(matchup.categories.filter((c) => c.result === "win").length)}-${String(matchup.categories.filter((c) => c.result === "loss").length)}-${String(matchup.categories.filter((c) => c.result === "tie").length)}`,
        }
      : matchup.points === null && matchup.opponentPoints === null
        ? undefined
        : {
            kind: "points",
            score: { points: matchup.points, opponentPoints: matchup.opponentPoints },
          };

  return {
    lead,
    projected:
      !showsPoints || (matchup.projectedPoints === null && matchup.opponentProjectedPoints === null)
        ? undefined
        : { points: matchup.projectedPoints, opponentPoints: matchup.opponentProjectedPoints },
    winChance: formatWinChance(matchup.winProbability),
    opponent: `Week ${String(matchup.week)} vs ${matchup.opponent}`,
    remaining: matchupGamesSummary(matchup),
  };
}

export function describeTeamQueryError(
  error: AppQueryError,
  action: "refresh" | "control" | "note",
): { readonly kind: "authentication" | "rejected" | "unconfirmed"; readonly message: string } {
  if (error._tag === "AuthenticationRequired") {
    return {
      kind: "authentication",
      message: "Your session has ended. Sign in again to continue.",
    };
  }
  if (error._tag === "UseCaseRejected") {
    if (error.code === "team.not_found") {
      return {
        kind: "rejected",
        message: "This team is no longer available. Refresh the latest list before trying again.",
      };
    }
    if (error.code === "team.input_invalid" && action === "note") {
      return {
        kind: "rejected",
        message: "The note was not saved. Check its length and try again.",
      };
    }
    if (error.code === "connection.reconnect_required") {
      return {
        kind: "rejected",
        message: "Reconnect your account before refreshing or changing this team.",
      };
    }
  }
  if (action === "note") {
    return {
      kind: "unconfirmed",
      message:
        "We could not confirm the save. Refresh this page and check the note before trying again.",
    };
  }
  return {
    kind: "unconfirmed",
    message:
      action === "refresh"
        ? "We could not confirm the refresh. Check the latest list before trying again."
        : "We could not confirm the change. Refresh the latest status before trying again.",
  };
}
