import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { assert, beforeEach, it } from "@effect/vitest";
import { decodeUserId } from "@lineupkeep/backend/auth/User";
import { eq } from "drizzle-orm";
import { Array, Config, Effect, Layer, Option, Redacted, Ref, Schema } from "effect";
import { DateTime, Duration } from "effect";
import { Array as EffectArray } from "effect";
import { Option as EffectOption } from "effect";
import { TestClock } from "effect/testing";

import { AccountRetention } from "#contexts/auth/AccountRetention.ts";
import { decodeProviderKey } from "#contexts/connections/ProviderKey.ts";
import { DatabaseConnection } from "#database/DatabaseConnection.ts";
import { PostgresLive } from "#database/internal/PostgresLive.ts";
import layerTools from "#runtime/ProvideLayer.ts";

import { Automation } from "./Automation.ts";
import { Connections } from "./Connections.ts";
import type { TeamId } from "./FantasyTeam.ts";
import { AutomationLive } from "./internal/AutomationLive.ts";
import { ConnectionCredentialEncryption } from "./internal/ConnectionCredentialEncryption.ts";
import { ConnectionCredentialRepository } from "./internal/ConnectionCredentialRepository.ts";
import { ConnectionEncryptionKey } from "./internal/ConnectionEncryptionKey.ts";
import { ConnectionRepository } from "./internal/ConnectionRepository.ts";
import { ConnectionsDatabase } from "./internal/ConnectionsDatabase.ts";
import { ConnectionsDatabaseTest } from "./internal/ConnectionsDatabaseTest.ts";
import { ConnectionsLive } from "./internal/ConnectionsLive.ts";
import { providerTeams } from "./internal/ConnectionTables.ts";
import { CredentialKeyCensusLive } from "./internal/CredentialKeyCensusLive.ts";
import { LineupDeliveryLocal } from "./internal/LineupDeliveryLocal.ts";
import { LineupDispatcherLive } from "./internal/LineupDispatcherLive.ts";
import { LineupRunRepository } from "./internal/LineupRunRepository.ts";
import { LineupRunsLive } from "./internal/LineupRunsLive.ts";
import { LineupWorkerLive } from "./internal/LineupWorkerLive.ts";
import {
  FakeProviderWorld,
  ProviderFakeTest,
  refuseCustomPlanning,
} from "./internal/ProviderFakeTest.ts";
import { QueryRepository } from "./internal/QueryRepository.ts";
import { QueryTokens } from "./internal/QueryTokens.ts";
import { RetentionSweepLive } from "./internal/RetentionSweepRepository.ts";
import { ScheduleGateTest } from "./internal/ScheduleGateTest.ts";
import { TeamRepository } from "./internal/TeamRepository.ts";
import { TeamsLive } from "./internal/TeamsLive.ts";
import { TransactionPlanFactsLive } from "./internal/TransactionPlanFactsLive.ts";
import { TransactionPlanRepository } from "./internal/TransactionPlanRepository.ts";
import { TransactionPlanServiceLive } from "./internal/TransactionPlanService.ts";
import { TransactionPlanWritesLive } from "./internal/TransactionPlanWritesLive.ts";
import { LineupRequestId, LineupRequestInput } from "./LineupRun.ts";
import { LineupRuns } from "./LineupRuns.ts";
import { LineupDispatcher } from "./LineupWork.ts";
import type {
  ProviderLeagueSettings,
  ProviderMatchup,
  ProviderRoster,
  ProviderTeam,
  ProviderTeamScore,
} from "./Provider.ts";
import { RetentionSweep } from "./Retention.ts";
import { Teams } from "./Teams.ts";
import { TransactionPlanPersistenceFailed, TransactionPlanService } from "./TransactionPlans.ts";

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

function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

it.effect("runs one current-period automation per team per hour", () =>
  Effect.gen(function* () {
    const automation = yield* Automation;
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    yield* refuseCustomPlanning(fake);
    const teams = yield* Teams;
    yield* teams.control(owner, [{ team, action: "enable" }]);

    const first = yield* automation.run(10);
    const current = yield* runs.get(owner, { team });

    assert.strictEqual(first.eligibleTeams, 1);
    assert.strictEqual(first.scheduledRuns, 1);
    assert.strictEqual(first.delivered, 1);
    assert.strictEqual(current.runs.length, 1);
    assert.deepStrictEqual(current.runs[0]?.target, { coverage: "current" });
    assert.strictEqual(current.runs[0]?.trigger, "scheduled");
    assert.strictEqual(current.runs[0]?.implementation, "custom_policy");
    assert.strictEqual(current.runs[0]?.outcome?.implementation, "provider_native");
    assert.strictEqual(current.runs[0]?.status, "completed");
    const yielded1 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded1, 1);

    const duplicate = yield* automation.run(10);
    assert.strictEqual(duplicate.scheduledRuns, 0);
    const yielded2 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded2, 1);

    yield* TestClock.adjust(3_600_000);
    const nextHour = yield* automation.run(10);
    assert.strictEqual(nextHour.scheduledRuns, 1);
    const yielded3 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded3, 2);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("reports stored credential key versions with the maintenance tick", () =>
  Effect.gen(function* () {
    const automation = yield* Automation;
    const fake = yield* FakeProviderWorld;
    yield* refuseCustomPlanning(fake);
    yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");

    const summary = yield* automation.run(10);

    assert.strictEqual(summary.credentialKeys.currentKeyVersion, 1);
    assert.deepStrictEqual(summary.credentialKeys.usage, [{ keyVersion: 1, envelopes: 1 }]);
    assert.strictEqual(summary.credentialKeys.olderEnvelopes, 0);
    assert.strictEqual(summary.credentialKeys.unreadableEnvelopes, 0);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("checks all five owner teams at minute 55 without repeating an hour's period", () =>
  Effect.gen(function* () {
    const automation = yield* Automation;
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const teams = yield* Teams;
    const seeded = yield* seedOwnerTeams(fake, 5);
    yield* refuseCustomPlanning(fake);
    yield* teams.control(
      owner,
      EffectArray.map(seeded, (team) => ({ team, action: "enable" as const })),
    );

    const scheduled: Array<number> = [];
    for (const at of ["2026-10-26T13:55:00Z", "2026-10-26T14:55:00Z", "2026-10-26T15:55:00Z"]) {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(at)));
      scheduled.push((yield* automation.run(50)).scheduledRuns);
    }

    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-26T15:59:00Z")));
    const retried = yield* automation.run(50);
    const activity = yield* runs.get(owner, { limit: 50 });

    assert.deepStrictEqual(scheduled, [5, 5, 5]);
    assert.strictEqual(retried.scheduledRuns, 0);
    assert.strictEqual(activity.runs.length, 15);
    assert.deepStrictEqual(
      [...new Set(EffectArray.map(activity.runs, (run) => run.trigger))],
      ["scheduled"],
    );
    assert.deepStrictEqual(
      [
        ...new Set(EffectArray.map(activity.runs, (run) => DateTime.formatIso(run.createdAt))),
      ].sort(),
      ["2026-10-26T13:55:00.000Z", "2026-10-26T14:55:00.000Z", "2026-10-26T15:55:00.000Z"],
    );

    const yielded4 = yield* Schema.decodeEffect(LineupRequestInput)({
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164e9",
      teams: [{ team: Array.getUnsafe(seeded, 0), period: { coverage: "current" } }],
    });
    const manual = yield* runs.submit(owner, yielded4);

    assert.strictEqual(manual.runs[0]?.trigger, "manual");
    assert.strictEqual(manual.runs[0]?.status, "completed");
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("collapses several missed hourly ticks into one current run", () =>
  Effect.gen(function* () {
    const automation = yield* Automation;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    yield* refuseCustomPlanning(fake);
    const teams = yield* Teams;
    yield* teams.control(owner, [{ team, action: "enable" }]);

    yield* TestClock.adjust(5 * 3_600_000);
    const summary = yield* automation.run(10);

    assert.strictEqual(summary.scheduledRuns, 1);
    assert.strictEqual(summary.delivered, 1);
    const yielded5 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded5, 1);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("leaves a saved move for the owner when its date arrives on the hourly tick", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-31T18:00:00Z")));
    const automation = yield* Automation;
    const plans = yield* TransactionPlanService;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    yield* refuseCustomPlanning(fake);
    yield* plans.propose(owner, {
      team,
      proposedBy: proposer,
      moves: [
        {
          kind: "drop",
          drops: ["461.p.10002"],
          runDay: "2026-11-01",
          reason: "Drop the bench quarterback tomorrow.",
        },
      ],
    });

    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-01T18:00:00Z")));
    yield* automation.run(10);
    const plan = yield* plans.plan(owner, { team });
    const move = plan.moves[0];

    assert.strictEqual(move?.result, undefined);
    assert.strictEqual(move?.runDay, "2026-11-01");
    const yielded6 = yield* fake.transactionRequests;
    assert.deepStrictEqual(yielded6, []);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("runs a confirmed move when its date arrives on the hourly tick", () =>
  Effect.gen(function* () {
    const confirmedAt = DateTime.makeUnsafe("2026-10-31T18:00:00.000Z");
    const runAt = DateTime.makeUnsafe("2026-11-01T18:00:00.000Z");
    yield* TestClock.setTime(DateTime.toEpochMillis(confirmedAt));
    const automation = yield* Automation;
    const plans = yield* TransactionPlanService;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    yield* refuseCustomPlanning(fake);
    const proposed = yield* plans.propose(owner, {
      team,
      proposedBy: proposer,
      moves: [
        {
          kind: "drop",
          drops: ["461.p.10002"],
          runDay: "2026-11-01",
          reason: "Drop the bench quarterback tomorrow.",
        },
      ],
    });
    const move = proposed.plan.moves[0];
    if (move === undefined) {
      throw new Error("The plan carried no move to confirm");
    }
    yield* plans.confirm(owner, { team, moves: [move.move], key: "confirm-tick" });

    yield* TestClock.setTime(DateTime.toEpochMillis(runAt));
    const summary = yield* automation.run(10);
    const plan = yield* plans.plan(owner, { team });
    const executed = plan.moves[0];

    assert.strictEqual(summary.dueMoves, 1);
    assert.strictEqual(summary.dueIncluded, 1);
    assert.strictEqual(summary.dueRefused, 0);
    assert.strictEqual(executed?.result, "executed");
    assert.strictEqual(executed?.decision, "confirmed");
    assert.strictEqual(
      DateTime.formatIso(Option.getOrThrow(Option.fromNullishOr(executed?.confirmation?.at))),
      DateTime.formatIso(confirmedAt),
    );
    assert.strictEqual(
      DateTime.formatIso(Option.getOrThrow(Option.fromNullishOr(executed?.runAt))),
      DateTime.formatIso(runAt),
    );
    const yielded7 = yield* fake.transactionRequests;
    assert.deepStrictEqual(
      EffectArray.map(yielded7, (request) => request.drops),
      [["461.p.10002"]],
    );
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("sends the funding drop before the activate and leaves the roster legal", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-10T18:00:00Z")));
    const plans = yield* TransactionPlanService;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha", {
      team: teamFixture,
      league: reserveLeague,
      roster: reserveRoster,
      nativeAfter: reserveRoster,
    });
    const proposed = yield* plans.propose(owner, {
      team,
      proposedBy: proposer,
      moves: [
        {
          kind: "activate",
          player: "461.p.10004",
          drops: ["461.p.10002"],
          reason: "Activate the healthy reserve and drop the bench quarterback.",
        },
      ],
    });
    const move = proposed.plan.moves[0];
    if (move === undefined) {
      throw new Error("The plan carried no activate move");
    }

    const confirmed = yield* plans.confirm(owner, {
      team,
      moves: [move.move],
      key: "confirm-activate-drop",
    });
    const plan = yield* plans.plan(owner, { team });
    const state = yield* Ref.get(fake.state);

    assert.deepStrictEqual(confirmed.refusals, []);
    assert.strictEqual(confirmed.counts.executed, 1);
    const yielded8 = yield* fake.writeSequence;
    assert.deepStrictEqual(yielded8, ["transaction", "reserve_move"]);
    assert.deepStrictEqual(plan.illegal, []);
    assert.deepStrictEqual(
      optionalArrayValue(state.roster?.players, (value) =>
        EffectArray.map(value, (player) => [player.providerPlayerKey, player.slot]),
      ),
      [
        ["461.p.10003", { status: "verified", slot: "BN" }],
        ["461.p.10004", { status: "verified", slot: "BN" }],
      ],
    );
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("runs a drop and an activate group so the paperwork ends legal", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-10T18:00:00Z")));
    const plans = yield* TransactionPlanService;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha", {
      team: teamFixture,
      league: reserveLeague,
      roster: reserveRoster,
      nativeAfter: reserveRoster,
    });
    const proposed = yield* plans.propose(owner, {
      team,
      proposedBy: proposer,
      moves: [
        { kind: "activate", player: "461.p.10004", reason: "Activate the healthy reserve." },
        { kind: "drop", drops: ["461.p.10002"], reason: "Drop the bench quarterback." },
      ],
    });
    const moves = EffectArray.flatMap(proposed.plan.moves, (move) => {
      const flatMapped1 = move.group === undefined ? [] : [move];
      return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
    });
    const groups = proposed.plan.groups;

    assert.deepStrictEqual(proposed.refused, []);
    assert.strictEqual(groups.length, 1);
    assert.deepStrictEqual(
      EffectArray.map(moves, (move) => [move.kind, move.runPosition, move.validation.status]),
      [
        ["drop", 0, "current"],
        ["activate", 1, "current"],
      ],
    );
    const read = yield* plans.plan(owner, { team });
    assert.deepStrictEqual(
      optionalArrayValue(read.groups[0]?.moves, (value) =>
        EffectArray.map(
          value,
          (move) =>
            EffectOption.getOrUndefined(
              EffectArray.findFirst(read.moves, (entry) => entry.move === move),
            )?.kind,
        ),
      ),
      ["drop", "activate"],
    );

    const confirmed = yield* plans.confirm(owner, {
      team,
      moves: EffectArray.map(moves, (move) => move.move),
      key: "confirm-drop-activate-group",
    });
    const plan = yield* plans.plan(owner, { team });
    const state = yield* Ref.get(fake.state);

    assert.strictEqual(confirmed.counts.executed, 2);
    const yielded9 = yield* fake.writeSequence;
    assert.deepStrictEqual(yielded9, ["transaction", "reserve_move"]);
    assert.deepStrictEqual(plan.illegal, []);
    assert.strictEqual(plan.groups[0]?.status, "done");
    assert.deepStrictEqual(
      optionalArrayValue(state.roster?.players, (value) =>
        EffectArray.map(value, (player) => [player.providerPlayerKey, player.slot]),
      ),
      [
        ["461.p.10003", { status: "verified", slot: "BN" }],
        ["461.p.10004", { status: "verified", slot: "BN" }],
      ],
    );
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("uses the league's published week start for a weekly-lock move", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-10T18:00:00Z")));
    const plans = yield* TransactionPlanService;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha", {
      team: teamFixture,
      league: weeklyLeague,
      roster,
      nativeAfter,
    });
    yield* fake.setMatchups([weekStartMatchup(3, "2026-11-09")]);

    const proposed = yield* plans.propose(owner, {
      team,
      proposedBy: proposer,
      moves: [
        {
          kind: "drop",
          drops: ["461.p.10002"],
          reason: "Drop the bench quarterback.",
        },
      ],
    });

    assert.strictEqual(proposed.plan.moves[0]?.effectiveDate, "2026-11-09");
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("excludes disabled and paused teams but still schedules an available-flag team", () =>
  Effect.gen(function* () {
    const automation = yield* Automation;
    const fake = yield* FakeProviderWorld;
    const teams = yield* Teams;
    const database = yield* ConnectionsDatabase;
    const disabled = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    const paused = yield* seedTeam(fake, "461.l.1000.t.2", "Beta");
    const unavailableKey = "461.l.1000.t.3";
    const unavailable = yield* seedTeam(fake, unavailableKey, "Gamma", {
      team: teamFixture,
      league,
      roster: { ...roster, providerTeamKey: unavailableKey },
      nativeAfter: { ...nativeAfter, providerTeamKey: unavailableKey },
    });
    yield* refuseCustomPlanning(fake);
    yield* teams.control(owner, [
      { team: paused, action: "enable" },
      { team: unavailable, action: "enable" },
    ]);
    yield* teams.control(owner, [{ team: paused, action: "pause-today" }]);
    yield* database
      .update(providerTeams)
      .set({ availability: "unavailable" })
      .where(eq(providerTeams.id, unavailable));

    const summary = yield* automation.run(10);

    assert.strictEqual(summary.eligibleTeams, 1);
    assert.strictEqual(summary.scheduledRuns, 1);
    assert.strictEqual(summary.delivered, 1);
    const yielded10 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded10, 1);
    assert.notStrictEqual(disabled, paused);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("completes a current hockey run in a rotisserie league with no scoring weeks", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "465.l.2000.t.9", "Gamma", {
      team: hockeyTeamFixture,
      league: { ...hockeyLeague, scoringType: "roto", periodWindow: undefined },
      roster: hockeyRoster,
      nativeAfter: hockeyNativeAfter,
    });
    yield* refuseCustomPlanning(fake);
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-25T19:00:00Z")));
    const requested = yield* Schema.decodeEffect(LineupRequestInput)({
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164f9",
      teams: [{ team, period: { coverage: "current" } }],
    });

    const submitted = yield* runs.submit(owner, requested);

    assert.strictEqual(submitted.runs[0]?.status, "completed");
    assert.strictEqual(submitted.runs[0]?.outcome?.kind, "changed");
    const yielded11 = yield* fake.rosterPeriods;
    assert.deepStrictEqual(yielded11, [
      { type: "date", date: "2026-10-25" },
      { type: "date", date: "2026-10-25" },
    ]);
    const yielded12 = yield* fake.nativeTargets;
    assert.deepStrictEqual(yielded12, [{ type: "date", date: "2026-10-25" }]);
    const yielded13 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded13, 1);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("resolves the current fantasy day for a head-to-head hockey league with weeks", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "465.l.2000.t.9", "Gamma", {
      team: hockeyTeamFixture,
      league: hockeyLeague,
      roster: hockeyRoster,
      nativeAfter: hockeyNativeAfter,
    });
    yield* refuseCustomPlanning(fake);
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-25T19:00:00Z")));
    const requested = yield* Schema.decodeEffect(LineupRequestInput)({
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164fa",
      teams: [{ team, period: { coverage: "current" } }],
    });

    const submitted = yield* runs.submit(owner, requested);

    assert.strictEqual(submitted.runs[0]?.status, "completed");
    const yielded14 = yield* fake.rosterPeriods;
    assert.deepStrictEqual(yielded14, [
      { type: "date", date: "2026-10-25" },
      { type: "date", date: "2026-10-25" },
    ]);
    const yielded15 = yield* fake.nativeTargets;
    assert.deepStrictEqual(yielded15, [{ type: "date", date: "2026-10-25" }]);
    const yielded16 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded16, 1);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("blocks a current hockey run outside the declared season with the actual cause", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "465.l.2000.t.9", "Gamma", {
      team: hockeyTeamFixture,
      league: { ...hockeyLeague, periodWindow: undefined },
      roster: hockeyRoster,
      nativeAfter: hockeyNativeAfter,
    });
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2027-05-01T19:00:00Z")));
    const requested = yield* Schema.decodeEffect(LineupRequestInput)({
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164fb",
      teams: [{ team, period: { coverage: "current" } }],
    });

    const submitted = yield* runs.submit(owner, requested);

    assert.strictEqual(submitted.runs[0]?.status, "blocked");
    assert.include(submitted.runs[0]?.outcome?.summary, "outside the league's declared season");
    const yielded17 = yield* fake.rosterPeriods;
    assert.deepStrictEqual(yielded17, []);
    const yielded18 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded18, 0);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("repairs an undispatched scheduled delivery before scheduling another", () =>
  Effect.gen(function* () {
    const automation = yield* Automation;
    const repository = yield* LineupRunRepository;
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    yield* refuseCustomPlanning(fake);
    const teams = yield* Teams;
    yield* teams.control(owner, [{ team, action: "enable" }]);
    const now = yield* DateTime.now;
    const pending = yield* repository.createScheduledRuns({
      userId: owner,
      at: now,
      runs: [{ team, connectionId: (yield* teams.get(owner, team)).team.connectionId }],
    });
    assert.strictEqual(pending.runs.length, 1);

    const summary = yield* automation.run(10);
    const loaded = yield* runs.get(owner, { team });

    assert.strictEqual(summary.scheduledRuns, 0);
    assert.strictEqual(summary.delivered, 1);
    assert.strictEqual(loaded.runs[0]?.run, pending.runs[0]?.id);
    assert.strictEqual(loaded.runs[0]?.status, "completed");
    const yielded19 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded19, 1);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("recovers a queued run whose delivery was dispatched but never claimed", () =>
  Effect.gen(function* () {
    const automation = yield* Automation;
    const repository = yield* LineupRunRepository;
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    yield* refuseCustomPlanning(fake);
    const teams = yield* Teams;
    yield* teams.control(owner, [{ team, action: "enable" }]);
    const at = yield* DateTime.now;
    const queued = yield* repository.createScheduledRuns({
      userId: owner,
      at,
      runs: [{ team, connectionId: (yield* teams.get(owner, team)).team.connectionId }],
    });
    const deliveries = yield* repository.claimDeliveries(at, 10);
    yield* repository.finishDeliveries(
      EffectArray.map(deliveries, (record) => ({
        deliveryId: record.id,
        attempts: record.attempts,
        at,
        outcome: "dispatched" as const,
      })),
    );
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.addDuration(at, Duration.minutes(3))));

    const summary = yield* automation.run(10);
    const loaded = yield* runs.get(owner, { team });

    assert.strictEqual(summary.scheduledRuns, 0);
    assert.strictEqual(summary.delivered, 1);
    assert.strictEqual(loaded.runs[0]?.run, queued.runs[0]?.id);
    assert.strictEqual(loaded.runs[0]?.status, "completed");
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("rejects illegal delivery finishes without changing the stored delivery", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    const teams = yield* Teams;
    const at = yield* DateTime.now;
    const requestId = yield* Schema.decodeEffect(LineupRequestId)(
      "018f79ea-7d86-7c18-9b4a-8b4d0c9164fd",
    );
    yield* repository.createRequest({
      userId: owner,
      requestId,
      intent: '{"trigger":"manual"}',
      runs: [
        {
          team,
          connectionId: (yield* teams.get(owner, team)).team.connectionId,
          target: { coverage: "current" },
          trigger: "manual",
        },
      ],
    });
    const pending = yield* repository.loadDelivery(owner, requestId);
    assert.isDefined(pending);
    const result = yield* Effect.result(
      repository.finishDeliveries([
        { deliveryId: pending.id, attempts: pending.attempts, at, outcome: "dispatched" },
      ]),
    );
    assert.strictEqual(result._tag, "Failure");
    if (result._tag === "Failure") {
      assert.strictEqual(result.failure._tag, "lineup.persistence_failed");
    }
    const unchanged = yield* repository.loadDelivery(owner, requestId);
    assert.strictEqual(unchanged?.status, "pending");
    assert.strictEqual(unchanged?.attempts, 0);

    const [claimed] = yield* repository.claimDeliveries(at, 10);
    assert.strictEqual(claimed?.attempts, 1);
    yield* repository.finishDeliveries([
      { deliveryId: pending.id, attempts: claimed?.attempts ?? 0, at, outcome: "dispatched" },
    ]);
    const finished = yield* repository.loadDelivery(owner, requestId);
    assert.strictEqual(finished?.status, "dispatched");
    assert.isNotNull(finished?.dispatchedAt);
    const repeated = yield* Effect.result(
      repository.finishDeliveries([
        { deliveryId: pending.id, attempts: claimed?.attempts ?? 0, at, outcome: "pending" },
      ]),
    );
    assert.strictEqual(repeated._tag, "Failure");
    if (repeated._tag === "Failure") {
      assert.strictEqual(repeated.failure._tag, "lineup.persistence_failed");
    }
    assert.strictEqual((yield* repository.loadDelivery(owner, requestId))?.status, "dispatched");
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("ignores a delivery finish from a claim that was replaced", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    const teams = yield* Teams;
    const at = yield* DateTime.now;
    const requestId = yield* Schema.decodeEffect(LineupRequestId)(
      "018f79ea-7d86-7c18-9b4a-8b4d0c9164fe",
    );
    yield* repository.createRequest({
      userId: owner,
      requestId,
      intent: '{"trigger":"manual"}',
      runs: [
        {
          team,
          connectionId: (yield* teams.get(owner, team)).team.connectionId,
          target: { coverage: "current" },
          trigger: "manual",
        },
      ],
    });
    const [first] = yield* repository.claimDeliveries(at, 10);
    assert.strictEqual(first?.attempts, 1);
    const later = DateTime.addDuration(at, { minutes: 15 });
    const [second] = yield* repository.claimDeliveries(later, 10);
    assert.strictEqual(second?.attempts, 2);

    yield* repository.finishDeliveries([
      {
        deliveryId: second?.id ?? "",
        attempts: first?.attempts ?? 0,
        at: later,
        outcome: "dispatched",
      },
    ]);
    const stillDispatching = yield* repository.loadDelivery(owner, requestId);
    assert.strictEqual(stillDispatching?.status, "dispatching");
    assert.strictEqual(stillDispatching?.attempts, 2);

    yield* repository.finishDeliveries([
      {
        deliveryId: second?.id ?? "",
        attempts: second?.attempts ?? 0,
        at: later,
        outcome: "dispatched",
      },
    ]);
    assert.strictEqual((yield* repository.loadDelivery(owner, requestId))?.status, "dispatched");
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("treats a team with an in-flight manual run as busy for scheduling", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    const teams = yield* Teams;
    const at = yield* DateTime.now;
    const created = yield* repository.createRequest({
      userId: owner,
      requestId: yield* Schema.decodeEffect(LineupRequestId)(
        "018f79ea-7d86-7c18-9b4a-8b4d0c9164fc",
      ),
      intent: '{"trigger":"manual"}',
      runs: [
        {
          team,
          connectionId: (yield* teams.get(owner, team)).team.connectionId,
          trigger: "manual",
          target: { coverage: "current" },
        },
      ],
    });
    const run = Array.getUnsafe(created.runs, 0);
    const yielded20 = yield* repository.claim(run.id, at);
    assert.isTrue(Option.isSome(yielded20));

    const busy = yield* repository.scheduledTeamIds([team]);

    assert.isTrue(busy.has(team));
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("joins the run that is already waiting for a team", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const repository = yield* LineupRunRepository;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    const teams = yield* Teams;
    const at = yield* DateTime.now;
    const waiting = yield* repository.createScheduledRuns({
      userId: owner,
      at,
      runs: [{ team, connectionId: (yield* teams.get(owner, team)).team.connectionId }],
    });
    const waitingRun = Array.getUnsafe(waiting.runs, 0);

    const submitted = yield* runs.submit(owner, {
      requestId: yield* Schema.decodeEffect(LineupRequestId)(
        "018f79ea-7d86-7c18-9b4a-8b4d0c9164fd",
      ),
      teams: [{ team, period: { coverage: "current" } }],
    });

    assert.strictEqual(Array.getUnsafe(submitted.runs, 0).run, waitingRun.id);
    assert.strictEqual(submitted.delivery, "queued");
    const listed = yield* runs.get(owner, { team });
    assert.strictEqual(listed.runs.length, 1);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("starts the waiting run once the run ahead of it finishes", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const repository = yield* LineupRunRepository;
    const dispatcher = yield* LineupDispatcher;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    const teams = yield* Teams;
    const at = yield* DateTime.now;
    const first = yield* repository.createScheduledRuns({
      userId: owner,
      at,
      runs: [{ team, connectionId: (yield* teams.get(owner, team)).team.connectionId }],
    });
    const running = Array.getUnsafe(first.runs, 0);
    const initialDeliveries = yield* repository.claimDeliveries(at, 10);
    yield* repository.finishDeliveries(
      EffectArray.map(initialDeliveries, (record) => ({
        deliveryId: record.id,
        attempts: record.attempts,
        at,
        outcome: "dispatched" as const,
      })),
    );
    const claimed = yield* repository.claim(running.id, at);
    assert.isTrue(Option.isSome(claimed));

    const submitted = yield* runs.submit(owner, {
      requestId: yield* Schema.decodeEffect(LineupRequestId)(
        "018f79ea-7d86-7c18-9b4a-8b4d0c9164fe",
      ),
      teams: [{ team, period: { coverage: "current" } }],
    });
    const successor = Array.getUnsafe(submitted.runs, 0);
    assert.strictEqual(successor.status, "queued");
    const blocked = yield* repository.blockedRunIds([running.id, successor.run]);
    assert.isFalse(blocked.has(running.id));
    assert.isTrue(blocked.has(successor.run));

    const held = yield* dispatcher.dispatchPending(10);
    assert.strictEqual(held.delivered, 0);

    yield* repository.recordSkipped({
      runId: running.id,
      lease: Option.getOrThrow(claimed).lease,
      at,
      outcome: {
        kind: "skipped" as const,
        verified: false,
        reconciled: false,
        summary: "Nothing to do before the next check.",
        observedAt: at,
        changes: [],
        lockedPlayers: 0,
        editablePlayers: 1,
      },
    });
    const released = yield* dispatcher.dispatchPending(10);
    assert.strictEqual(released.delivered, 1);

    const loaded = yield* runs.get(owner, { runs: [successor.run] });
    assert.strictEqual(Array.getUnsafe(loaded.runs, 0).status, "completed");
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

it.effect("blocks a stale explicit week instead of replaying or editing a future period", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedTeam(fake, "461.l.1000.t.1", "Alpha");
    const requested = yield* Schema.decodeEffect(LineupRequestInput)({
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164f1",
      teams: [{ team, period: { coverage: "week", week: 1 } }],
    });

    const submitted = yield* runs.submit(owner, requested);

    assert.strictEqual(submitted.runs[0]?.status, "blocked");
    const yielded21 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded21, 0);
  }).pipe(layerTools.provide(AutomationTestLayer)),
);

type SeedShape = {
  readonly team: ProviderTeam;
  readonly league: ProviderLeagueSettings;
  readonly roster: ProviderRoster;
  readonly nativeAfter: ProviderRoster;
};

function seedOwnerTeams(
  fake: FakeProviderWorld["Service"],
  count: number,
): Effect.Effect<ReadonlyArray<TeamId>, never, Connections> {
  return Effect.gen(function* () {
    const connections = yield* Connections;
    yield* fake.setTeams(
      EffectArray.map(Array.range(1, count), (index) => ({
        ...teamFixture,
        providerTeamKey: `461.l.1000.t.${String(index)}`,
        name: `Team ${String(index)}`,
      })),
    );
    yield* fake.setLeague(league);
    yield* fake.setRoster(roster);
    yield* fake.setNativeAfter(nativeAfter);
    const yielded22 = yield* connections.link(owner, [
      { provider: decodeProviderKey("yahoo"), session },
    ]);
    const linked = Array.getUnsafe(yielded22, 0);
    const found = yield* connections.discoverTeams(owner, [{ id: linked.id }]);
    return EffectArray.map(found, (team) => team.id);
  }).pipe(Effect.orDie);
}

function seedTeam(
  fake: FakeProviderWorld["Service"],
  providerTeamKey: string,
  name: string,
  shape: SeedShape = { team: teamFixture, league, roster, nativeAfter },
): Effect.Effect<TeamId, never, Connections> {
  return Effect.gen(function* () {
    const connections = yield* Connections;
    yield* fake.setTeams([{ ...shape.team, providerTeamKey, name }]);
    yield* fake.setLeague(shape.league);
    yield* fake.setRoster(shape.roster);
    yield* fake.setNativeAfter(shape.nativeAfter);
    const yielded23 = yield* connections.link(owner, [
      { provider: decodeProviderKey("yahoo"), session },
    ]);
    const linked = Array.getUnsafe(yielded23, 0);
    const found = yield* connections.discoverTeams(owner, [{ id: linked.id }]);
    return Array.getUnsafe(found, 0).id;
  }).pipe(Effect.orDie);
}

let owner = decodeUserId("automation-tick-owner-1");
let ownerSerial = 0;
const session = Redacted.make("A1=test-session-cookie");
const proposer = { kind: "agent", reference: "mcp", surface: "mcp" } as const;

beforeEach(() => {
  ownerSerial += 1;
  owner = decodeUserId(`automation-tick-owner-${String(ownerSerial)}`);
});

const teamFixture: ProviderTeam = {
  provider: decodeProviderKey("yahoo"),
  providerTeamKey: "461.l.1000.t.1",
  providerLeagueKey: "461.l.1000",
  league: "nfl",
  sport: "football",
  season: 2026,
  name: "Alpha",
};

const league: ProviderLeagueSettings = {
  providerLeagueKey: "461.l.1000",
  name: "Alpha League",
  webUrl: "https://football.fantasysports.yahoo.com/f1/1000",
  season: 2026,
  periodWindow: { current: 3, start: 1, end: 17 },
  rosterCoverage: "week",
  maxGamesPlayed: undefined,
  maxInningsPitched: undefined,
  startDate: "2026-09-03",
  endDate: "2026-12-28",
  currentDate: undefined,
  teamCount: 10,
  format: "head_to_head_categories",
  scoringType: "head",
  scoringLabel: "H2H",
  weeklyDeadline: undefined,
  rosterChange: undefined,
  waiverType: "FR",
  waiverRule: "continuous",
  usesFaab: false,
  waiverDays: undefined,
  maxWeeklyAcquisitions: undefined,
  maxSeasonAcquisitions: undefined,
  tradeEndDate: undefined,
  tradeRatification: undefined,
  tradeDraftPicks: undefined,
  tradeObjectionDays: undefined,
  draftStatus: "postdraft",
  rosterPositions: [
    { position: "QB", positionType: "O", count: 1, kind: "starting", eligibility: ["QB"] },
    { position: "BN", positionType: "B", count: 1, kind: "bench", eligibility: [] },
  ],
  rosterConstraints: {
    rosterMaximum: 2,
    benchCapacity: "generic",
    startingSlotsMayStandEmpty: true,
    reserveEligibility: { kind: "published_positions" },
  },
  statCategories: [],
  statModifiers: [],
};

const weeklyLeague: ProviderLeagueSettings = {
  ...league,
  currentDate: "2026-11-10",
  weeklyDeadline: "",
  rosterChange: {
    rule: "weekly_lock",
    source: ["weekly_deadline", "edit_key"],
    detail: "The league locks roster changes to a scoring week.",
  },
};

const roster: ProviderRoster = {
  providerTeamKey: "461.l.1000.t.1",
  providerLeagueKey: "461.l.1000",
  coverage: { type: "week", week: 3 },
  players: [
    {
      providerPlayerKey: "461.p.10001",
      name: "Locked Starter",
      displayPosition: "QB",
      primaryPosition: "QB",
      positionType: "O",
      proTeamAbbreviation: undefined,
      eligiblePositions: ["QB"],
      slot: { status: "verified", slot: "QB" },
      isEditable: false,
      injuryCode: undefined,
      injuryDetail: undefined,
      byeWeek: 7,
      scheduled: true,
      startingLineup: "unconfirmed",
      undroppable: false,
      transactionTrend: {
        status: "not_published",
        reason: "Synthetic absence.",
      },
    },
    {
      providerPlayerKey: "461.p.10002",
      name: "Movable Bench",
      displayPosition: "QB",
      primaryPosition: "QB",
      positionType: "O",
      proTeamAbbreviation: undefined,
      eligiblePositions: ["QB"],
      slot: { status: "verified", slot: "BN" },
      isEditable: true,
      injuryCode: undefined,
      injuryDetail: undefined,
      byeWeek: 7,
      scheduled: true,
      startingLineup: "unconfirmed",
      undroppable: false,
      transactionTrend: {
        status: "not_published",
        reason: "Synthetic absence.",
      },
    },
  ],
};

function weekStartMatchup(week: number, weekStart: string): ProviderMatchup {
  const side = (providerTeamKey: string, name: string): ProviderTeamScore => ({
    providerTeamKey,
    name,
    points: 0,
    projectedPoints: null,
    winProbability: null,
    remainingGames: undefined,
    categoryTotals: [],
  });
  return {
    period: { week },
    home: side("461.l.1000.t.1", "Alpha"),
    away: side("461.l.1000.t.2", "Beta"),
    status: undefined,
    isPlayoffs: undefined,
    isConsolation: undefined,
    isTied: undefined,
    weekStart,
    weekEnd: undefined,
    categoryWinners: [],
  };
}

const reserveLeague: ProviderLeagueSettings = {
  ...league,
  rosterPositions: [
    { position: "QB", positionType: "O", count: 1, kind: "starting", eligibility: ["QB"] },
    { position: "BN", positionType: "B", count: 2, kind: "bench", eligibility: [] },
    { position: "IR", positionType: "R", count: 1, kind: "reserve", eligibility: ["QB"] },
  ],
  rosterConstraints: {
    ...league.rosterConstraints,
    rosterMaximum: 2,
    reserveEligibility: { kind: "injury_status" },
  },
};

const reserveRoster: ProviderRoster = {
  ...roster,
  players: [
    {
      ...Array.getUnsafe(roster.players, 0),
      providerPlayerKey: "461.p.10002",
      name: "Movable Bench",
      slot: { status: "verified", slot: "BN" },
      isEditable: true,
    },
    {
      ...Array.getUnsafe(roster.players, 1),
      providerPlayerKey: "461.p.10003",
      name: "Other Bench",
      slot: { status: "verified", slot: "BN" },
      isEditable: true,
    },
    {
      ...Array.getUnsafe(roster.players, 1),
      providerPlayerKey: "461.p.10004",
      name: "Healthy Reserve",
      slot: { status: "verified", slot: "IR" },
      isEditable: true,
    },
  ],
};

const nativeAfter: ProviderRoster = {
  ...roster,
  players: EffectArray.map(roster.players, (player, index) => ({
    ...player,
    slot: { status: "verified", slot: index === 0 ? "BN" : "QB" },
  })),
};

const hockeyTeamFixture: ProviderTeam = {
  ...teamFixture,
  providerTeamKey: "465.l.2000.t.9",
  providerLeagueKey: "465.l.2000",
  league: "nhl",
  sport: "hockey",
  name: "Gamma",
};

const hockeyLeague: ProviderLeagueSettings = {
  providerLeagueKey: "465.l.2000",
  name: "Hockey League",
  webUrl: "https://hockey.fantasysports.yahoo.com/hockey/2000",
  season: 2026,
  periodWindow: { current: 3, start: 1, end: 24 },
  rosterCoverage: "date",
  maxGamesPlayed: undefined,
  maxInningsPitched: undefined,
  startDate: "2026-10-01",
  endDate: "2027-04-10",
  currentDate: undefined,
  teamCount: 10,
  format: "head_to_head_categories",
  scoringType: "head",
  scoringLabel: "H2H",
  weeklyDeadline: "daily",
  rosterChange: undefined,
  waiverType: "FR",
  waiverRule: "continuous",
  usesFaab: false,
  waiverDays: undefined,
  maxWeeklyAcquisitions: undefined,
  maxSeasonAcquisitions: undefined,
  tradeEndDate: undefined,
  tradeRatification: undefined,
  tradeDraftPicks: undefined,
  tradeObjectionDays: undefined,
  draftStatus: "postdraft",
  rosterPositions: [
    { position: "C", positionType: "P", count: 2, kind: "starting", eligibility: ["C"] },
    { position: "BN", positionType: "B", count: 2, kind: "bench", eligibility: [] },
  ],
  rosterConstraints: {
    rosterMaximum: 4,
    benchCapacity: "generic",
    startingSlotsMayStandEmpty: true,
    reserveEligibility: { kind: "published_positions" },
  },
  statCategories: [],
  statModifiers: [],
};

const hockeyRoster: ProviderRoster = {
  providerTeamKey: "465.l.2000.t.9",
  providerLeagueKey: "465.l.2000",
  coverage: { type: "date", date: "2026-10-25" },
  players: [
    {
      providerPlayerKey: "465.p.90001",
      name: "Locked Center",
      displayPosition: "C",
      primaryPosition: "C",
      positionType: "P",
      proTeamAbbreviation: undefined,
      eligiblePositions: ["C"],
      slot: { status: "verified", slot: "C" },
      isEditable: false,
      injuryCode: undefined,
      injuryDetail: undefined,
      byeWeek: null,
      scheduled: true,
      startingLineup: "unconfirmed",
      undroppable: false,
      transactionTrend: {
        status: "not_published",
        reason: "Synthetic absence.",
      },
    },
    {
      providerPlayerKey: "465.p.90002",
      name: "Movable Bench",
      displayPosition: "C",
      primaryPosition: "C",
      positionType: "P",
      proTeamAbbreviation: undefined,
      eligiblePositions: ["C"],
      slot: { status: "verified", slot: "BN" },
      isEditable: true,
      injuryCode: undefined,
      injuryDetail: undefined,
      byeWeek: null,
      scheduled: true,
      startingLineup: "unconfirmed",
      undroppable: false,
      transactionTrend: {
        status: "not_published",
        reason: "Synthetic absence.",
      },
    },
  ],
};

const hockeyNativeAfter: ProviderRoster = {
  ...hockeyRoster,
  players: EffectArray.map(hockeyRoster.players, (player, index) => ({
    ...player,
    slot: { status: "verified", slot: index === 0 ? "BN" : "C" },
  })),
};

const EncryptionTestLayer = ConnectionCredentialEncryption.forKey(
  ConnectionEncryptionKey.fromBytes({
    bytes: new TextEncoder().encode("abcdefghijklmnopqrstuvwxyz012345"),
    keyVersion: 1,
  }),
).pipe(Layer.provide(NodeCrypto.layer));

const databaseUrl = Option.getOrUndefined(
  Effect.runSync(Config.option(Config.String("DATABASE_URL"))),
);
const DatabaseLayer =
  databaseUrl === undefined
    ? ConnectionsDatabaseTest.pipe(Layer.orDie)
    : ConnectionsDatabase.layer.pipe(
        Layer.provide(PostgresLive),
        Layer.provide(
          DatabaseConnection.fromConnectionString({
            connectionString: () => databaseUrl,
            prepareStatements: true,
          }),
        ),
        Layer.orDie,
      );
const ConnectionRepositoryTest = ConnectionRepository.layer.pipe(Layer.provide(DatabaseLayer));
const QueryRepositoryTest = QueryRepository.layer.pipe(Layer.provide(ConnectionRepositoryTest));
const LineupRepositoryTest = LineupRunRepository.layer.pipe(Layer.provide(DatabaseLayer));
const WorkerTest = LineupWorkerLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(QueryRepositoryTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(ScheduleGateTest),
);
const DeliveryTest = LineupDeliveryLocal.pipe(Layer.provide(WorkerTest));
const DispatcherTest = LineupDispatcherLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(DeliveryTest),
);
const RunsTest = LineupRunsLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(QueryRepositoryTest),
  Layer.provide(DispatcherTest),
);
const ConnectionsTest = ConnectionsLive.pipe(
  Layer.provide(ConnectionRepositoryTest),
  Layer.provide(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
);
const TeamRepositoryTest = TeamRepository.layer.pipe(Layer.provide(DatabaseLayer));
const TeamsTest = TeamsLive.pipe(
  Layer.provide(TeamRepositoryTest),
  Layer.provide(LineupRepositoryTest),
  Layer.provide(ConnectionsTest),
);
const RetentionTest = RetentionSweepLive.pipe(
  Layer.provide(DatabaseLayer),
  Layer.provide(
    Layer.succeed(AccountRetention)({
      run: () => Effect.succeed({ sessions: 0, verifications: 0, consents: 0, registrations: 0 }),
    }),
  ),
);
const CredentialRepositoryTest = ConnectionCredentialRepository.layer.pipe(
  Layer.provide(DatabaseLayer),
);
const CredentialCensusTest = CredentialKeyCensusLive.pipe(
  Layer.provide(CredentialRepositoryTest),
  Layer.provide(EncryptionTestLayer),
);
const PlanRepositoryTest = TransactionPlanRepository.layer.pipe(Layer.provide(DatabaseLayer));
const QueryTokensTest = QueryTokens.fromSecret("automation-query-token-secret-at-least-32-chars");
const PlanFactsTest = TransactionPlanFactsLive.pipe(
  Layer.provide(QueryRepositoryTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(ProviderFakeTest),
);
const PlanWritesTest = TransactionPlanWritesLive.pipe(
  Layer.provide(QueryRepositoryTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(ProviderFakeTest),
);
const PlansTest = TransactionPlanServiceLive.pipe(
  Layer.provide(PlanRepositoryTest),
  Layer.provide(PlanFactsTest),
  Layer.provide(PlanWritesTest),
  Layer.provide(QueryTokensTest),
  Layer.provide(NodeCrypto.layer),
);
const AutomationTest = AutomationLive.pipe(
  Layer.provide(TeamRepositoryTest),
  Layer.provide(LineupRepositoryTest),
  Layer.provide(DispatcherTest),
  Layer.provide(RetentionTest),
  Layer.provide(CredentialCensusTest),
  Layer.provide(PlansTest),
);
const AutomationTestLayer = Layer.mergeAll(
  AutomationTest,
  PlansTest,
  QueryTokensTest,
  TeamsTest,
  TeamRepositoryTest,
  RunsTest,
  ConnectionsTest,
  RetentionTest,
  LineupRepositoryTest,
  DispatcherTest,
).pipe(
  Layer.provideMerge(DatabaseLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(NodeCrypto.layer),
  Layer.orDie,
);

it.effect("isolates failed automation stages so retention and key census still run", () => {
  let retentionRan = false;
  const SpyRetentionLayer = Layer.effect(
    RetentionSweep,
    Effect.gen(function* () {
      const inner = yield* RetentionSweep;
      return {
        run: (limit, at) =>
          Effect.sync(() => {
            retentionRan = true;
          }).pipe(Effect.andThen(inner.run(limit, at))),
      };
    }),
  ).pipe(Layer.provide(RetentionTest));

  const FailingPlansLayer = Layer.effect(
    TransactionPlanService,
    Effect.gen(function* () {
      const inner = yield* TransactionPlanService;
      return {
        ...inner,
        runDue: () =>
          Effect.fail(
            TransactionPlanPersistenceFailed.make({
              cause: new Error("Simulated due plan outage"),
            }),
          ),
      };
    }),
  ).pipe(Layer.provide(PlansTest));

  const IsolatedAutomationTest = AutomationLive.pipe(
    Layer.provide(TeamRepositoryTest),
    Layer.provide(LineupRepositoryTest),
    Layer.provide(DispatcherTest),
    Layer.provide(SpyRetentionLayer),
    Layer.provide(CredentialCensusTest),
    Layer.provide(FailingPlansLayer),
    Layer.provideMerge(DatabaseLayer),
    Layer.provideMerge(ProviderFakeTest),
    Layer.provide(EncryptionTestLayer),
    Layer.provide(NodeCrypto.layer),
    Layer.orDie,
  );

  return Effect.gen(function* () {
    const automation = yield* Automation;
    const summary = yield* automation.run(10);

    assert.isTrue(retentionRan);
    assert.deepStrictEqual(summary.failedStages, ["plans"]);
    assert.strictEqual(summary.credentialKeys.currentKeyVersion, 1);
  }).pipe(layerTools.provide(IsolatedAutomationTest));
});
