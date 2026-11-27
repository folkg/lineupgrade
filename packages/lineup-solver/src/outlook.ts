import { solveLineup } from "./solve.ts";
import {
  knownSelection,
  makeAvailabilityTier,
  makePlayerId,
  makeSelectionBasis,
  makeSlotId,
  unusableSelection,
} from "./types.ts";
import type { RosterSlot } from "./types.ts";

export function projectLineupOutlook(input: OutlookInput): OutlookResult {
  const moves = [...input.moves].sort(
    (left, right) =>
      (left.effectiveDate ?? "").localeCompare(right.effectiveDate ?? "") ||
      (left.runDay ?? "").localeCompare(right.runDay ?? "") ||
      left.order - right.order,
  );
  const byMove = new Map(moves.map((move) => [move.id, move] as const));
  const unapplied: Array<{ move: string; reason: string }> = [];
  const events: Array<OutlookMove> = [];
  for (const move of moves) {
    const dependency = move.dependsOn.find((id) => {
      const required = byMove.get(id);
      return (
        required === undefined ||
        required.effectiveDate === undefined ||
        move.effectiveDate === undefined ||
        required.effectiveDate > move.effectiveDate
      );
    });
    const reason = move.fallback
      ? "Fallback depends on the primary move failing."
      : move.validation === "illegal"
        ? "The move is illegal."
        : move.effectiveDate === undefined
          ? "The move has no effective date."
          : dependency !== undefined
            ? `Dependency ${dependency} does not take effect before this move.`
            : undefined;
    if (reason !== undefined) {
      unapplied.push({ move: move.id, reason });
    } else {
      events.push(move);
    }
  }

  const roster = new Map(input.players.map((player) => [player.key, player] as const));
  const applied: Array<string> = [];
  const periods: Array<OutlookPeriod> = [];
  let next = 0;
  for (const period of input.periods) {
    const shownMoves = events.filter((move) => move.effectiveDate === period.start);
    while (next < events.length && (events[next]?.effectiveDate ?? "") <= period.start) {
      const move = events[next];
      if (move !== undefined) {
        applyMove(roster, move);
        applied.push(move.id);
      }
      next += 1;
    }
    periods.push(fitPeriod(period, [...roster.values()], input.slots, shownMoves));
  }
  for (const move of events) {
    if (!applied.includes(move.id)) {
      unapplied.push({
        move: move.id,
        reason: "The move does not affect a period in this window.",
      });
    }
  }
  const players = [
    ...new Map(
      periods.flatMap((period) => period.players).map((player) => [player.key, player] as const),
    ).values(),
  ];
  return {
    periods,
    players: players.map((player) => {
      const appearances = periods.filter((period) =>
        period.players.some((entry) => entry.key === player.key),
      );
      const games = appearances.flatMap((period) => {
        const entry = period.players.find((row) => row.key === player.key);
        return entry?.game === undefined || entry.game === null
          ? []
          : entry.game.map((game) => ({
              ...game,
              fitsStartingSlot: entry.fitsStartingSlot,
              ...(period.date === undefined ? { week: period.week } : { date: period.date }),
            }));
      });
      return {
        key: player.key,
        name: player.name,
        ...(player.proTeam === undefined ? {} : { proTeam: player.proTeam }),
        gamesInWindow: games.length,
        gamesThatFit: games.filter((game) => game.fitsStartingSlot).length,
        unknownPeriods: appearances.filter(
          (period) =>
            period.players.find((entry) => entry.key === player.key)?.unknown !== undefined,
        ).length,
        games,
      };
    }),
    windowTotals: {
      openSlotPeriods: periods.reduce((total, period) => total + period.totals.open, 0),
      periodsWithOpenSlot: periods.filter((period) => period.totals.open > 0).length,
      rosterGames: periods.reduce((total, period) => total + period.games.rosterGames, 0),
      unknownPlayers: new Set(
        periods.flatMap((period) => period.unknownGameDays.map((player) => player.key)),
      ).size,
    },
    moves: { applied, unapplied },
  };
}

function applyMove(roster: Map<string, OutlookPlayer>, move: OutlookMove): void {
  for (const key of move.drops) {
    roster.delete(key);
  }
  for (const player of move.adds) {
    roster.set(player.key, player);
  }
  if (move.slotMove !== undefined) {
    const player = roster.get(move.slotMove.key);
    if (player !== undefined) {
      roster.set(player.key, { ...player, slot: move.slotMove.to });
    }
  }
}

function fitPeriod(
  period: OutlookWindowPeriod,
  roster: ReadonlyArray<OutlookPlayer>,
  slots: ReadonlyArray<OutlookSlot>,
  moves: ReadonlyArray<OutlookMove>,
): OutlookPeriod {
  const starting = slots.filter((slot) => slot.kind === "starting");
  const games = roster.map((player) => ({
    ...player,
    game: player.games.get(period.date ?? `week:${String(period.week)}`),
    unknown: !player.games.has(period.date ?? `week:${String(period.week)}`)
      ? player.proTeam === undefined
        ? "The player's professional team is unknown."
        : "No schedule covers this period for this player."
      : undefined,
  }));
  const available = games.filter(
    (player) => !slots.some((slot) => slot.kind === "reserve" && slot.position === player.slot),
  );
  const selectionBasis = makeSelectionBasis("outlook-games");
  const tier = makeAvailabilityTier("available");
  const solved = solveLineup({
    selectionBasis,
    availabilityTiers: [tier],
    slots: slots.map((slot): RosterSlot => {
      const base = {
        id: makeSlotId(slot.position),
        capacity: slot.count,
        eligibility:
          slot.eligibility.length === 0
            ? { kind: "any" as const }
            : { kind: "positions" as const, positions: slot.eligibility },
      };
      return slot.kind === "starting"
        ? { ...base, kind: "starting", requirement: "optional" }
        : { ...base, kind: slot.kind };
    }),
    players: available.map((player) => ({
      id: makePlayerId(player.key),
      eligiblePositions: player.positions,
      availabilityTier: tier,
      selection:
        player.unknown !== undefined
          ? unusableSelection(selectionBasis, "missing")
          : knownSelection(
              selectionBasis,
              player.game?.length === 0 || player.game === null ? 0 : 1,
            ),
      reserveEligible: true,
      lockedSlotId: undefined,
      currentSlotId: slots.some((slot) => slot.position === player.slot)
        ? makeSlotId(player.slot)
        : undefined,
      mayBeLeftInPlace: true,
    })),
  });
  const assignments =
    solved.kind === "refusal"
      ? new Map(available.map((player) => [player.key, player.slot] as const))
      : new Map(
          solved.plan.assignments.map(
            (assignment) => [assignment.playerId, assignment.slotId] as const,
          ),
        );
  const slotRows = starting.map((slot) => {
    const assigned = available.filter((player) => assignments.get(player.key) === slot.position);
    const playing = assigned.filter(
      (player) => player.game !== undefined && player.game !== null && player.game.length > 0,
    ).length;
    return {
      position: slot.position,
      total: slot.count,
      assigned: assigned.length,
      playing,
      open: slot.count - playing,
      empty: slot.count - assigned.length,
    };
  });
  const totals = {
    startingSlots: slotRows.reduce((sum, slot) => sum + slot.total, 0),
    assigned: slotRows.reduce((sum, slot) => sum + slot.assigned, 0),
    playing: slotRows.reduce((sum, slot) => sum + slot.playing, 0),
    open: slotRows.reduce((sum, slot) => sum + slot.open, 0),
    empty: slotRows.reduce((sum, slot) => sum + slot.empty, 0),
  };
  return {
    ...(period.date === undefined ? { week: period.week } : { date: period.date }),
    start: period.start,
    end: period.end,
    totals,
    slots: slotRows,
    sittingWithGame: available
      .filter(
        (player) =>
          player.game !== undefined &&
          player.game !== null &&
          player.game.length > 0 &&
          !starting.some((slot) => slot.position === assignments.get(player.key)),
      )
      .map((player) => ({
        key: player.key,
        name: player.name,
        positions: player.positions,
        slot: assignments.get(player.key) ?? player.slot,
        reason: "No starting place was assigned for this game.",
      })),
    unknownGameDays: games
      .filter((player) => player.unknown !== undefined)
      .map((player) => ({
        key: player.key,
        name: player.name,
        ...(player.proTeam === undefined ? {} : { proTeam: player.proTeam }),
        reason: player.unknown ?? "No schedule covers this period.",
      })),
    games: {
      rosterGames: games.reduce((total, player) => total + (player.game?.length ?? 0), 0),
    },
    moves: moves.map((move) => ({
      id: move.id,
      kind: move.kind,
      effectiveDate: move.effectiveDate ?? period.start,
      adds: move.adds.map((player) => ({ key: player.key, name: player.name })),
      fallbacks: (move.fallbacks ?? []).map((player) => ({ key: player.key, name: player.name })),
      drops: move.drops.map((key) => ({
        key,
        name: move.dropNames?.get(key) ?? "Unknown player",
      })),
      validation: move.validation,
      certainty: move.certainty,
      conditional: move.validation !== "current",
    })),
    players: games.map((player) => ({
      ...player,
      fitsStartingSlot:
        player.game !== undefined &&
        player.game !== null &&
        player.game.length > 0 &&
        starting.some(
          (slot) =>
            (slot.position === assignments.get(player.key) ||
              slotRows.some((row) => row.position === slot.position && row.open > 0)) &&
            (slot.eligibility.length === 0 ||
              player.positions.some((position) => slot.eligibility.includes(position))) &&
            !slots.some((held) => held.kind === "reserve" && held.position === player.slot),
        ),
    })),
    ...(solved.kind === "refusal"
      ? {
          fitDetail: `Projection could not be assigned: ${solved.refusal.reason}. Recorded slots for this roster are shown instead.`,
        }
      : {}),
  };
}

type OutlookGame = { readonly opponent?: string; readonly home?: boolean };
export type OutlookPlayer = {
  readonly key: string;
  readonly name: string;
  readonly proTeam?: string;
  readonly positions: ReadonlyArray<string>;
  readonly slot: string;
  readonly games: ReadonlyMap<string, ReadonlyArray<OutlookGame> | null>;
};
export type OutlookSlot = {
  readonly position: string;
  readonly kind: "starting" | "bench" | "reserve";
  readonly count: number;
  readonly eligibility: ReadonlyArray<string>;
};
export type OutlookMove = {
  readonly id: string;
  readonly kind: string;
  readonly effectiveDate?: string;
  readonly runDay?: string;
  readonly order: number;
  readonly adds: ReadonlyArray<OutlookPlayer>;
  readonly fallbacks?: ReadonlyArray<{ readonly key: string; readonly name: string }>;
  readonly drops: ReadonlyArray<string>;
  readonly dropNames?: ReadonlyMap<string, string>;
  readonly slotMove?: { readonly key: string; readonly to: string };
  readonly validation: "current" | "stale" | "unchecked" | "illegal";
  readonly certainty: "saved" | "confirmed";
  readonly dependsOn: ReadonlyArray<string>;
  readonly fallback: boolean;
};
export type OutlookWindowPeriod = {
  readonly date?: string;
  readonly week?: number;
  readonly start: string;
  readonly end: string;
};
type OutlookPeriod = {
  readonly date?: string;
  readonly week?: number;
  readonly start: string;
  readonly end: string;
  readonly totals: {
    readonly startingSlots: number;
    readonly assigned: number;
    readonly playing: number;
    readonly open: number;
    readonly empty: number;
  };
  readonly slots: ReadonlyArray<{
    readonly position: string;
    readonly total: number;
    readonly assigned: number;
    readonly playing: number;
    readonly open: number;
    readonly empty: number;
  }>;
  readonly sittingWithGame: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly positions: ReadonlyArray<string>;
    readonly slot: string;
    readonly reason: string;
  }>;
  readonly unknownGameDays: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly proTeam?: string;
    readonly reason: string;
  }>;
  readonly games: { readonly rosterGames: number };
  readonly moves: ReadonlyArray<{
    readonly id: string;
    readonly kind: string;
    readonly effectiveDate: string;
    readonly adds: ReadonlyArray<{ readonly key: string; readonly name: string }>;
    readonly fallbacks: ReadonlyArray<{ readonly key: string; readonly name: string }>;
    readonly drops: ReadonlyArray<{ readonly key: string; readonly name: string }>;
    readonly validation: "current" | "stale" | "unchecked" | "illegal";
    readonly certainty: "saved" | "confirmed";
    readonly conditional: boolean;
  }>;
  readonly players: ReadonlyArray<
    OutlookPlayer & {
      readonly game?: ReadonlyArray<OutlookGame> | null;
      readonly unknown?: string;
      readonly fitsStartingSlot: boolean;
    }
  >;
  readonly fitDetail?: string;
};
export type OutlookInput = {
  readonly periods: ReadonlyArray<OutlookWindowPeriod>;
  readonly players: ReadonlyArray<OutlookPlayer>;
  readonly slots: ReadonlyArray<OutlookSlot>;
  readonly moves: ReadonlyArray<OutlookMove>;
};
export type OutlookResult = {
  readonly periods: ReadonlyArray<OutlookPeriod>;
  readonly players: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly proTeam?: string;
    readonly gamesInWindow: number;
    readonly gamesThatFit: number;
    readonly unknownPeriods: number;
    readonly games: ReadonlyArray<
      OutlookGame & {
        readonly date?: string;
        readonly week?: number;
        readonly fitsStartingSlot: boolean;
      }
    >;
  }>;
  readonly windowTotals: {
    readonly openSlotPeriods: number;
    readonly periodsWithOpenSlot: number;
    readonly rosterGames: number;
    readonly unknownPlayers: number;
  };
  readonly moves: {
    readonly applied: ReadonlyArray<string>;
    readonly unapplied: ReadonlyArray<{ readonly move: string; readonly reason: string }>;
  };
};
