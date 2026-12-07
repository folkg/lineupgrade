import { projectLineupOutlook } from "@lineupgrade/lineup-solver";
import type {
  OutlookMove,
  OutlookPlayer,
  OutlookResult,
  OutlookWindowPeriod,
} from "@lineupgrade/lineup-solver";
import { Array as EffectArray, DateTime, Effect, Option } from "effect";

import type { UserId } from "#contexts/auth/User.ts";
import type { TeamId } from "#contexts/connections/FantasyTeam.ts";
import type { ProfessionalGame } from "#contexts/connections/ProfessionalGame.ts";
import type {
  ProviderLeagueSettings,
  ProviderRoster,
  ProviderRosterSchedule,
} from "#contexts/connections/Provider.ts";
import type { LineupOutlookData } from "#contexts/connections/QueryResults.ts";
import type { PlayerRef } from "#contexts/connections/QueryValues.ts";
import { isOpenMove } from "#contexts/connections/TransactionPlans.ts";
import type { TransactionPlanPersistenceFailed } from "#contexts/connections/TransactionPlans.ts";

import { gameCanBePlayed } from "./LeagueSchedule.ts";
import type { TransactionMoveRecord } from "./TransactionPlanRecord.ts";
import type { TransactionPlanRepository } from "./TransactionPlanRepository.ts";

export function readOpenOutlookPlan(input: {
  readonly repository: TransactionPlanRepository["Service"];
  readonly userId: UserId;
  readonly team: TeamId;
}): Effect.Effect<ReadonlyArray<TransactionMoveRecord>, TransactionPlanPersistenceFailed> {
  return input.repository
    .readPlanMoves({ userId: input.userId, team: input.team })
    .pipe(Effect.map((moves) => EffectArray.filter(moves, isOpenMove)));
}

export type OutlookMoveSource = {
  readonly id: string;
  readonly kind: TransactionMoveRecord["kind"];
  readonly effectiveDate?: string | undefined;
  readonly runDay?: string | undefined;
  readonly adds: ReadonlyArray<{
    readonly key: string;
    readonly name?: string | undefined;
    readonly proTeam?: string | undefined;
    readonly position?: string | undefined;
    readonly positions?: ReadonlyArray<string> | undefined;
  }>;
  readonly fallbacks: ReadonlyArray<{
    readonly key: string;
    readonly name?: string | undefined;
  }>;
  readonly drops: ReadonlyArray<{
    readonly key: string;
    readonly name?: string | undefined;
  }>;
  readonly slotMove?: { readonly playerKey: string; readonly toSlot: string } | undefined;
  readonly placement?: { readonly playerKey: string; readonly toSlot: string } | undefined;
  readonly validation: { readonly status: "current" | "stale" | "illegal" | "unchecked" };
  readonly decision: TransactionMoveRecord["decision"];
};

export function buildOutlook(input: {
  readonly roster: ProviderRoster;
  readonly league: ProviderLeagueSettings;
  readonly periods: ReadonlyArray<OutlookWindowPeriod>;
  readonly moves: ReadonlyArray<OutlookMoveSource>;
  readonly professionalGames?: ReadonlyArray<ProfessionalGame>;
  readonly providerSchedule?: ProviderRosterSchedule;
  readonly teamKeysByAbbreviation: ReadonlyMap<string, string>;
}): OutlookResult {
  const gamesByTeam = new Map<
    string,
    Map<string, ReadonlyArray<{ opponent?: string; home?: boolean }> | null>
  >();
  if (input.professionalGames !== undefined) {
    const dates = EffectArray.map(
      input.periods,
      (period) => period.date ?? `week:${String(period.week)}`,
    );
    const knownTeamKeys = new Set([
      ...EffectArray.flatMap(input.roster.players, (player) =>
        player.proTeamKey === undefined ? [] : [player.proTeamKey],
      ),
      ...input.teamKeysByAbbreviation.values(),
    ]);
    for (const key of knownTeamKeys) {
      gamesByTeam.set(key, new Map(EffectArray.map(dates, (date) => [date, null] as const)));
    }
    for (const game of input.professionalGames) {
      if (!gameCanBePlayed(game)) {
        continue;
      }
      for (const [team, opponent, home] of [
        [game.home, game.away, true],
        [game.away, game.home, false],
      ] as const) {
        if (team.providerTeamKey !== null) {
          const byDate =
            gamesByTeam.get(team.providerTeamKey) ??
            new Map<string, ReadonlyArray<{ opponent?: string; home?: boolean }> | null>();
          byDate.set(game.date, [
            ...(byDate.get(game.date) ?? []),
            { opponent: opponent.sourceTeamAbbreviation, home },
          ]);
          gamesByTeam.set(team.providerTeamKey, byDate);
        }
      }
    }
  }
  const gamesByPlayer = new Map<
    string,
    Map<string, ReadonlyArray<{ opponent?: string; home?: boolean }> | null>
  >();
  if (input.providerSchedule !== undefined) {
    for (const player of input.providerSchedule.players) {
      const byDate = new Map<string, ReadonlyArray<{ opponent?: string; home?: boolean }> | null>();
      for (const date of input.providerSchedule.dates) {
        byDate.set(date, null);
      }
      for (const game of player.games) {
        if (game.date !== undefined) {
          byDate.set(game.date, [
            ...(byDate.get(game.date) ?? []),
            { opponent: game.opponent, home: game.home },
          ]);
        }
      }
      gamesByPlayer.set(player.providerPlayerKey, byDate);
    }
  }
  const players = EffectArray.map(input.roster.players, (player): OutlookPlayer => ({
    key: player.providerPlayerKey,
    name: player.name,
    ...(player.proTeamAbbreviation === undefined ? {} : { proTeam: player.proTeamAbbreviation }),
    positions: player.eligiblePositions,
    slot: player.slot.status === "verified" ? player.slot.slot : "unverified",
    games:
      gamesByTeam.get(
        player.proTeamKey ??
          input.teamKeysByAbbreviation.get(player.proTeamAbbreviation ?? "") ??
          "",
      ) ??
      gamesByPlayer.get(player.providerPlayerKey) ??
      (input.league.rosterCoverage === "week" &&
      input.roster.coverage.type === "week" &&
      input.periods[0]?.week === input.roster.coverage.week
        ? new Map([
            [
              `week:${String(input.roster.coverage.week)}`,
              player.scheduled ? [player.opponent ?? {}] : null,
            ],
          ])
        : new Map()),
  }));
  const moves = EffectArray.map(input.moves, (move, order): OutlookMove => ({
    id: move.id,
    kind: move.kind,
    ...(move.effectiveDate === undefined ? {} : { effectiveDate: move.effectiveDate }),
    ...(move.runDay === undefined ? {} : { runDay: move.runDay }),
    order,
    adds: EffectArray.map(move.adds, (player): OutlookPlayer => ({
      key: player.key,
      name: player.name ?? "Unknown player",
      ...(player.proTeam === undefined ? {} : { proTeam: player.proTeam }),
      positions:
        player.positions !== undefined && player.positions.length > 0
          ? [...player.positions]
          : player.position === undefined
            ? []
            : [player.position],
      slot: move.placement?.playerKey === player.key ? move.placement.toSlot : "BN",
      games:
        gamesByTeam.get(
          input.teamKeysByAbbreviation.get(player.proTeam ?? "") ?? player.proTeam ?? "",
        ) ??
        gamesByPlayer.get(player.key) ??
        new Map(),
    })),
    fallbacks: EffectArray.map(move.fallbacks, (player) => ({
      key: player.key,
      name: player.name ?? "Unknown player",
    })),
    drops: EffectArray.map(move.drops, (player) => player.key),
    dropNames: new Map(
      EffectArray.map(
        move.drops,
        (player) =>
          [
            player.key,
            player.name ??
              Option.getOrUndefined(
                EffectArray.findFirst(
                  input.roster.players,
                  (held) => held.providerPlayerKey === player.key,
                ),
              )?.name ??
              "Unknown player",
          ] as const,
      ),
    ),
    ...(move.slotMove !== undefined
      ? { slotMove: { key: move.slotMove.playerKey, to: move.slotMove.toSlot } }
      : move.placement !== undefined
        ? { slotMove: { key: move.placement.playerKey, to: move.placement.toSlot } }
        : {}),
    validation: move.validation.status,
    certainty: move.decision === "confirmed" ? "confirmed" : "saved",
    dependsOn: [],
    fallback: false,
  }));
  return projectLineupOutlook({
    periods: input.periods,
    players,
    slots: EffectArray.map(input.league.rosterPositions, (slot) => ({
      position: slot.position,
      kind: slot.kind,
      count: slot.count,
      eligibility: slot.eligibility,
    })),
    moves,
  });
}

export function outlookData(input: {
  readonly team: TeamId;
  readonly basis: "date" | "week";
  readonly window: LineupOutlookData["window"];
  readonly generatedAt: DateTime.Utc;
  readonly projected: OutlookResult;
  readonly moves: ReadonlyArray<TransactionMoveRecord>;
  readonly playerRefs: ReadonlyMap<string, PlayerRef>;
  readonly coverage: LineupOutlookData["coverage"];
  readonly failures: LineupOutlookData["failures"];
  readonly budget: LineupOutlookData["budget"];
}): LineupOutlookData {
  const moveById = new Map<string, TransactionMoveRecord>(
    EffectArray.map(input.moves, (move) => [move.id, move] as const),
  );
  const storedMoveOf = (id: string): TransactionMoveRecord => {
    const move = moveById.get(id);
    if (move === undefined) {
      throw new Error("An outlook move has no stored record.");
    }
    return move;
  };
  const refOf = (key: string): PlayerRef => {
    const ref = input.playerRefs.get(key);
    if (ref === undefined) {
      throw new Error("An outlook player has no owner-scoped reference.");
    }
    return ref;
  };

  return {
    status: "ok",
    team: input.team,
    basis: input.basis,
    window: input.window,
    generatedAt: input.generatedAt,
    periods: EffectArray.map(input.projected.periods, (period) => ({
      ...(period.date === undefined
        ? { period: { week: period.week ?? 0 } }
        : { date: period.date }),
      start: period.start,
      end: period.end,
      totals: period.totals,
      slots: [...period.slots],
      sittingWithGame: EffectArray.map(period.sittingWithGame, (player) => ({
        player: refOf(player.key),
        name: player.name,
        positions: [...player.positions],
        slot: player.slot,
        reason: player.reason,
      })),
      unknownGameDays: EffectArray.map(period.unknownGameDays, (player) => ({
        player: refOf(player.key),
        name: player.name,
        ...(player.proTeam === undefined ? {} : { proTeam: player.proTeam }),
        reason: player.reason,
      })),
      games: period.games,
      moves: EffectArray.map(period.moves, (move) => ({
        move: storedMoveOf(move.id).id,
        kind: storedMoveOf(move.id).kind,
        effectiveDate: move.effectiveDate,
        adds: EffectArray.map(move.adds, (player) => ({
          player: refOf(player.key),
          name: player.name,
        })),
        fallbacks: EffectArray.map(move.fallbacks, (player) => ({
          player: refOf(player.key),
          name: player.name,
        })),
        drops: EffectArray.map(move.drops, (player) => ({
          player: refOf(player.key),
          name: player.name,
        })),
        validation: move.validation === "illegal" ? ("unchecked" as const) : move.validation,
        certainty: move.certainty,
        conditional: move.conditional,
      })),
      ...(period.fitDetail === undefined ? {} : { fitDetail: period.fitDetail }),
    })),
    players: EffectArray.map(input.projected.players, (player) => ({
      player: refOf(player.key),
      name: player.name,
      ...(player.proTeam === undefined ? {} : { proTeam: player.proTeam }),
      gamesInWindow: player.gamesInWindow,
      gamesThatFit: player.gamesThatFit,
      unknownPeriods: player.unknownPeriods,
      games: [...player.games],
    })),
    windowTotals: input.projected.windowTotals,
    moves: {
      applied: EffectArray.map(input.projected.moves.applied, (id) => storedMoveOf(id).id),
      unapplied: EffectArray.map(input.projected.moves.unapplied, (move) => ({
        move: storedMoveOf(move.move).id,
        reason: move.reason,
      })),
    },
    coverage: input.coverage,
    failures: input.failures,
    budget: input.budget,
  };
}

export type GamesLedgerDay = {
  readonly date: string;
  readonly startingBefore: number;
  readonly startingAfter: number;
  readonly delta: number;
  readonly addedGames: ReadonlyArray<{ readonly name: string; readonly fits: boolean }>;
  readonly droppedGames: ReadonlyArray<{ readonly name: string; readonly wasStarting: boolean }>;
};

export type GamesLedgerTotals = {
  readonly games: number;
  readonly starting: number;
  readonly benched: number;
};

export function buildGamesLedger(input: {
  readonly window: { readonly start: string; readonly end: string };
  readonly before: OutlookResult;
  readonly after: OutlookResult;
  readonly addedKeys: ReadonlySet<string>;
  readonly droppedKeys: ReadonlySet<string>;
}): {
  readonly status: "ok";
  readonly window: { readonly start: string; readonly end: string };
  readonly totals: {
    readonly before: GamesLedgerTotals;
    readonly after: GamesLedgerTotals;
    readonly delta: GamesLedgerTotals;
  };
  readonly days: ReadonlyArray<GamesLedgerDay>;
} {
  let beforeGames = 0;
  let beforeStarting = 0;
  let afterGames = 0;
  let afterStarting = 0;
  const days: Array<GamesLedgerDay> = [];

  for (let index = 0; index < input.before.periods.length; index += 1) {
    const beforePeriod = input.before.periods[index];
    const afterPeriod = input.after.periods[index];
    if (beforePeriod === undefined || afterPeriod === undefined) {
      continue;
    }
    const beforePlaying = EffectArray.filter(
      beforePeriod.players,
      (player) => (player.game?.length ?? 0) > 0,
    );
    const afterPlaying = EffectArray.filter(
      afterPeriod.players,
      (player) => (player.game?.length ?? 0) > 0,
    );
    const startingBefore = EffectArray.filter(
      beforePlaying,
      (player) => player.fitsStartingSlot,
    ).length;
    const startingAfter = EffectArray.filter(
      afterPlaying,
      (player) => player.fitsStartingSlot,
    ).length;
    beforeGames += beforePlaying.length;
    beforeStarting += startingBefore;
    afterGames += afterPlaying.length;
    afterStarting += startingAfter;

    const afterKeys = new Set(EffectArray.map(afterPeriod.players, (player) => player.key));
    const addedGames = EffectArray.map(
      EffectArray.filter(afterPlaying, (player) => input.addedKeys.has(player.key)),
      (player) => ({ name: player.name, fits: player.fitsStartingSlot }),
    );
    const droppedGames = EffectArray.map(
      EffectArray.filter(
        beforePlaying,
        (player) => input.droppedKeys.has(player.key) && !afterKeys.has(player.key),
      ),
      (player) => ({ name: player.name, wasStarting: player.fitsStartingSlot }),
    );
    days.push({
      date: beforePeriod.date ?? beforePeriod.start,
      startingBefore,
      startingAfter,
      delta: startingAfter - startingBefore,
      addedGames,
      droppedGames,
    });
  }

  const beforeBenched = beforeGames - beforeStarting;
  const afterBenched = afterGames - afterStarting;
  return {
    status: "ok",
    window: input.window,
    totals: {
      before: { games: beforeGames, starting: beforeStarting, benched: beforeBenched },
      after: { games: afterGames, starting: afterStarting, benched: afterBenched },
      delta: {
        games: afterGames - beforeGames,
        starting: afterStarting - beforeStarting,
        benched: afterBenched - beforeBenched,
      },
    },
    days,
  };
}
