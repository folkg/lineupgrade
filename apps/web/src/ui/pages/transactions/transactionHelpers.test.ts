import { describe, expect, it } from "vitest";

import type { TransactionMoveView } from "#contracts/connections/transactionContract.ts";

import {
  cardAttentionDetails,
  cardIsBlockedByValidation,
  cardNextActionLine,
  cardStatusLabel,
  cardSuggestedScheduleDate,
  compareTransactionDays,
  earlierEntries,
  earlierEntrySummaries,
  type GroupCard,
  openTransactionCount,
  transactionCount,
} from "./transactionHelpers.ts";

function makeMove(
  overrides: {
    readonly status?: TransactionMoveView["status"];
    readonly decision?: TransactionMoveView["decision"];
    readonly runDay?: string;
    readonly validation?: TransactionMoveView["validation"];
  } = {},
): TransactionMoveView {
  return {
    move: "move-1",
    team: { id: "team-1", name: "Sample Team", league: "nfl", sport: "football", season: 2026 },
    position: 0,
    kind: "drop",
    decision: overrides.decision ?? "undecided",
    status: overrides.status ?? "open_undecided",
    attempts: [],
    reason: "Stream defense",
    adds: [],
    fallbacks: [],
    drops: [{ name: "Chiefs" }],
    picks: [],
    validation: overrides.validation ?? { status: "current", reasons: [] },
    check: { status: "checked" },
    ...(overrides.runDay === undefined ? {} : { runDay: overrides.runDay }),
  };
}

function makeCard(move: TransactionMoveView): GroupCard {
  return {
    key: move.move,
    lead: move,
    moves: [move],
    fixes: [],
    group: undefined,
    today: true,
  };
}

describe("transactionHelpers stale validation state", () => {
  it("marks a stale undecided card as blocked, changes badge to Needs attention, and extracts the retry date", () => {
    const card = makeCard(
      makeMove({
        status: "open_undecided",
        validation: {
          status: "stale",
          reasons: [
            {
              code: "player_locked",
              detail:
                "Chiefs has already played or is locked this week, so this move cannot drop them. Try again on 2026-12-08, or choose another player.",
            },
          ],
        },
      }),
    );

    expect(cardIsBlockedByValidation(card)).toBe(true);
    expect(cardStatusLabel(card)).toEqual({ tone: "accent", label: "Needs attention" });
    expect(cardNextActionLine(card)).toBeUndefined();
    expect(cardSuggestedScheduleDate(card, "2026-12-06")).toBe("2026-12-08");
  });

  it("marks a stale scheduled card as Needs attention while preserving its schedule line", () => {
    const card = makeCard(
      makeMove({
        status: "open_confirmed",
        runDay: "2026-12-06",
        validation: {
          status: "stale",
          reasons: [
            {
              code: "player_locked",
              detail:
                "Locked Player has already played or is locked today, so this move cannot drop them. Try again on 2026-12-07, or choose another player.",
            },
          ],
        },
      }),
    );

    expect(cardIsBlockedByValidation(card)).toBe(true);
    expect(cardStatusLabel(card)).toEqual({ tone: "accent", label: "Needs attention" });
    expect(cardNextActionLine(card)).toContain("Scheduled for");
    expect(cardSuggestedScheduleDate(card, "2026-12-06")).toBe("2026-12-07");
  });

  it("distinguishes unconfirmed future proposals from confirmed scheduled moves", () => {
    const proposed = makeCard({
      ...makeMove({ status: "open_saved", runDay: "2026-12-09" }),
      sendsAt: "2026-12-09T12:18:00.000Z",
    });
    const confirmed = makeCard({
      ...makeMove({ status: "open_confirmed", runDay: "2026-12-09" }),
      sendsAt: "2026-12-09T12:18:00.000Z",
    });

    expect(cardStatusLabel(proposed)).toEqual({ tone: "accent", label: "Needs confirmation" });
    expect(cardNextActionLine(proposed)).toContain("Proposed for December 9");
    expect(cardNextActionLine(proposed)).toContain("confirm to run");

    expect(cardStatusLabel(confirmed)).toEqual({ tone: "neutral", label: "Scheduled" });
    expect(cardNextActionLine(confirmed)).toContain("Scheduled for December 9");
    expect(cardNextActionLine(confirmed)).toContain("runs ");
  });

  it("keeps a current undecided card runnable with fallback schedule date", () => {
    const card = makeCard(makeMove({ status: "open_undecided" }));

    expect(cardIsBlockedByValidation(card)).toBe(false);
    expect(cardStatusLabel(card)).toEqual({ tone: "accent", label: "Needs your decision" });
    expect(cardNextActionLine(card)).toBe("1 move needs your decision before it can run.");
    expect(cardSuggestedScheduleDate(card, "2026-12-07")).toBe("2026-12-07");
  });

  it("prefers live validation reasons over historical skipped resultDetail", () => {
    const move: TransactionMoveView = {
      ...makeMove({
        status: "open_undecided",
        validation: {
          status: "stale",
          reasons: [
            {
              code: "roster_full",
              detail:
                "This move needs an open roster spot. Attach a drop to this move, or group it with a move that frees a spot.",
            },
          ],
        },
      }),
      resultDetail: "Add Owen Power did not run because Drop Bowen Byram is not part of this run.",
    };
    const card = makeCard(move);

    expect(cardAttentionDetails(card)).toEqual([
      "This move needs an open roster spot. Attach a drop to this move, or group it with a move that frees a spot.",
    ]);
  });

  it("does not emit a double trailing period on scheduled next-action lines", () => {
    const move: TransactionMoveView = {
      ...makeMove({ status: "open_saved", runDay: "2026-12-07" }),
      sendsAt: "2026-12-07T08:55:00.000Z",
    };
    const line = cardNextActionLine(makeCard(move)) ?? "";

    expect(line).not.toContain("..");
    expect(line.endsWith(".")).toBe(true);
  });

  it("never displays an effective date earlier than runDay on weekly-lock scheduled cards", () => {
    const move: TransactionMoveView = {
      ...makeMove({ status: "open_saved", runDay: "2026-12-09" }),
      effectiveDate: "2026-12-08",
      sendsAt: "2026-12-09T08:55:00.000Z",
    };
    const line = cardNextActionLine(makeCard(move)) ?? "";

    expect(line).not.toContain("takes effect");
    expect(line).not.toContain("December 8");
  });

  it("displays takes effect when effectiveDate is after runDay", () => {
    const move: TransactionMoveView = {
      ...makeMove({ status: "open_saved", runDay: "2026-12-09" }),
      effectiveDate: "2026-12-10",
      sendsAt: "2026-12-09T08:55:00.000Z",
    };
    const line = cardNextActionLine(makeCard(move)) ?? "";

    expect(line).toContain("takes effect December 10");
  });

  it("extracts retry date from extra live feedback messages as well as validation reasons", () => {
    const card = makeCard(makeMove({ status: "open_saved", runDay: "2026-12-09" }));

    expect(
      cardSuggestedScheduleDate(card, "2026-12-09", [
        "Chiefs has already played or is locked this week, so this move cannot drop them. Try again on 2026-12-08, or choose another player.",
      ]),
    ).toBe("2026-12-08");
  });

  it("formats singular and plural transaction counts and keeps Today before future days", () => {
    expect(transactionCount(1)).toBe("1 transaction");
    expect(transactionCount(2)).toBe("2 transactions");
    expect(openTransactionCount(1)).toBe("1 open transaction");
    expect(openTransactionCount(0)).toBe("0 open transactions");

    const ordered = [
      { today: false, day: "2026-12-09" },
      { today: false, day: undefined },
      { today: true, day: "2026-12-07" },
      { today: false, day: "2026-12-08" },
    ].sort(compareTransactionDays);

    expect(ordered).toEqual([
      { today: true, day: "2026-12-07" },
      { today: false, day: "2026-12-08" },
      { today: false, day: "2026-12-09" },
      { today: false, day: undefined },
    ]);
  });

  it("groups Earlier moves that were submitted together and renders a drop+add pair as one swap", () => {
    const dropMove: TransactionMoveView = {
      ...makeMove({ status: "ran_immediately", decision: "now" }),
      move: "m-drop",
      group: "g-swap",
      position: 0,
      kind: "drop",
      adds: [],
      drops: [{ name: "Bowen Byram" }],
    };
    const addMove: TransactionMoveView = {
      ...makeMove({ status: "ran_immediately", decision: "now" }),
      move: "m-add",
      group: "g-swap",
      position: 1,
      kind: "free_agent_add",
      adds: [{ name: "Owen Power" }],
      drops: [],
    };
    const entries = earlierEntries([addMove, dropMove]);
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry).toBeDefined();
    if (entry !== undefined) {
      expect(earlierEntrySummaries(entry)).toEqual(["Add Owen Power and drop Bowen Byram"]);
    }
  });

  it("renders a stash+add pair as a single sentence", () => {
    const stashMove: TransactionMoveView = {
      ...makeMove({ status: "ran_immediately", decision: "now" }),
      move: "m-stash",
      group: "g-stash",
      position: 0,
      kind: "stash",
      adds: [],
      drops: [],
      placement: { playerName: "Puka Nacua", fromSlot: "BN", toSlot: "IR", detail: "Stash to IR" },
    };
    const addMove: TransactionMoveView = {
      ...makeMove({ status: "ran_immediately", decision: "now" }),
      move: "m-add",
      group: "g-stash",
      position: 1,
      kind: "free_agent_add",
      adds: [{ name: "Adonai Mitchell" }],
      drops: [],
    };
    const entries = earlierEntries([stashMove, addMove]);
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry).toBeDefined();
    if (entry !== undefined) {
      expect(earlierEntrySummaries(entry)).toEqual(["Add Adonai Mitchell and stash Puka Nacua"]);
    }
  });

  it("renders a drop+activate pair as a single sentence", () => {
    const dropMove: TransactionMoveView = {
      ...makeMove({ status: "ran_immediately", decision: "now" }),
      move: "m-drop",
      group: "g-activate",
      position: 0,
      kind: "drop",
      adds: [],
      drops: [{ name: "Travis Konecny" }],
    };
    const activateMove: TransactionMoveView = {
      ...makeMove({ status: "ran_immediately", decision: "now" }),
      move: "m-activate",
      group: "g-activate",
      position: 1,
      kind: "activate",
      adds: [],
      drops: [],
      placement: {
        playerName: "Elias Pettersson",
        fromSlot: "IR",
        toSlot: "BN",
        detail: "Activate from IR",
      },
    };
    const entries = earlierEntries([dropMove, activateMove]);
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry).toBeDefined();
    if (entry !== undefined) {
      expect(earlierEntrySummaries(entry)).toEqual([
        "Activate Elias Pettersson and drop Travis Konecny",
      ]);
    }
  });
});
