import type { TeamSummaryResult } from "@lineupgrade/backend/connections/QueryResults";

import type {
  TeamMatchupPlayerView,
  TeamOverviewView,
} from "#contracts/connections/teamContract.ts";

const RESERVE_OR_BENCH_SLOTS = new Set(["BN", "IR", "IR+", "IL", "IL+", "NA"]);

function formatPlayerOpponent(
  week:
    | {
        readonly playsThisWeek: boolean;
        readonly opponent: string | null;
        readonly home: boolean | null;
      }
    | undefined,
): string | undefined {
  if (week === undefined) {
    return undefined;
  }
  if (!week.playsThisWeek) {
    return "Bye";
  }
  if (week.opponent === null) {
    return undefined;
  }
  return `${week.home === false ? "@" : "vs"} ${week.opponent}`;
}

function matchupPlayersOf(
  summary: Exclude<TeamSummaryResult, { readonly status: "narrowing_required" }>,
): ReadonlyArray<TeamMatchupPlayerView> | undefined {
  const roster = summary.roster;
  if (roster === undefined || roster.length === 0) {
    return undefined;
  }
  const scoresByPlayer = new Map(
    (summary.matchup?.status === "available" ? (summary.matchup.playerScores ?? []) : []).map(
      (entry) => [entry.providerPlayerId, entry] as const,
    ),
  );
  const starters: Array<TeamMatchupPlayerView> = [];
  const bench: Array<TeamMatchupPlayerView> = [];
  for (const player of roster) {
    const score = scoresByPlayer.get(player.providerPlayerId);
    const slot =
      player.slot.status === "verified"
        ? player.slot.slot
        : (score?.rosterPosition ?? player.primaryPosition);
    const isBench = RESERVE_OR_BENCH_SLOTS.has(slot);
    const opponent = formatPlayerOpponent(player.week);
    const view: TeamMatchupPlayerView = {
      slot,
      isBench,
      name: player.name,
      ...(player.proTeam === null ? {} : { proTeam: player.proTeam }),
      ...(player.injury.reported && player.injury.code !== undefined
        ? { injuryCode: player.injury.code }
        : {}),
      ...(opponent === undefined ? {} : { opponent }),
      points: score?.points ?? null,
      projectedPoints: score?.projectedPoints ?? null,
      ...(score?.minutesRemaining === undefined
        ? {}
        : { minutesRemaining: score.minutesRemaining }),
    };
    if (isBench) {
      bench.push(view);
    } else {
      starters.push(view);
    }
  }
  return [...starters, ...bench];
}

export function seasonFactsUnavailableReason(
  status: "linking" | "ready" | "reconnect-required" | "disconnected" | "missing",
): string {
  switch (status) {
    case "reconnect-required":
      return "Reconnect this league to load season facts.";
    case "linking":
      return "Season facts appear after the connection finishes setting up.";
    case "disconnected":
      return "Connect this league again to load season facts.";
    case "missing":
      return "Season facts are unavailable because the connection is missing.";
    case "ready":
      return "Season facts could not be loaded.";
  }
}

export function toTeamOverviewView(summary: TeamSummaryResult): TeamOverviewView {
  if (summary.status === "narrowing_required") {
    return { reason: "The season overview is too large to display." };
  }
  const league = summary.league;
  const standing = summary.standing;
  const record = summary.record;
  const matchup = summary.matchup;
  const categories = summary.categoryPoints;
  const totals = summary.categoryTotals;
  const usage = summary.acquisitionUsage;
  const matchupPlayers = matchupPlayersOf(summary);
  const totalsByStat = new Map(
    (totals?.status === "available" ? totals.values : []).map(
      (entry) => [entry.stat, entry.value] as const,
    ),
  );
  return {
    ...(summary.standings?.status === "available" ? { format: summary.standings.format } : {}),
    ...(league?.status === "available"
      ? {
          league: {
            teamCount: league.teamCount,
            scoringType: league.scoringType,
            ...(league.scoringLabel === undefined ? {} : { scoringLabel: league.scoringLabel }),
            ...(league.transactionTiming.weeklyDeadline === undefined
              ? {}
              : { weeklyDeadline: league.transactionTiming.weeklyDeadline }),
            ...(league.startDate === undefined ? {} : { startDate: league.startDate }),
            ...(league.endDate === undefined ? {} : { endDate: league.endDate }),
            gamesCaps: {
              ...(league.gamesCaps.gamesPlayed.status === "published" &&
              league.gamesCaps.gamesPlayed.value > 0
                ? { gamesPlayed: league.gamesCaps.gamesPlayed.value }
                : {}),
              ...(league.gamesCaps.inningsPitched.status === "published" &&
              league.gamesCaps.inningsPitched.value > 0
                ? { inningsPitched: league.gamesCaps.inningsPitched.value }
                : {}),
            },
          },
        }
      : { leagueReason: league?.detail ?? "League settings were not published." }),
    ...(summary.seasonProgress === undefined
      ? {}
      : {
          seasonProgress: {
            ...(summary.seasonProgress.currentPeriod === undefined
              ? {}
              : { currentPeriod: summary.seasonProgress.currentPeriod }),
            ...(summary.seasonProgress.lastPeriod === undefined
              ? {}
              : { lastPeriod: summary.seasonProgress.lastPeriod }),
            ...(summary.seasonProgress.endDate === undefined
              ? {}
              : { endDate: summary.seasonProgress.endDate }),
          },
        }),
    ...(standing?.status === "available"
      ? {
          standing: {
            rank: standing.rank,
            points: standing.points,
            pointsFor: standing.pointsFor,
            pointsAgainst: standing.pointsAgainst,
            pointsBack: standing.pointsBack,
          },
        }
      : { standingReason: standing?.detail ?? "Standings were not published." }),
    ...(record?.status === "available"
      ? {
          record: {
            wins: record.wins,
            losses: record.losses,
            ties: record.ties,
            percentage: record.percentage,
          },
        }
      : { recordReason: record?.detail ?? "Record not published." }),
    ...(matchup?.status === "available"
      ? {
          matchup: {
            week: matchup.period.week,
            opponent: matchup.opponent.name,
            points: matchup.points,
            opponentPoints: matchup.opponentPoints,
            projectedPoints: matchup.projectedPoints,
            opponentProjectedPoints: matchup.opponentProjectedPoints,
            ...(matchup.winProbability === undefined || matchup.winProbability === null
              ? {}
              : { winProbability: matchup.winProbability }),
            ...(matchup.remainingGames === undefined
              ? {}
              : {
                  completedGames: matchup.remainingGames.completed,
                  liveGames: matchup.remainingGames.live,
                  remainingGames: matchup.remainingGames.remaining,
                }),
            ...(matchup.opponentRemainingGames === undefined
              ? {}
              : {
                  opponentCompletedGames: matchup.opponentRemainingGames.completed,
                  opponentLiveGames: matchup.opponentRemainingGames.live,
                  opponentRemainingGames: matchup.opponentRemainingGames.remaining,
                }),
            ...(matchup.statusLabel === undefined ? {} : { statusLabel: matchup.statusLabel }),
            categories: (matchup.categories ?? []).map((row) => ({
              name: row.name,
              scoring: row.scoring,
              own: row.own,
              opponent: row.opponent,
            })),
          },
        }
      : { matchupReason: matchup?.detail ?? "No current matchup was published." }),
    ...(matchupPlayers === undefined ? {} : { matchupPlayers }),
    ...(categories?.status === "available"
      ? {
          categoryPoints: categories.values.map((row) => ({
            name: row.name,
            scoring: row.scoring,
            value: row.value,
            total: totalsByStat.get(row.stat) ?? null,
            place: row.place ?? null,
          })),
        }
      : { categoryReason: categories?.detail ?? "Season category points were not published." }),
    ...(usage?.status === "available"
      ? {
          gamesUsage:
            usage.gamesPlayedUsage.status === "available"
              ? {
                  status: "available" as const,
                  games: usage.gamesPlayedUsage.games.map((game) => ({
                    position: game.position,
                    played: game.played,
                    projected: game.projected,
                  })),
                  ...(usage.gamesPlayedUsage.innings === undefined
                    ? {}
                    : {
                        innings: {
                          pitched: usage.gamesPlayedUsage.innings.pitched,
                          projected: usage.gamesPlayedUsage.innings.projected,
                        },
                      }),
                }
              : usage.gamesPlayedUsage,
        }
      : {}),
  };
}
