import { assert, it } from "@effect/vitest";
import {
  Effect,
  DateTime,
  Schema,
  Array as EffectArray,
  Option as EffectOption,
  Order as EffectOrder,
} from "effect";

import { rosterRuleOf } from "#contexts/connections/RosterSlots.ts";

import {
  claimTransactionPlanMoves,
  evaluateTransactionPlan,
  orderTransactionPlanMoves,
  projectedLegs,
} from "./TransactionPlanEvaluation.ts";
import type {
  TransactionPlanClaimInput,
  TransactionPlanClaimRefusal,
  TransactionPlanClaims,
  TransactionPlanConstraints,
  TransactionPlanEvaluation,
  TransactionPlanEvaluationInput,
  TransactionPlanGroupEvaluation,
  TransactionPlanMove,
  TransactionPlanMoveClaims,
  TransactionPlanMoveEvaluation,
  TransactionPlanOrder,
  TransactionPlanOrderBlockage,
  TransactionPlanOrderInput,
  TransactionPlanOrderMove,
  TransactionPlanOrderStep,
  TransactionPlanPoolPlayer,
  TransactionPlanRosterPlayer,
  TransactionPlanSlot,
  TransactionPlanSlotWrites,
  TransactionPlanTeamFacts,
  TransactionPlanTiming,
} from "./TransactionPlanEvaluation.ts";
import type {
  StoredMovePick,
  StoredMovePlayer,
  StoredMoveSlot,
  TransactionMoveId,
} from "./TransactionPlanRecord.ts";
import { TransactionMoveId as TransactionMoveIdSchema } from "./TransactionPlanRecord.ts";
function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(value: A, f: (value: A) => B): B;
function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(
  value: A | null | undefined,
  f: (value: A) => B,
): B | undefined;
function optionalArrayValue<A extends ReadonlyArray<unknown>, B>(
  value: A | null | undefined,
  f: (value: A) => B,
): B | undefined {
  return value === undefined || value === null ? undefined : f(value);
}

const checkedAt = DateTime.makeUnsafe("2026-11-10T18:00:00.000Z");
const idAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const idsByLabel = new Map<string, TransactionMoveId>();

it("refuses the second of two drops for one player", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("p1", "Roster One", "BN"), rostered("p2", "Roster Two", "BN")],
    }),
    moves: [
      move("drop-one", { kind: "drop", drops: [player("p1", "Roster One")] }),
      move("drop-two", { kind: "drop", drops: [player("p1", "Roster One")] }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(evaluation.moves[0]?.claims, [{ kind: "player", key: "p1" }]);
  assert.strictEqual(evaluation.moves[1]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [
      [
        "player_claimed",
        `Roster One is already claimed by another open move (${moveId("drop-one")}). Two open moves cannot claim the same player; discard or change one of them.`,
      ],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("drop-one")],
  );
});

it("refuses the second of two adds for one free agent", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("p1", "Roster One", "BN")],
      pool: [freeAgent("fa1", "Free Agent", ["WR"])],
    }),
    moves: [
      move("add-one", {
        kind: "free_agent_add",
        adds: [player("fa1", "Free Agent")],
        group: "pair",
      }),
      move("add-two", {
        kind: "free_agent_add",
        adds: [player("fa1", "Free Agent")],
        group: "pair",
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.strictEqual(evaluation.moves[0]?.placement?.toSlot, "BN");
  assert.strictEqual(evaluation.moves[1]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => reason.code),
    ),
    ["player_claimed"],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("add-one")],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.groups, (group) => [group.group, group.valid]),
    [["pair", false]],
  );
  assert.include(evaluation.groups[0]?.detail ?? "", "Add Free Agent cannot run:");
});

it("refuses a bid the team cannot cover", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [],
      pool: [waived("w1", "Waiver One", ["WR"]), waived("w2", "Waiver Two", ["WR"])],
      budget: 10,
    }),
    moves: [
      move("affordable", {
        kind: "waiver_claim",
        adds: [player("w1", "Waiver One")],
        bid: 10,
      }),
      move("over-budget", {
        kind: "waiver_claim",
        adds: [player("w2", "Waiver Two")],
        bid: 11,
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.strictEqual(evaluation.moves[1]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [["bid_exceeds_budget", "A bid of 11 is more than the 0 FAAB this team has left."]],
  );
});

it("refuses two moves for the same reserve place", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [starting("RB", ["RB"]), bench("BN", 1), reserve("IR", ["RB"])],
      constraints: constraints(2),
      roster: [
        rostered("p1", "Starting Runner", "RB", ["RB"]),
        rostered("p2", "Bench Runner", "BN", ["RB"]),
      ],
    }),
    moves: [
      move("move-one", {
        kind: "slot_move",
        slotMove: slotMove("p1", "Starting Runner", "IR"),
      }),
      move("move-two", {
        kind: "slot_move",
        slotMove: slotMove("p2", "Bench Runner", "IR"),
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(evaluation.moves[0]?.claims, [
    { kind: "place", key: "IR" },
    { kind: "place", key: "RB" },
    { kind: "player", key: "p1" },
  ]);
  assert.strictEqual(evaluation.moves[1]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => reason.code),
    ),
    ["place_claimed"],
  );
  assert.include(evaluation.moves[1]?.validation.reasons[0]?.detail ?? "", "IR place");
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("move-one")],
  );
});

it("refuses a slot move to a place that does not accept the player", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [starting("QB", ["QB"]), starting("RB", ["RB"]), bench("BN", 1)],
      constraints: constraints(3),
      roster: [
        rostered("p1", "Roster Quarterback", "QB", ["QB"]),
        rostered("p2", "Roster Runner", "RB", ["RB"]),
        rostered("p3", "Roster Bench", "BN", ["RB"]),
      ],
    }),
    moves: [
      move("move-runner", {
        kind: "slot_move",
        slotMove: slotMove("p2", "Roster Runner", "QB"),
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "illegal");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [["slot_illegal", "Roster Runner cannot move to QB: it does not accept their positions (RB)."]],
  );
  assert.deepStrictEqual(evaluation.order.steps, []);
});

it("marks a roster with a healthy player in an injury reserve place illegal", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [starting("RB", ["RB"]), bench("BN", 1), reserve("IR", ["RB"])],
      constraints: constraints(2, { reserveEligibility: { kind: "injury_status" } }),
      roster: [
        rostered("p1", "Roster Runner", "RB", ["RB"]),
        rostered("p2", "Bench Runner", "BN", ["RB"]),
        rostered("h1", "Healthy Reserve", "IR", ["RB"]),
      ],
    }),
    moves: [
      move("drop-runner", { kind: "drop", drops: [player("p1", "Roster Runner")] }),
      move("drop-healthy", { kind: "drop", drops: [player("h1", "Healthy Reserve")] }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "illegal");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.playerKey]),
    ),
    [["slot_illegal", "h1"]],
  );
  assert.include(
    evaluation.moves[0]?.validation.reasons[0]?.detail ?? "",
    "Healthy Reserve is no longer injured but sits in IR.",
  );
  assert.strictEqual(evaluation.moves[1]?.validation.status, "current");
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("drop-healthy")],
  );
});

it("refuses a healthy player in an injury-based reserve place", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [starting("RB", ["RB"]), bench("BN", 1), reserve("IR", ["RB"])],
      constraints: constraints(2, { reserveEligibility: { kind: "injury_status" } }),
      roster: [
        rostered("h1", "Healthy Runner", "RB", ["RB"]),
        rostered("b1", "Bench Runner", "BN", ["RB"]),
      ],
    }),
    moves: [
      move("stash-healthy", {
        kind: "stash",
        intent: { kind: "stash", player: player("h1", "Healthy Runner") },
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [
      [
        "reserve_unavailable",
        "Healthy Runner cannot sit on a reserve list: the league's reserve lists only accept an injured player, and Healthy Runner is not injured.",
      ],
    ],
  );
  assert.deepStrictEqual(evaluation.order.steps, []);
});

it("refuses a stash to a reserve list that does not accept the player's positions", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1), reserve("IR", ["RB"])],
      constraints: constraints(2),
      roster: [rostered("w1", "Receiver One", "BN", ["WR"])],
    }),
    moves: [
      move("stash-receiver", {
        kind: "stash",
        intent: { kind: "stash", player: player("w1", "Receiver One") },
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [
      [
        "reserve_unavailable",
        "Receiver One cannot sit on a reserve list: the league lists none they are eligible for.",
      ],
    ],
  );
  assert.deepStrictEqual(evaluation.order.steps, []);
});

it("rechecks a saved move whose day arrived without marking it due", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1)],
      constraints: constraints(1),
      roster: [rostered("p1", "Roster One", "BN")],
      today: "2026-11-10",
      timing: { rule: "same_day", currentDate: "2026-11-10", periodStart: undefined },
    }),
    moves: [
      move("saved-drop", {
        kind: "drop",
        drops: [player("gone", "Gone Player")],
        decision: "saved",
        runDay: "2026-11-09",
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.runDay, "2026-11-10");
  assert.strictEqual(evaluation.moves[0]?.effectiveDate, "2026-11-10");
  assert.strictEqual(evaluation.moves[0]?.dueToday, false);
  assert.strictEqual(evaluation.moves[0]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => reason.code),
    ),
    ["drop_not_rostered"],
  );
});

it("orders an add after the drop that funds it", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [starting("RB", ["RB"]), bench("BN", 2)],
      constraints: constraints(3),
      roster: [
        rostered("r1", "Starting Runner", "RB", ["RB"]),
        rostered("b1", "Bench One", "BN", ["WR"]),
        rostered("b2", "Bench Two", "BN", ["WR"]),
      ],
      pool: [freeAgent("fa1", "Free Agent", ["WR"])],
    }),
    moves: [
      move("add-free-agent", {
        kind: "free_agent_add",
        group: "g1",
        adds: [player("fa1", "Free Agent")],
      }),
      move("drop-bench-two", {
        kind: "drop",
        group: "g1",
        drops: [player("b2", "Bench Two")],
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.strictEqual(evaluation.moves[0]?.placement?.toSlot, "BN");
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => [
      step.move,
      step.position,
      step.fundedBy,
      step.dependsOn,
    ]),
    [
      [moveId("drop-bench-two"), 0, undefined, []],
      [moveId("add-free-agent"), 1, moveId("drop-bench-two"), [moveId("drop-bench-two")]],
    ],
  );
  assert.strictEqual(evaluation.moves[0]?.runPosition, 1);
});

it("marks an ungrouped add stale (roster_full) instead of pairing it with an unrelated ungrouped drop", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [starting("RB", ["RB"]), bench("BN", 2)],
      constraints: constraints(3),
      roster: [
        rostered("r1", "Starting Runner", "RB", ["RB"]),
        rostered("b1", "Bench One", "BN", ["WR"]),
        rostered("b2", "Bench Two", "BN", ["WR"]),
      ],
      pool: [freeAgent("fa1", "Sam Malinski", ["WR"])],
    }),
    moves: [
      move("add-sam", { kind: "free_agent_add", adds: [player("fa1", "Sam Malinski")] }),
      move("drop-unrelated", { kind: "drop", drops: [player("b2", "Bench Two")] }),
    ],
  });

  const addEntry = evaluation.moves[0];
  const dropEntry = evaluation.moves[1];
  assert.strictEqual(addEntry?.validation.status, "stale");
  assert.strictEqual(addEntry?.validation.reasons[0]?.code, "roster_full");
  assert.notInclude(addEntry?.validation.reasons[0]?.detail ?? "", "Bench Two");
  assert.strictEqual(addEntry?.runPosition, undefined);
  assert.deepStrictEqual(addEntry?.dependsOn, []);
  assert.strictEqual(dropEntry?.validation.status, "current");
  assert.strictEqual(dropEntry?.runPosition, 0);
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => [step.move, step.fundedBy]),
    [[moveId("drop-unrelated"), undefined]],
  );
});

it("does not flag a future-day free-agent add as stale when the target is temporarily on waivers today", () => {
  const scenario = facts({
    slots: [bench("BN", 2)],
    constraints: constraints(2),
    roster: [rostered("c1", "Chiefs", "BN", ["DEF"])],
    pool: [{ key: "l1", name: "Lions", positions: ["DEF"], availability: "waiver" }],
    today: "2026-12-06",
    timing: {
      rule: "weekly_lock",
      timeZone: "America/New_York",
      currentDate: "2026-12-06",
      periodStart: "2026-12-01",
    },
  });

  const future = evaluate({
    facts: scenario,
    moves: [
      move("add-lions-future", {
        kind: "free_agent_add",
        adds: [player("l1", "Lions")],
        drops: [player("c1", "Chiefs")],
        decision: "saved",
        runDay: "2026-12-09",
      }),
    ],
  });
  assert.strictEqual(future.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(future.moves[0]?.validation.reasons, []);

  const today = evaluate({
    facts: scenario,
    moves: [
      move("add-lions-today", {
        kind: "free_agent_add",
        adds: [player("l1", "Lions")],
        drops: [player("c1", "Chiefs")],
        decision: "now",
      }),
    ],
  });
  assert.strictEqual(today.moves[0]?.validation.status, "stale");
  assert.strictEqual(today.moves[0]?.validation.reasons[0]?.code, "player_unavailable");
});

it("does not hold player claims on a skipped move", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("a1", "Bench One", "BN", ["RB"])],
      pool: [freeAgent("fa1", "Owen Power", ["RB"])],
    }),
    moves: [
      move("skipped-add", {
        kind: "free_agent_add",
        adds: [player("fa1", "Owen Power")],
        result: "skipped",
      }),
      move("new-add", {
        kind: "free_agent_add",
        adds: [player("fa1", "Owen Power")],
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[1]?.validation.status, "current");
  assert.deepStrictEqual(evaluation.moves[1]?.validation.reasons, []);
});

it("reports scoringWeek on weekly-lock moves for current and future scoring weeks", () => {
  const weeklyFacts = facts({
    slots: [bench("BN", 1)],
    constraints: constraints(1),
    roster: [rostered("p1", "Chiefs", "BN")],
    timing: {
      rule: "weekly_lock",
      timeZone: "America/New_York",
      currentDate: "2026-12-05",
      periodStart: "2026-12-01",
      currentPeriod: 13,
    },
    today: "2026-12-05",
  });

  const thisWeek = evaluate({
    facts: weeklyFacts,
    moves: [move("drop-now", { kind: "drop", drops: [player("p1", "Chiefs")] })],
  });
  assert.strictEqual(thisWeek.moves[0]?.effectiveDate, "2026-12-01");
  assert.strictEqual(thisWeek.moves[0]?.scoringWeek, 13);

  const nextWeek = evaluate({
    facts: weeklyFacts,
    moves: [
      move("drop-next", {
        kind: "drop",
        drops: [player("p1", "Chiefs")],
        runDay: "2026-12-09",
        decision: "saved",
      }),
    ],
  });
  assert.strictEqual(nextWeek.moves[0]?.effectiveDate, "2026-12-08");
  assert.strictEqual(nextWeek.moves[0]?.scoringWeek, 14);
});

it("orders a reserve add after the activate that frees its place", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [starting("RB", ["RB"]), bench("BN", 1), reserve("IR", ["RB"])],
      constraints: constraints(2),
      roster: [
        rostered("r1", "Reserve Runner", "IR", ["RB"]),
        rostered("b1", "Bench One", "BN", ["RB"]),
      ],
      pool: [freeAgent("fa2", "Second Free Agent", ["RB"])],
    }),
    moves: [
      move("add-reserve", {
        kind: "free_agent_add",
        group: "g1",
        adds: [player("fa2", "Second Free Agent")],
        intent: { kind: "add", to: "reserve" },
      }),
      move("activate-runner", {
        kind: "activate",
        group: "g1",
        intent: { kind: "activate", player: player("r1", "Reserve Runner") },
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.strictEqual(evaluation.moves[0]?.placement?.toSlot, "IR");
  assert.strictEqual(evaluation.moves[1]?.validation.status, "current");
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => [step.move, step.fundedBy, step.dependsOn]),
    [
      [moveId("activate-runner"), undefined, []],
      [moveId("add-reserve"), moveId("activate-runner"), [moveId("activate-runner")]],
    ],
  );
});

it("orders a valid mixed plan", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [
        starting("QB", ["QB"]),
        starting("RB", ["RB"]),
        bench("BN", 3),
        reserve("IR", ["RB"]),
      ],
      constraints: constraints(5),
      roster: [
        rostered("qb1", "Roster Quarterback", "QB", ["QB"]),
        rostered("rb1", "Roster Runner", "RB", ["RB"]),
        rostered("b1", "Bench One", "BN", ["WR"]),
        rostered("b2", "Bench Two", "BN", ["WR"]),
        rostered("b3", "Bench Three", "BN", ["QB"]),
      ],
      pool: [freeAgent("fa1", "Free Agent", ["WR"])],
    }),
    moves: [
      move("drop-quarterback", {
        kind: "drop",
        drops: [player("qb1", "Roster Quarterback")],
        group: "swap",
      }),
      move("move-bench-three", {
        kind: "slot_move",
        slotMove: slotMove("b3", "Bench Three", "QB"),
        group: "swap",
      }),
      move("stash-runner", {
        kind: "stash",
        intent: { kind: "stash", player: player("rb1", "Roster Runner") },
      }),
      move("add-free-agent", {
        kind: "free_agent_add",
        adds: [player("fa1", "Free Agent")],
        group: "swap",
      }),
    ],
  });

  const moves: ReadonlyArray<TransactionPlanMoveEvaluation> = evaluation.moves;
  const groups: ReadonlyArray<TransactionPlanGroupEvaluation> = evaluation.groups;
  assert.deepStrictEqual(
    EffectArray.map(moves, (entry) => [entry.move, entry.validation.status, entry.runPosition]),
    [
      [moveId("drop-quarterback"), "current", 0],
      [moveId("move-bench-three"), "current", 1],
      [moveId("stash-runner"), "current", 2],
      [moveId("add-free-agent"), "current", 3],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [
      moveId("drop-quarterback"),
      moveId("move-bench-three"),
      moveId("stash-runner"),
      moveId("add-free-agent"),
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(groups, (group) => [group.group, group.moves, group.valid]),
    [
      [
        "swap",
        [moveId("drop-quarterback"), moveId("move-bench-three"), moveId("add-free-agent")],
        true,
      ],
      [undefined, [moveId("stash-runner")], true],
    ],
  );
});

it("replays a drop and add chain onto the projected roster", () => {
  const plan = {
    facts: facts({
      slots: [bench("BN", 3)],
      constraints: constraints(3),
      roster: [
        rostered("a1", "Runner A", "BN", ["RB"]),
        rostered("x1", "Bench X", "BN", ["WR"]),
        rostered("y1", "Bench Y", "BN", ["WR"]),
      ],
      pool: [
        freeAgent("b1", "Runner B", ["RB"]),
        freeAgent("c1", "Runner C", ["RB"]),
        freeAgent("d1", "Runner D", ["RB"]),
      ],
    }),
    moves: [
      move("drop-a-add-b", {
        kind: "free_agent_add",
        drops: [player("a1", "Runner A")],
        adds: [player("b1", "Runner B")],
      }),
      move("drop-b-add-c", {
        kind: "free_agent_add",
        drops: [player("b1", "Runner B")],
        adds: [player("c1", "Runner C")],
      }),
      move("drop-c-add-d", {
        kind: "free_agent_add",
        drops: [player("c1", "Runner C")],
        adds: [player("d1", "Runner D")],
      }),
    ],
  };
  const evaluation = evaluate(plan);

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.move,
      entry.validation.status,
      entry.runPosition,
    ]),
    [
      [moveId("drop-a-add-b"), "current", 0],
      [moveId("drop-b-add-c"), "current", 1],
      [moveId("drop-c-add-d"), "current", 2],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) =>
      EffectArray.map(entry.projectedRoster, (member) => [member.key, member.slot]),
    ),
    [
      [
        ["x1", "BN"],
        ["y1", "BN"],
        ["b1", "BN"],
      ],
      [
        ["x1", "BN"],
        ["y1", "BN"],
        ["c1", "BN"],
      ],
      [
        ["x1", "BN"],
        ["y1", "BN"],
        ["d1", "BN"],
      ],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => entry.dependsOn),
    [[], [moveId("drop-a-add-b")], [moveId("drop-b-add-c")]],
  );

  const order = orderTransactionPlanMoves({
    facts: plan.facts,
    moves: EffectArray.map(evaluation.moves, (entry) => ({
      move: requireMove(plan.moves, entry.move),
      placement: entry.placement,
      runnable: entry.validation.status === "current",
    })),
  });

  assert.deepStrictEqual(
    EffectArray.map(order.steps, (step) => [step.move, step.position, step.dependsOn]),
    EffectArray.map(evaluation.order.steps, (step) => [step.move, step.position, step.dependsOn]),
  );
});

it("blocks the moves that consume a fact a failed move would have produced", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 3)],
      constraints: constraints(3),
      roster: [
        rostered("a1", "Runner A", "BN", ["RB"]),
        rostered("x1", "Bench X", "BN", ["WR"]),
        rostered("y1", "Bench Y", "BN", ["WR"]),
      ],
      pool: [
        freeAgent("b1", "Runner B", ["RB"]),
        freeAgent("d1", "Runner D", ["RB"]),
        freeAgent("e1", "Runner E", ["RB"]),
      ],
    }),
    moves: [
      move("drop-a-add-b", {
        kind: "free_agent_add",
        drops: [player("a1", "Runner A")],
        adds: [player("b1", "Runner B")],
      }),
      move("drop-b-add-c", {
        kind: "free_agent_add",
        drops: [player("b1", "Runner B")],
        adds: [player("c1", "Runner C")],
      }),
      move("drop-c-add-d", {
        kind: "free_agent_add",
        drops: [player("c1", "Runner C")],
        adds: [player("d1", "Runner D")],
      }),
      move("drop-x-add-e", {
        kind: "free_agent_add",
        drops: [player("x1", "Bench X")],
        adds: [player("e1", "Runner E")],
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.move,
      entry.validation.status,
      entry.runPosition,
    ]),
    [
      [moveId("drop-a-add-b"), "current", 0],
      [moveId("drop-b-add-c"), "stale", undefined],
      [moveId("drop-c-add-d"), "stale", undefined],
      [moveId("drop-x-add-e"), "current", 1],
    ],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => reason.code),
    ),
    ["player_unavailable"],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[2]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [
      [
        "blocked_by_move",
        "Add Runner D and drop Runner C cannot run because Add Runner C and drop Runner B did not pass its check.",
      ],
    ],
  );
  assert.deepStrictEqual(evaluation.moves[2]?.dependsOn, [moveId("drop-b-add-c")]);
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("drop-a-add-b"), moveId("drop-x-add-e")],
  );
});

it("assumes a pending waiver claim succeeds before a move that drops the player", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 3)],
      constraints: constraints(3),
      roster: [rostered("a1", "Runner A", "BN", ["RB"]), rostered("x1", "Bench X", "BN", ["WR"])],
      pool: [waived("c1", "Runner C", ["RB"])],
      budget: 20,
    }),
    moves: [
      move("claim-c", {
        kind: "waiver_claim",
        adds: [player("c1", "Runner C")],
        bid: 5,
        result: "pending",
      }),
      move("drop-c", { kind: "drop", drops: [player("c1", "Runner C")] }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [entry.validation.status, entry.runPosition]),
    [
      ["current", 0],
      ["current", 1],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => entry.validation.reasons),
    [[], []],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.projectedRoster, (value) =>
      EffectArray.map(value, (member) => member.key),
    ),
    ["a1", "x1"],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("claim-c"), moveId("drop-c")],
  );
});

it("blocks only a failed waiver claim's dependents", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 4)],
      constraints: constraints(4),
      roster: [
        rostered("a1", "Runner A", "BN", ["RB"]),
        rostered("x1", "Bench X", "BN", ["WR"]),
        rostered("y1", "Bench Y", "BN", ["WR"]),
      ],
      pool: [waived("c1", "Runner C", ["RB"])],
      budget: 20,
    }),
    moves: [
      move("claim-c", {
        kind: "waiver_claim",
        adds: [player("c1", "Runner C")],
        bid: 5,
        result: "failed",
      }),
      move("drop-c", { kind: "drop", drops: [player("c1", "Runner C")] }),
      move("drop-x", { kind: "drop", drops: [player("x1", "Bench X")] }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [entry.validation.status, entry.runPosition]),
    [
      ["current", undefined],
      ["stale", undefined],
      ["current", 0],
    ],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [
      [
        "blocked_by_move",
        "Drop Runner C cannot run because Add Runner C for 5 FAAB did not pass its check.",
      ],
    ],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[2]?.projectedRoster, (value) =>
      EffectArray.map(value, (member) => member.key),
    ),
    ["a1", "y1"],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("drop-x")],
  );
});

it("waits on a pending trade that would bring the player a later move drops", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("a1", "Runner A", "BN", ["RB"]), rostered("x1", "Bench X", "BN", ["WR"])],
    }),
    moves: [
      move("trade-c", {
        kind: "trade",
        drops: [player("a1", "Runner A")],
        adds: [player("c1", "Runner C")],
        result: "pending",
      }),
      move("drop-c", { kind: "drop", drops: [player("c1", "Runner C")] }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) =>
      EffectArray.map(entry.validation.reasons, (reason) => reason.code),
    ),
    [["pending_outcome"], ["pending_outcome"]],
  );
  assert.deepStrictEqual(
    evaluation.moves[1]?.validation.reasons[0]?.detail,
    "Drop Runner C waits on The trade, which is waiting on the league's answer.",
  );
  assert.deepStrictEqual(evaluation.order.steps, []);
});

it("revalidates later moves against a move inserted in the middle and names the break", () => {
  const planFacts = facts({
    slots: [bench("BN", 2), reserve("IR", ["RB"])],
    constraints: constraints(2),
    roster: [
      rostered("a1", "Runner A", "BN", ["RB"]),
      rostered("d1", "Reserve Runner", "IR", ["RB"]),
    ],
    pool: [freeAgent("b1", "Runner B", ["RB"])],
  });
  const before = evaluate({
    facts: planFacts,
    moves: [
      move("drop-a-add-b", {
        kind: "free_agent_add",
        drops: [player("a1", "Runner A")],
        adds: [player("b1", "Runner B")],
      }),
      move("activate-d", {
        kind: "activate",
        intent: { kind: "activate", player: player("d1", "Reserve Runner") },
      }),
    ],
  });
  const after = evaluate({
    facts: planFacts,
    moves: [
      move("drop-a-add-b", {
        kind: "free_agent_add",
        drops: [player("a1", "Runner A")],
        adds: [player("b1", "Runner B")],
      }),
      move("drop-d", { kind: "drop", drops: [player("d1", "Reserve Runner")] }),
      move("activate-d", {
        kind: "activate",
        intent: { kind: "activate", player: player("d1", "Reserve Runner") },
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(before.moves, (entry) => entry.validation.status),
    ["current", "current"],
  );
  assert.deepStrictEqual(
    EffectArray.map(after.moves, (entry) => entry.validation.status),
    ["current", "current", "stale"],
  );
  assert.deepStrictEqual(
    optionalArrayValue(after.moves[2]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [
      [
        "player_claimed",
        `Reserve Runner is already claimed by another open move (${moveId("drop-d")}). Two open moves cannot claim the same player; discard or change one of them.`,
      ],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(after.order.steps, (step) => step.move),
    [moveId("drop-a-add-b"), moveId("drop-d")],
  );
});

it("lets a later add use a place an earlier move frees", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("a1", "Runner A", "BN", ["RB"]), rostered("x1", "Bench X", "BN", ["WR"])],
      pool: [freeAgent("b1", "Runner B", ["RB"])],
    }),
    moves: [
      move("add-b", { kind: "free_agent_add", group: "g1", adds: [player("b1", "Runner B")] }),
      move("drop-x", { kind: "drop", group: "g1", drops: [player("x1", "Bench X")] }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [entry.validation.status, entry.runPosition]),
    [
      ["current", 1],
      ["current", 0],
    ],
  );
  assert.deepStrictEqual(evaluation.moves[0]?.dependsOn, [moveId("drop-x")]);
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.projectedRoster, (value) =>
      EffectArray.map(value, (member) => [member.key, member.slot]),
    ),
    [
      ["a1", "BN"],
      ["b1", "BN"],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => [step.move, step.fundedBy]),
    [
      [moveId("drop-x"), undefined],
      [moveId("add-b"), moveId("drop-x")],
    ],
  );
});

it("claims a trade's outgoing players and picks but not its incoming player", () => {
  const input: TransactionPlanClaimInput = {
    moves: [
      positioned("trade", 0, {
        kind: "trade",
        drops: [player("outgoing", "Outgoing Player")],
        adds: [player("incoming", "Incoming Player")],
        picks: [pick(2)],
      }),
    ],
    placements: new Map(),
    roster: new Map([["outgoing", rostered("outgoing", "Outgoing Player", "BN")]]),
    placeClaims: () => true,
  };

  const claims: TransactionPlanClaims = claimTransactionPlanMoves(input);
  const entry: TransactionPlanMoveClaims | undefined = claims.moves[0];

  assert.deepStrictEqual(entry?.claims, [
    { kind: "draft_pick", key: "2:team-one" },
    { kind: "player", key: "outgoing" },
  ]);
});

it("lets two moves share a bench place that has room for them", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 4)],
      constraints: constraints(4),
      roster: [
        rostered("p1", "Roster One", "BN"),
        rostered("p2", "Roster Two", "BN"),
        rostered("p3", "Roster Three", "BN"),
      ],
      pool: [freeAgent("fa1", "Free Agent", ["WR"])],
    }),
    moves: [
      move("move-one", { kind: "slot_move", slotMove: slotMove("p1", "Roster One", "BN") }),
      move("add-free-agent", { kind: "free_agent_add", adds: [player("fa1", "Free Agent")] }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(evaluation.moves[0]?.claims, [{ kind: "player", key: "p1" }]);
  assert.strictEqual(evaluation.moves[1]?.validation.status, "current");
  assert.strictEqual(evaluation.moves[1]?.placement?.toSlot, "BN");
});

it("refuses a second claim and names the move that holds it", () => {
  const claims: TransactionPlanClaims = claimTransactionPlanMoves({
    moves: [
      positioned("first-drop", 0, {
        kind: "drop",
        drops: [player("p1", "Roster One")],
      }),
      positioned("second-drop", 1, {
        kind: "drop",
        drops: [player("p1", "Roster One")],
      }),
    ],
    placements: new Map(),
    roster: new Map([["p1", rostered("p1", "Roster One", "BN")]]),
    placeClaims: () => true,
  });
  const refusal: TransactionPlanClaimRefusal | undefined = claims.refused[0];

  assert.strictEqual(refusal?.move, moveId("second-drop"));
  assert.strictEqual(refusal?.heldBy, moveId("first-drop"));
  assert.strictEqual(refusal?.code, "player_claimed");
});

it("excludes a move that did not pass its check from the run order", () => {
  const input: TransactionPlanOrderInput = {
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("p1", "Roster One", "BN"), rostered("p2", "Roster Two", "BN")],
    }),
    moves: [
      {
        move: positioned("ordered-drop", 0, {
          kind: "drop",
          drops: [player("p1", "Roster One")],
        }),
        placement: undefined,
        runnable: true,
      },
      {
        move: positioned("excluded-drop", 1, {
          kind: "drop",
          drops: [player("p2", "Roster Two")],
        }),
        placement: undefined,
        runnable: false,
      },
    ] satisfies ReadonlyArray<TransactionPlanOrderMove>,
  };

  const order: TransactionPlanOrder = orderTransactionPlanMoves(input);
  const steps: ReadonlyArray<TransactionPlanOrderStep> = order.steps;

  assert.deepStrictEqual(
    EffectArray.map(steps, (step) => step.move),
    [moveId("ordered-drop")],
  );
  assert.deepStrictEqual(order.excluded, [moveId("excluded-drop")]);
});

it("blocks a move that needs a roster place no plan move frees", () => {
  const order: TransactionPlanOrder = orderTransactionPlanMoves({
    facts: facts({
      slots: [bench("BN", 1)],
      constraints: constraints(1),
      roster: [rostered("p1", "Roster One", "BN")],
      pool: [freeAgent("fa1", "Free Agent", ["WR"])],
    }),
    moves: [
      {
        move: positioned("add-free-agent", 0, {
          kind: "free_agent_add",
          adds: [player("fa1", "Free Agent")],
        }),
        placement: {
          playerKey: "fa1",
          playerName: "Free Agent",
          toSlot: "BN",
          detail: "Free Agent goes to BN on the bench.",
        },
        runnable: true,
      },
    ],
  });
  const blockage: TransactionPlanOrderBlockage | undefined = order.blocked[0];

  assert.strictEqual(blockage?.move, moveId("add-free-agent"));
  assert.include(blockage?.detail ?? "", "needs an open roster spot");
  assert.deepStrictEqual(order.steps, []);
});

it("refuses a second trade for the same draft pick", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("p1", "Roster One", "BN"), rostered("p2", "Roster Two", "BN")],
    }),
    moves: [
      move("trade-one", {
        kind: "trade",
        drops: [player("p1", "Roster One")],
        picks: [pick(2)],
      }),
      move("trade-two", {
        kind: "trade",
        drops: [player("p2", "Roster Two")],
        picks: [pick(2)],
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(evaluation.moves[0]?.claims, [
    { kind: "draft_pick", key: "2:team-one" },
    { kind: "player", key: "p1" },
  ]);
  assert.strictEqual(evaluation.moves[1]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [
      [
        "pick_claimed",
        `The round 2 pick from My Team is already claimed by another open move (${moveId("trade-one")}). Two open moves cannot claim the same draft pick; discard or change one of them.`,
      ],
    ],
  );
});

it("applies a same-day move on its run day", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("p1", "Roster One", "BN"), rostered("p2", "Roster Two", "BN")],
      today: "2026-11-10",
      timing: { rule: "same_day", currentDate: "2026-11-10", periodStart: undefined },
    }),
    moves: [
      move("today", { kind: "drop", drops: [player("p1", "Roster One")], decision: "confirmed" }),
      move("later", {
        kind: "drop",
        drops: [player("p2", "Roster Two")],
        decision: "saved",
        runDay: "2026-11-12",
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.runDay,
      entry.effectiveDate,
      entry.dueToday,
    ]),
    [
      ["2026-11-10", "2026-11-10", true],
      ["2026-11-12", "2026-11-12", false],
    ],
  );
});

it("runs a next-day move on its submission day, not when the league applies it", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("p1", "Roster One", "BN"), rostered("p2", "Roster Two", "BN")],
      today: "2026-11-10",
      timing: { rule: "next_day", currentDate: "2026-11-10", periodStart: undefined },
    }),
    moves: [
      move("today", { kind: "drop", drops: [player("p1", "Roster One")], decision: "confirmed" }),
      move("later", {
        kind: "drop",
        drops: [player("p2", "Roster Two")],
        decision: "saved",
        runDay: "2026-11-12",
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.runDay,
      entry.effectiveDate,
      entry.dueToday,
    ]),
    [
      ["2026-11-10", "2026-11-11", true],
      ["2026-11-12", "2026-11-13", false],
    ],
  );
});

it("runs a past submission day at the next check with its stored effective date", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("p1", "Roster One", "BN")],
      today: "2026-11-11",
      timing: { rule: "next_day", currentDate: "2026-11-11", periodStart: undefined },
    }),
    moves: [
      move("today", {
        kind: "drop",
        drops: [player("p1", "Roster One")],
        decision: "confirmed",
        runDay: "2026-11-10",
        effectiveDate: "2026-11-11",
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.runDay,
      entry.effectiveDate,
      entry.dueToday,
    ]),
    [["2026-11-11", "2026-11-11", true]],
  );
});

it("names the first check on a future submission day in the league's time zone", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1)],
      constraints: constraints(1),
      roster: [rostered("p1", "Roster One", "BN")],
      today: "2026-11-20",
      timing: {
        rule: "next_day",
        currentDate: "2026-11-20",
        periodStart: undefined,
        timeZone: "America/Los_Angeles",
      },
    }),
    moves: [
      move("later", {
        kind: "drop",
        drops: [player("p1", "Roster One")],
        decision: "confirmed",
        runDay: "2026-11-21",
      }),
    ],
  });

  assert.strictEqual(
    DateTime.formatIso(evaluation.moves[0]?.sendsAt ?? DateTime.makeUnsafe(0)),
    "2026-11-21T08:55:00.000Z",
  );
  assert.strictEqual(evaluation.moves[0]?.dueToday, false);
});

it("projects the same places for a group whether its legs are open or already submitted", () => {
  const scenario = facts({
    slots: [bench("BN", 2), reserve("IR", ["RW"])],
    constraints: constraints(2),
    roster: [
      rostered("a1", "Anton Frondell", "BN", ["RW"]),
      rostered("a2", "Roster Two", "BN", ["RW"]),
      rostered("n1", "Jake Neighbours", "IR", ["RW"]),
    ],
    today: "2026-11-15",
    timing: { rule: "next_day", currentDate: "2026-11-15", periodStart: undefined },
  });
  const group = (dropped: boolean): ReadonlyArray<Omit<TransactionPlanMove, "position">> => [
    move("drop-a1", {
      kind: "drop",
      group: "g1",
      drops: [player("a1", "Anton Frondell")],
      decision: "confirmed",
      runDay: "2026-11-14",
      effectiveDate: "2026-11-15",
      ...(dropped ? { result: "executed" as const } : {}),
    }),
    move("activate-n1", {
      kind: "activate",
      group: "g1",
      drops: [],
      intent: { kind: "activate", player: player("n1", "Jake Neighbours") },
      decision: "confirmed",
      runDay: "2026-11-14",
      effectiveDate: "2026-11-15",
    }),
  ];

  const open = evaluate({ facts: scenario, moves: group(false) });
  const submitted = evaluate({ facts: scenario, moves: group(true) });
  for (const evaluation of [open, submitted]) {
    const activate = EffectOption.getOrUndefined(
      EffectArray.findFirst(evaluation.moves, (entry) => entry.move === moveId("activate-n1")),
    );
    assert.strictEqual(activate?.validation.status, "current");
    assert.deepStrictEqual(activate?.validation.reasons, []);
    assert.strictEqual(activate?.placement?.toSlot, "BN");
    assert.deepStrictEqual(
      optionalArrayValue(
        optionalArrayValue(activate?.projectedRoster, (value) =>
          EffectArray.map(value, (member) => member.key),
        ),
        (value) => EffectArray.sort(value, EffectOrder.String),
      ),
      ["a2", "n1"],
    );
  }
});

it("counts a submitted leg the roster does not show and drops the one it shows", () => {
  const scenario = facts({
    slots: [bench("BN", 2), reserve("IR", ["RW"])],
    constraints: constraints(2),
    roster: [
      rostered("a1", "Anton Frondell", "BN", ["RW"]),
      rostered("a2", "Roster Two", "BN", ["RW"]),
      rostered("n1", "Jake Neighbours", "IR", ["RW"]),
    ],
  });
  const rule = rosterRuleOf(scenario.constraints, scenario.slots);
  const drop: TransactionPlanMove = {
    ...move("drop-a1", {
      kind: "drop",
      drops: [player("a1", "Anton Frondell")],
      effectiveDate: "2026-11-15",
      result: "executed",
    }),
    position: 0,
  };
  const activate: TransactionPlanMove = {
    ...move("activate-n1", {
      kind: "activate",
      intent: { kind: "activate", player: player("n1", "Jake Neighbours") },
      effectiveDate: "2026-11-15",
      result: "executed",
    }),
    position: 1,
  };

  assert.deepStrictEqual(
    EffectArray.map(
      projectedLegs({
        rule,
        roster: scenario.roster,
        submitted: [drop, activate],
        dates: ["2026-11-15"],
      }),
      (leg) => leg.id,
    ),
    [moveId("drop-a1"), moveId("activate-n1")],
  );
  assert.deepStrictEqual(
    projectedLegs({
      rule,
      roster: scenario.roster,
      submitted: [drop, activate],
      dates: ["2026-11-14"],
    }),
    [],
  );
  assert.deepStrictEqual(
    EffectArray.map(
      projectedLegs({
        rule,
        roster: scenario.roster,
        submitted: [drop, activate],
        dates: ["2026-11-16"],
        today: "2026-11-14",
      }),
      (leg) => leg.id,
    ),
    [moveId("drop-a1"), moveId("activate-n1")],
  );
  assert.deepStrictEqual(
    projectedLegs({
      rule,
      roster: scenario.roster,
      submitted: [drop, activate],
      dates: ["2026-11-16"],
      today: "2026-11-16",
    }),
    [],
  );
  assert.deepStrictEqual(
    projectedLegs({
      rule,
      roster: EffectArray.filter(scenario.roster, (member) => member.key !== "a1"),
      submitted: [drop],
      dates: ["2026-11-15"],
    }),
    [],
  );
  assert.deepStrictEqual(
    projectedLegs({
      rule,
      roster: EffectArray.map(scenario.roster, (member) =>
        member.key === "n1" ? { ...member, slot: "BN" } : member,
      ),
      submitted: [activate],
      dates: ["2026-11-15"],
    }),
    [],
  );
});

it("applies a weekly-lock move at the start of the locked week, not at its proposal date", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("p1", "Roster One", "BN"), rostered("p2", "Roster Two", "BN")],
      today: "2026-11-10",
      timing: {
        rule: "weekly_lock",
        currentDate: "2026-11-10",
        periodStart: "2026-11-09",
      },
    }),
    moves: [
      move("today", { kind: "drop", drops: [player("p1", "Roster One")], decision: "confirmed" }),
      move("later", {
        kind: "drop",
        drops: [player("p2", "Roster Two")],
        decision: "saved",
        runDay: "2026-11-12",
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.runDay,
      entry.effectiveDate,
      entry.dueToday,
    ]),
    [
      ["2026-11-10", "2026-11-09", true],
      ["2026-11-12", "2026-11-09", false],
    ],
  );
});

it("resolves a weekly-lock move in the next week to that week's period", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1)],
      constraints: constraints(1),
      roster: [rostered("p1", "Roster One", "BN")],
      today: "2026-11-10",
      timing: {
        rule: "weekly_lock",
        currentDate: "2026-11-10",
        periodStart: "2026-11-09",
      },
    }),
    moves: [
      move("next-week", {
        kind: "drop",
        drops: [player("p1", "Roster One")],
        decision: "saved",
        runDay: "2026-11-17",
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.runDay,
      entry.effectiveDate,
      entry.dueToday,
    ]),
    [["2026-11-17", "2026-11-16", false]],
  );
});

it("publishes no weekly-lock date when the league publishes no week start", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1)],
      constraints: constraints(1),
      roster: [rostered("p1", "Roster One", "BN")],
      today: "2026-11-10",
      timing: {
        rule: "weekly_lock",
        currentDate: "2026-11-10",
        periodStart: undefined,
      },
    }),
    moves: [
      move("today", { kind: "drop", drops: [player("p1", "Roster One")], decision: "confirmed" }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.runDay,
      entry.effectiveDate,
      entry.dueToday,
    ]),
    [["2026-11-10", undefined, true]],
  );
});

it("refuses a drop of a player who has already played today", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1)],
      constraints: constraints(1),
      roster: [locked("p1", "Locked One", "BN")],
      today: "2026-11-10",
    }),
    moves: [
      move("drop-locked", {
        kind: "drop",
        drops: [player("p1", "Locked One")],
        decision: "now",
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, ({ code, playerKey, detail }) => [code, playerKey, detail]),
    ),
    [
      [
        "player_locked",
        "p1",
        "Locked One has already played or is locked today, so this move cannot drop them. Try again on 2026-11-11, or choose another player.",
      ],
    ],
  );
});

it("allows a waiver claim or next-day drop of a player whose game already started today", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1)],
      constraints: constraints(1),
      roster: [locked("p1", "Locked One", "BN")],
      pool: [
        {
          key: "w1",
          name: "Waiver Target",
          positions: ["RB"],
          availability: "waiver",
        },
      ],
      timing: {
        rule: "next_day",
        timeZone: "America/New_York",
        currentDate: "2026-11-10",
        periodStart: "2026-11-09",
      },
      today: "2026-11-10",
    }),
    moves: [
      move("claim-next-day", {
        kind: "waiver_claim",
        adds: [player("w1", "Waiver Target")],
        drops: [player("p1", "Locked One")],
        effectiveDate: "2026-11-11",
        decision: "now",
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(evaluation.moves[0]?.validation.reasons, []);
});

it("refuses a weekly-lock drop on a mid-week future day while locked, and accepts next week", () => {
  const weeklyFacts = facts({
    slots: [bench("BN", 1)],
    constraints: constraints(1),
    roster: [locked("p1", "Chiefs", "BN")],
    timing: {
      rule: "weekly_lock",
      timeZone: "America/New_York",
      currentDate: "2026-12-05",
      periodStart: "2026-12-01",
    },
    today: "2026-12-05",
  });

  const sunday = evaluate({
    facts: weeklyFacts,
    moves: [
      move("drop-sunday", {
        kind: "drop",
        drops: [player("p1", "Chiefs")],
        runDay: "2026-12-06",
        decision: "saved",
      }),
    ],
  });
  assert.strictEqual(sunday.moves[0]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(sunday.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, ({ code, playerKey, detail }) => [code, playerKey, detail]),
    ),
    [
      [
        "player_locked",
        "p1",
        "Chiefs has already played or is locked this week, so this move cannot drop them. Try again on 2026-12-08, or choose another player.",
      ],
    ],
  );

  const nextWeek = evaluate({
    facts: weeklyFacts,
    moves: [
      move("drop-next-week", {
        kind: "drop",
        drops: [player("p1", "Chiefs")],
        runDay: "2026-12-08",
        decision: "saved",
      }),
    ],
  });
  assert.strictEqual(nextWeek.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(nextWeek.moves[0]?.validation.reasons, []);
});

it("refuses moving a player whose place is locked today", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1), reserve("IR", ["IR"])],
      constraints: constraints(2),
      roster: [locked("p1", "Locked One", "BN")],
      today: "2026-11-10",
    }),
    moves: [
      move("move-locked", {
        kind: "slot_move",
        slotMove: slotMove("p1", "Locked One", "IR"),
        decision: "now",
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, ({ code, playerKey, detail }) => [code, playerKey, detail]),
    ),
    [
      [
        "player_locked",
        "p1",
        "Locked One has already played or is locked today, so this move cannot move them to IR. Try again on 2026-11-11, or choose another player.",
      ],
    ],
  );
});

it("keeps a drop of a player who can still be moved today current", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 1)],
      constraints: constraints(1),
      roster: [rostered("p1", "Roster One", "BN")],
      today: "2026-11-10",
    }),
    moves: [
      move("drop-legal", {
        kind: "drop",
        drops: [player("p1", "Roster One")],
        decision: "now",
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(evaluation.moves[0]?.validation.reasons, []);
});

it("frees an active place for a later add when a stash moves a player to a reserve list", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2), reserve("IR", ["RB"])],
      constraints: constraints(2),
      roster: [
        rostered("a1", "Runner A", "BN", ["RB"]),
        rostered("w1", "Receiver One", "BN", ["WR"]),
      ],
      pool: [freeAgent("fa1", "Free Agent", ["WR"])],
    }),
    moves: [
      move("add-free-agent", {
        kind: "free_agent_add",
        group: "g1",
        adds: [player("fa1", "Free Agent")],
      }),
      move("stash-runner", {
        kind: "stash",
        group: "g1",
        intent: { kind: "stash", player: player("a1", "Runner A") },
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.move,
      entry.validation.status,
      entry.runPosition,
    ]),
    [
      [moveId("add-free-agent"), "current", 1],
      [moveId("stash-runner"), "current", 0],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => [step.move, step.fundedBy]),
    [
      [moveId("stash-runner"), undefined],
      [moveId("add-free-agent"), moveId("stash-runner")],
    ],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.projectedRoster, (value) =>
      EffectArray.map(value, (member) => [member.key, member.slot]),
    ),
    [
      ["a1", "IR"],
      ["w1", "BN"],
      ["fa1", "BN"],
    ],
  );
});

it("refuses two stashes that claim the same reserve place", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2), reserve("IR", ["RB"])],
      constraints: constraints(3),
      roster: [rostered("a1", "Runner A", "BN", ["RB"]), rostered("b1", "Runner B", "BN", ["RB"])],
    }),
    moves: [
      move("stash-runner-a", {
        kind: "stash",
        intent: { kind: "stash", player: player("a1", "Runner A") },
      }),
      move("stash-runner-b", {
        kind: "stash",
        intent: { kind: "stash", player: player("b1", "Runner B") },
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.deepStrictEqual(evaluation.moves[0]?.claims, [
    { kind: "place", key: "IR" },
    { kind: "player", key: "a1" },
  ]);
  assert.strictEqual(evaluation.moves[1]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => reason.code),
    ),
    ["place_claimed"],
  );
  assert.include(evaluation.moves[1]?.validation.reasons[0]?.detail ?? "", "IR place");
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("stash-runner-a")],
  );
});

it("refuses a duplicate stash of the same player as player_claimed naming the first move", () => {
  const evaluation = evaluate({
    facts: facts({
      roster: [rostered("a1", "Runner A", "BN", ["RB"], true)],
      slots: [bench("BN", 2), reserve("IR", ["RB"])],
      constraints: constraints(3),
    }),
    moves: [
      move("stash-one", {
        kind: "stash",
        intent: { kind: "stash", player: player("a1", "Runner A") },
      }),
      move("stash-two", {
        kind: "stash",
        intent: { kind: "stash", player: player("a1", "Runner A") },
      }),
    ],
  });

  assert.strictEqual(evaluation.moves[0]?.validation.status, "current");
  assert.strictEqual(evaluation.moves[1]?.validation.status, "stale");
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[1]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => reason.code),
    ),
    ["player_claimed"],
  );
  assert.include(evaluation.moves[1]?.validation.reasons[0]?.detail ?? "", moveId("stash-one"));
});

it("orders a grouped stash before its paired add even when a free roster spot already exists", () => {
  const evaluation = evaluate({
    facts: facts({
      roster: [rostered("a1", "Runner A", "BN", ["RB"], true)],
      pool: [freeAgent("fa1", "Free Agent One", ["RB"])],
      slots: [bench("BN", 3), reserve("IR", ["RB"])],
      constraints: constraints(3),
    }),
    moves: [
      move("grouped-add", {
        group: "pair-1",
        kind: "free_agent_add",
        adds: [player("fa1", "Free Agent One")],
      }),
      move("grouped-stash", {
        group: "pair-1",
        kind: "stash",
        intent: { kind: "stash", player: player("a1", "Runner A") },
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("grouped-stash"), moveId("grouped-add")],
  );
});

it("blocks the add a failed drop funds and still validates an independent move", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2)],
      constraints: constraints(2),
      roster: [rostered("a1", "Runner A", "BN", ["RB"]), rostered("x1", "Bench X", "BN", ["WR"])],
      pool: [freeAgent("fa1", "Free Agent", ["WR"])],
    }),
    moves: [
      move("add-free-agent", {
        kind: "free_agent_add",
        group: "g1",
        adds: [player("fa1", "Free Agent")],
      }),
      move("drop-x", {
        kind: "drop",
        group: "g1",
        drops: [player("x1", "Bench X")],
        result: "failed",
      }),
      move("drop-runner", { kind: "drop", drops: [player("a1", "Runner A")] }),
      move("drop-added", { kind: "drop", drops: [player("fa1", "Free Agent")] }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.move,
      entry.validation.status,
      entry.runPosition,
    ]),
    [
      [moveId("add-free-agent"), "stale", undefined],
      [moveId("drop-x"), "current", undefined],
      [moveId("drop-runner"), "current", 0],
      [moveId("drop-added"), "stale", undefined],
    ],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [["blocked_by_move", "Add Free Agent cannot run because Drop Bench X did not pass its check."]],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[3]?.validation.reasons, (value) =>
      EffectArray.map(value, (reason) => [reason.code, reason.detail]),
    ),
    [
      [
        "blocked_by_move",
        "Drop Free Agent cannot run because Add Free Agent did not pass its check.",
      ],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("drop-runner")],
  );
});

it("projects a saved chain through a swap, a stash, and an add", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2), reserve("IR", ["RB"])],
      constraints: constraints(2),
      roster: [rostered("a1", "Runner A", "BN", ["RB"]), rostered("a2", "Runner B", "BN", ["RB"])],
      pool: [
        freeAgent("fa1", "Free Agent One", ["RB"]),
        freeAgent("fa2", "Free Agent Two", ["RB"]),
      ],
      today: "2026-11-10",
      timing: { rule: "same_day", currentDate: "2026-11-10", periodStart: undefined },
    }),
    moves: [
      move("swap", {
        kind: "free_agent_add",
        group: "g1",
        adds: [player("fa1", "Free Agent One")],
        drops: [player("a1", "Runner A")],
        decision: "saved",
        runDay: "2026-11-12",
      }),
      move("stash", {
        kind: "stash",
        group: "g1",
        intent: { kind: "stash", player: player("fa1", "Free Agent One") },
        decision: "saved",
        runDay: "2026-11-12",
      }),
      move("add", {
        kind: "free_agent_add",
        group: "g1",
        adds: [player("fa2", "Free Agent Two")],
        decision: "saved",
        runDay: "2026-11-12",
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.move,
      entry.validation.status,
      entry.runPosition,
    ]),
    [
      [moveId("swap"), "current", 0],
      [moveId("stash"), "current", 1],
      [moveId("add"), "current", 2],
    ],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[2]?.projectedRoster, (value) =>
      EffectArray.map(value, (member) => [member.key, member.slot]),
    ),
    [
      ["a2", "BN"],
      ["fa1", "IR"],
      ["fa2", "BN"],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => [step.move, step.fundedBy]),
    [
      [moveId("swap"), undefined],
      [moveId("stash"), undefined],
      [moveId("add"), moveId("stash")],
    ],
  );
});

it("projects a saved chain of a stash and an add", () => {
  const evaluation = evaluate({
    facts: facts({
      slots: [bench("BN", 2), reserve("IR", ["RB"])],
      constraints: constraints(2),
      roster: [
        rostered("a1", "Runner A", "BN", ["RB"]),
        rostered("w1", "Receiver One", "BN", ["WR"]),
      ],
      pool: [freeAgent("fa1", "Free Agent", ["WR"])],
      today: "2026-11-10",
      timing: { rule: "same_day", currentDate: "2026-11-10", periodStart: undefined },
    }),
    moves: [
      move("add-free-agent", {
        kind: "free_agent_add",
        group: "g1",
        adds: [player("fa1", "Free Agent")],
        decision: "saved",
        runDay: "2026-11-12",
      }),
      move("stash-runner", {
        kind: "stash",
        group: "g1",
        intent: { kind: "stash", player: player("a1", "Runner A") },
        decision: "saved",
        runDay: "2026-11-12",
      }),
    ],
  });

  assert.deepStrictEqual(
    EffectArray.map(evaluation.moves, (entry) => [
      entry.move,
      entry.runDay,
      entry.dueToday,
      entry.validation.status,
    ]),
    [
      [moveId("add-free-agent"), "2026-11-12", false, "current"],
      [moveId("stash-runner"), "2026-11-12", false, "current"],
    ],
  );
  assert.deepStrictEqual(
    optionalArrayValue(evaluation.moves[0]?.projectedRoster, (value) =>
      EffectArray.map(value, (member) => [member.key, member.slot]),
    ),
    [
      ["a1", "IR"],
      ["w1", "BN"],
      ["fa1", "BN"],
    ],
  );
  assert.deepStrictEqual(
    EffectArray.map(evaluation.order.steps, (step) => step.move),
    [moveId("stash-runner"), moveId("add-free-agent")],
  );
});

function evaluate(plan: {
  readonly facts: TransactionPlanTeamFacts;
  readonly moves: ReadonlyArray<Omit<TransactionPlanMove, "position">>;
}): TransactionPlanEvaluation {
  const input: TransactionPlanEvaluationInput = {
    facts: plan.facts,
    moves: EffectArray.map(plan.moves, (move, position) => ({ ...move, position })),
    checkedAt,
  };
  return evaluateTransactionPlan(input);
}

function positioned(
  label: string,
  position: number,
  fields: Omit<Partial<TransactionPlanMove>, "id" | "position" | "kind"> &
    Pick<TransactionPlanMove, "kind">,
): TransactionPlanMove {
  return { ...move(label, fields), position };
}

function requireMove(
  moves: ReadonlyArray<Omit<TransactionPlanMove, "position">>,
  id: TransactionMoveId,
): TransactionPlanMove {
  const found = EffectOption.getOrUndefined(EffectArray.findFirst(moves, (move) => move.id === id));
  if (found === undefined) {
    throw new Error("A test read a move it did not declare");
  }
  const position = moves.indexOf(found);
  return { ...found, position };
}

function facts(input: {
  readonly slots: TransactionPlanTeamFacts["slots"];
  readonly constraints: TransactionPlanConstraints;
  readonly roster: TransactionPlanTeamFacts["roster"];
  readonly pool?: ReadonlyArray<TransactionPlanPoolPlayer>;
  readonly today?: string;
  readonly timing?: TransactionPlanTiming;
  readonly slotWrites?: TransactionPlanSlotWrites;
  readonly budget?: number;
}): TransactionPlanTeamFacts {
  return {
    roster: input.roster,
    pool: new Map(EffectArray.map(input.pool ?? [], (player) => [player.key, player] as const)),
    poolStatus: new Map(
      EffectArray.map(input.pool ?? [], (player) => [player.key, player.availability] as const),
    ),
    waiver: { rule: undefined, type: undefined, days: undefined },
    slots: input.slots,
    constraints: input.constraints,
    today: input.today ?? "2026-11-10",
    timing: input.timing ?? {
      rule: "same_day",
      currentDate: input.today ?? "2026-11-10",
      periodStart: undefined,
    },
    slotWrites: input.slotWrites ?? { status: "published" },
    budget: input.budget,
    waiverBid:
      input.budget === undefined
        ? { kind: "bidless" }
        : { kind: "published", balance: input.budget },
    rosterSource: "week 1",
    leagueKey: "461.l.1000",
  };
}

function constraints(
  rosterMaximum: number,
  overrides: Partial<TransactionPlanConstraints> = {},
): TransactionPlanConstraints {
  return {
    rosterMaximum,
    benchCapacity: "per_slot",
    startingSlotsMayStandEmpty: true,
    reserveEligibility: { kind: "published_positions" },
    ...overrides,
  };
}

function starting(position: string, eligibility: ReadonlyArray<string> = []): TransactionPlanSlot {
  return { position, kind: "starting", count: 1, eligibility };
}

function bench(position: string, count: number): TransactionPlanSlot {
  return { position, kind: "bench", count, eligibility: [] };
}

function reserve(position: string, eligibility: ReadonlyArray<string> = []): TransactionPlanSlot {
  return { position, kind: "reserve", count: 1, eligibility };
}

function rostered(
  key: string,
  name: string,
  slot: string,
  positions: ReadonlyArray<string> = [],
  injured = false,
): TransactionPlanRosterPlayer {
  return { key, name, positions, slot, injured, editable: true };
}

function locked(
  key: string,
  name: string,
  slot: string,
  positions: ReadonlyArray<string> = [],
): TransactionPlanRosterPlayer {
  return { key, name, positions, slot, injured: false, editable: false };
}

function freeAgent(
  key: string,
  name: string,
  positions: ReadonlyArray<string>,
): TransactionPlanPoolPlayer {
  return { key, name, positions, availability: "free_agent" };
}

function waived(
  key: string,
  name: string,
  positions: ReadonlyArray<string>,
): TransactionPlanPoolPlayer {
  return { key, name, positions, availability: "waiver" };
}

function move(
  id: string,
  fields: Omit<Partial<TransactionPlanMove>, "id" | "position" | "kind"> &
    Pick<TransactionPlanMove, "kind">,
): Omit<TransactionPlanMove, "position"> {
  return {
    id: moveId(id),
    group: undefined,
    adds: [],
    fallbacks: [],
    drops: [],
    picks: [],
    slotMove: undefined,
    intent: undefined,
    bid: undefined,
    runDay: undefined,
    decision: "undecided",
    ...fields,
  };
}

function moveId(label: string): TransactionMoveId {
  const existing = idsByLabel.get(label);
  if (existing !== undefined) {
    return existing;
  }
  const high = idAlphabet[Math.floor(idsByLabel.size / idAlphabet.length)];
  const low = idAlphabet[idsByLabel.size % idAlphabet.length];
  if (high === undefined || low === undefined) {
    throw new Error("This test declared more moves than the identifier alphabet allows");
  }
  const id = Effect.runSync(
    Schema.decodeEffect(TransactionMoveIdSchema)(`01ARZ3NDEKTSV4RRFFQ69G5F${high}${low}`),
  );
  idsByLabel.set(label, id);
  return id;
}

function player(key: string, name: string): StoredMovePlayer {
  return { key, name };
}

function slotMove(playerKey: string, playerName: string, toSlot: string): StoredMoveSlot {
  return { playerKey, playerName, toSlot };
}

function pick(round: number): StoredMovePick {
  return {
    round,
    sourceTeamKey: "team-one",
    destinationTeamKey: "team-two",
    sourceName: "My Team",
    destinationName: "Their Team",
  };
}
