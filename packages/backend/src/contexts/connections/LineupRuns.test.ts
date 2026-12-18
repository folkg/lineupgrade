import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { assert, beforeEach, it } from "@effect/vitest";
import { decodeUserId } from "@lineupgrade/backend/auth/User";
import { and, eq } from "drizzle-orm";
import {
  Array,
  Config,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schema,
  DateTime,
  Array as EffectArray,
  Option as EffectOption,
  Order as EffectOrder,
} from "effect";
import { TestClock } from "effect/testing";

import { decodeProviderKey } from "#contexts/connections/ProviderKey.ts";
import { DatabaseConnection } from "#database/DatabaseConnection.ts";
import { PostgresLive } from "#database/internal/PostgresLive.ts";
import { makeTelemetryTest } from "#runtime/internal/TelemetryTest.ts";

import type { ConnectionId } from "./Connection.ts";
import { providerSessionReconnectDetail } from "./Connection.ts";
import { Connections } from "./Connections.ts";
import { ConnectionCredentialEncryption } from "./internal/ConnectionCredentialEncryption.ts";
import { ConnectionEncryptionKey } from "./internal/ConnectionEncryptionKey.ts";
import { ConnectionRepository } from "./internal/ConnectionRepository.ts";
import { ConnectionsDatabase } from "./internal/ConnectionsDatabase.ts";
import { ConnectionsDatabaseTest } from "./internal/ConnectionsDatabaseTest.ts";
import { ConnectionsLive } from "./internal/ConnectionsLive.ts";
import { providerCredentials, providerTeams } from "./internal/ConnectionTables.ts";
import { LineupDeliveryLocal } from "./internal/LineupDeliveryLocal.ts";
import { LineupDispatcherLive } from "./internal/LineupDispatcherLive.ts";
import { LineupRunRepository } from "./internal/LineupRunRepository.ts";
import { LineupRunsLive } from "./internal/LineupRunsLive.ts";
import {
  lineupDeliveries,
  lineupRunDiagnostics,
  lineupRunAttempts,
  lineupRuns,
  lineupTeamLeases,
  lineupWriteIntents,
} from "./internal/LineupRunTables.ts";
import type { LineupRunRecord } from "./internal/LineupRunTables.ts";
import { LineupObservation, LineupRunState } from "./internal/LineupRunWorkflow.ts";
import { LineupWorkerLive } from "./internal/LineupWorkerLive.ts";
import {
  FakeProviderWorld,
  ProviderFakeTest,
  refuseCustomPlanning,
} from "./internal/ProviderFakeTest.ts";
import { QueryRepository } from "./internal/QueryRepository.ts";
import { ScheduleGateTest } from "./internal/ScheduleGateTest.ts";
import { TeamAutomationState } from "./internal/TeamAutomationWorkflow.ts";
import { LineupRequestConflict, LineupRequestInput, LineupRunNotFound } from "./LineupRun.ts";
import { LineupRuns } from "./LineupRuns.ts";
import { LineupDispatcher, LineupWorker } from "./LineupWork.ts";
import { ProviderResponseInvalid } from "./Provider.ts";
import type {
  ProviderAvailabilityTier,
  ProviderLeagueSettings,
  ProviderRoster,
  ProviderTeam,
} from "./Provider.ts";
import { ScheduleGate } from "./ScheduleGate.ts";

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

const lineupgradeUlid = /^[0-9A-HJKMNP-TV-Z]{26}$/u;

it.effect(
  "creates one durable run per team, falls back to the native action, and verifies it",
  () =>
    Effect.gen(function* () {
      const runs = yield* LineupRuns;
      const fake = yield* FakeProviderWorld;
      const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
      yield* refuseCustomPlanning(fake);

      const submitted = yield* runs.submit(owner, lineupRequest(team.id, requestId));

      assert.strictEqual(submitted.delivery, "queued");
      assert.strictEqual(submitted.runs.length, 1);
      assert.isTrue(lineupgradeUlid.test(Array.getUnsafe(submitted.runs, 0).run));
      assert.strictEqual(submitted.runs[0]?.status, "completed");
      assert.strictEqual(submitted.runs[0]?.implementation, "custom_policy");
      assert.strictEqual(submitted.runs[0]?.implementationVersion, "custom-policy/2");
      assert.strictEqual(submitted.runs[0]?.outcome?.kind, "changed");
      assert.strictEqual(submitted.runs[0]?.outcome?.verified, true);
      assert.strictEqual(submitted.runs[0]?.outcome?.reconciled, false);
      assert.strictEqual(submitted.runs[0]?.outcome?.implementation, "provider_native");
      assert.strictEqual(submitted.runs[0]?.outcome?.provenance?.kind, "refused");
      assert.strictEqual(submitted.runs[0]?.outcome?.lockedPlayers, 1);
      assert.strictEqual(submitted.runs[0]?.outcome?.editablePlayers, 1);
      const yielded1 = yield* fake.nativeCallCount;
      assert.strictEqual(yielded1, 1);
      const yielded2 = yield* fake.explicitCallCount;
      assert.strictEqual(yielded2, 0);

      const replay = yield* runs.submit(owner, lineupRequest(team.id, requestId));
      assert.deepStrictEqual(
        EffectArray.map(replay.runs, (run) => run.run),
        EffectArray.map(submitted.runs, (run) => run.run),
      );
      const yielded3 = yield* fake.nativeCallCount;
      assert.strictEqual(yielded3, 1);

      const conflict = yield* Effect.flip(
        runs.submit(owner, lineupRequest(team.id, requestId, { coverage: "week", week: 4 })),
      );
      assert.instanceOf(conflict, LineupRequestConflict);

      const listed = yield* runs.get(owner, { request: requestId });
      assert.strictEqual(listed.status, "ok");
      assert.strictEqual(listed.runs.length, 1);
      assert.strictEqual(listed.page.complete, true);

      const foreign = yield* Effect.flip(
        runs.get(other, { runs: EffectArray.map(submitted.runs, (run) => run.run) }),
      );
      assert.instanceOf(foreign, LineupRunNotFound);
    }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("emits one run span carrying the run, request, team and verified outcome", () => {
  const telemetry = makeTelemetryTest();

  return Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const record = yield* loadRun(repository, runId);
    const spans = telemetry.read().spans;
    const runSpan = EffectOption.getOrUndefined(
      EffectArray.findFirst(spans, (span) => span.name === "LineupWorker.run"),
    );
    const deliverySpan = EffectOption.getOrUndefined(
      EffectArray.findFirst(spans, (span) => span.name === "LineupWorker.deliver"),
    );

    assert.isDefined(runSpan);
    assert.isDefined(deliverySpan);
    assert.strictEqual(runSpan.parentSpanId, deliverySpan.spanId);
    assert.strictEqual(stringAttribute(runSpan, "lineup.run"), runId);
    assert.strictEqual(stringAttribute(runSpan, "lineup.request"), record.requestId);
    assert.strictEqual(stringAttribute(runSpan, "team.id"), team.id);
    assert.strictEqual(stringAttribute(runSpan, "app.outcome"), "success");
    assert.strictEqual(stringAttribute(runSpan, "lineup.outcome"), "changed");

    const providerSpan = EffectOption.getOrUndefined(
      EffectArray.findFirst(spans, (span) => span.name === "FakeProvider.readRoster"),
    );
    assert.isDefined(providerSpan);
    assert.strictEqual(providerSpan.parentSpanId, runSpan.spanId);
  }).pipe(Effect.provide(Layer.merge(LineupTestLayer, telemetry.layer)));
});

it.effect("links a domain request to the run spans it created", () => {
  const telemetry = makeTelemetryTest();

  return Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);

    const submitted = yield* runs.submit(owner, lineupRequest(team.id, requestId));

    const spans = telemetry.read().spans;
    const submitSpan = EffectOption.getOrUndefined(
      EffectArray.findFirst(spans, (span) => span.name === "LineupRuns.submit"),
    );
    const runSpan = EffectOption.getOrUndefined(
      EffectArray.findFirst(spans, (span) => span.name === "LineupWorker.run"),
    );

    assert.isDefined(submitSpan);
    assert.isDefined(runSpan);
    assert.strictEqual(stringAttribute(submitSpan, "lineup.request"), requestId);
    assert.strictEqual(stringAttribute(runSpan, "lineup.request"), requestId);
    assert.strictEqual(stringAttribute(runSpan, "lineup.run"), submitted.runs[0]?.run);
  }).pipe(Effect.provide(Layer.merge(LineupTestLayer, telemetry.layer)));
});

it.effect("marks a failed run span so failed and uncertain runs can be alerted", () => {
  const telemetry = makeTelemetryTest();

  return Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* refuseCustomPlanning(fake);
    yield* fake.setNativeAction("reject");
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const runSpan = EffectOption.getOrUndefined(
      EffectArray.findFirst(telemetry.read().spans, (span) => span.name === "LineupWorker.run"),
    );

    assert.isDefined(runSpan);
    assert.strictEqual(stringAttribute(runSpan, "app.outcome"), "failure");
    assert.strictEqual(stringAttribute(runSpan, "lineup.outcome"), "failed");
    assert.strictEqual(stringAttribute(runSpan, "lineup.failure_reason"), "provider_rejected");
  }).pipe(Effect.provide(Layer.merge(LineupTestLayer, telemetry.layer)));
});

function stringAttribute(
  span:
    | { readonly attributes: ReadonlyArray<{ readonly key: string; readonly value: unknown }> }
    | undefined,
  key: string,
): string | undefined {
  const value = optionalArrayValue(span?.attributes, (value) =>
    EffectOption.getOrUndefined(EffectArray.findFirst(value, (attribute) => attribute.key === key)),
  )?.value;
  return isStringValue(value) ? value.stringValue : undefined;
}

function isStringValue(value: unknown): value is { readonly stringValue: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "stringValue" in value &&
    typeof value.stringValue === "string"
  );
}

it.effect("reconciles a lost provider response only when readback proves the change", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* refuseCustomPlanning(fake);
    yield* fake.setNativeAction("lost_response");

    const submitted = yield* runs.submit(owner, lineupRequest(team.id, requestId));

    assert.strictEqual(submitted.runs[0]?.status, "completed");
    assert.strictEqual(submitted.runs[0]?.outcome?.kind, "changed");
    assert.strictEqual(submitted.runs[0]?.outcome?.verified, true);
    assert.strictEqual(submitted.runs[0]?.outcome?.reconciled, true);
    const yielded4 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded4, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("keeps a lost response uncertain when readback does not prove a change", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* refuseCustomPlanning(fake);
    yield* fake.setNativeAction("lost_response");
    yield* fake.setNativeAfter(undefined);

    const submitted = yield* runs.submit(owner, lineupRequest(team.id, requestId));
    const run = submitted.runs[0];
    assert.strictEqual(run?.status, "uncertain");
    assert.strictEqual(run?.outcome?.kind, "uncertain");
    assert.strictEqual(run?.outcome?.verified, false);
    const yielded5 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded5, 1);
    if (run === undefined) {
      return;
    }

    yield* worker.deliver([run.run]);
    const yielded6 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded6, 1);
    const after = yield* runs.get(owner, { runs: [run.run] });
    assert.strictEqual(after.runs[0]?.status, "uncertain");
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("reports a definitive provider rejection as failed, never completed", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* refuseCustomPlanning(fake);
    yield* fake.setNativeAction("reject");

    const submitted = yield* runs.submit(owner, lineupRequest(team.id, requestId));

    assert.strictEqual(submitted.runs[0]?.status, "failed");
    assert.strictEqual(submitted.runs[0]?.outcome?.kind, "failed");
    assert.strictEqual(submitted.runs[0]?.outcome?.verified, false);
    const yielded7 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded7, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("applies and verifies changed explicit assignments", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "completed");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "changed");
    assert.strictEqual(run.state.outcome.verified, true);
    assert.strictEqual(run.state.outcome.reconciled, false);
    assert.strictEqual(run.state.outcome.implementation, "custom_policy");
    assert.strictEqual(run.state.outcome.provenance?.kind, "planned");
    assert.strictEqual(run.state.outcome.changes.length, 2);
    const yielded8 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded8, 1);
    const yielded9 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded9, 0);
    const requests = yield* fake.explicitRequests;
    assert.strictEqual(requests[0]?.length, 2);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("writes a reserve transit instead of blocking the team", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* fake.setLeague(reserveLeague);
    yield* fake.setRoster(reserveRoster);
    yield* fake.setPlayerScores(reserveScores);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "completed");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "changed");
    assert.strictEqual(run.state.outcome.verified, true);
    const requests = yield* fake.explicitRequests;
    const yielded10 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded10, 1);
    assert.deepStrictEqual(
      optionalArrayValue(
        optionalArrayValue(requests[0], (value) =>
          EffectArray.map(value, (assignment) => assignment.slot),
        ),
        (value) => EffectArray.sort(value, EffectOrder.String),
      ),
      ["IR", "QB"],
    );
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("leaves a reserve player in place and writes only the rest of the lineup", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* fake.setLeague(parkedLeague);
    yield* fake.setRoster(parkedRoster);
    yield* fake.setPlayerScores(parkedScores);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "completed");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "changed");
    assert.deepStrictEqual(run.state.outcome.leftInPlace, [
      {
        name: "Healthy Skater",
        slot: "IR",
        reason:
          "The league no longer lists them as eligible for this reserve slot, so the plan leaves them there.",
      },
    ]);
    const requests = yield* fake.explicitRequests;
    const yielded11 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded11, 1);
    assert.deepStrictEqual(
      optionalArrayValue(requests[0], (value) =>
        EffectArray.map(value, (assignment) => assignment.providerPlayerKey),
      ),
      ["461.p.20002", "461.p.20003"],
    );
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("reports your league's own words when it refuses the lineup and never retries", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* fake.setLeague(parkedLeague);
    yield* fake.setRoster(parkedRoster);
    yield* fake.setPlayerScores(parkedScores);
    yield* fake.setExplicitAction("reject", "There is no room on the roster.");
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "failed");
    assert.strictEqual(run.state._tag, "Failed");
    if (run.state._tag !== "Failed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "failed");
    assert.match(run.state.outcome.summary, /There is no room on the roster\./u);
    assert.deepStrictEqual(
      optionalArrayValue(run.state.outcome.leftInPlace, (value) =>
        EffectArray.map(value, (player) => player.name),
      ),
      ["Healthy Skater"],
    );
    const yielded12 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded12, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("never writes a player whose slot is unverified and does not mismatch on readback", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* fake.setLeague(customLeague);
    yield* fake.setRoster({
      ...customRoster,
      players: [
        customPlayer("461.p.20001", "QB One", "QB", "QB"),
        customPlayer("461.p.20002", "RB One", "RB", "RB"),
        {
          ...customPlayer("461.p.20003", "RB Two", "RB", "BN"),
          slot: {
            status: "unverified",
            rawValue: "",
            reason: "Synthetic unverified slot.",
          },
        },
        customPlayer("461.p.20004", "QB Two", "QB", "BN"),
      ],
    });
    yield* fake.setPlayerScores([
      { providerPlayerKey: "461.p.20001", score: 1, availability: "will-play" },
      { providerPlayerKey: "461.p.20002", score: 5, availability: "will-play" },
      { providerPlayerKey: "461.p.20003", score: 30, availability: "will-play" },
      { providerPlayerKey: "461.p.20004", score: 10, availability: "will-play" },
    ]);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "completed");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "changed");
    assert.strictEqual(run.state.outcome.verified, true);
    assert.deepStrictEqual(
      EffectArray.map(run.state.outcome.changes, (change) => [change.name, change.from, change.to]),
      [
        ["QB One", "QB", "BN"],
        ["QB Two", "BN", "QB"],
      ],
    );
    const requests = yield* fake.explicitRequests;
    assert.deepStrictEqual(
      optionalArrayValue(
        optionalArrayValue(requests[0], (value) =>
          EffectArray.map(value, (assignment) => assignment.providerPlayerKey),
        ),
        (value) => EffectArray.sort(value, EffectOrder.String),
      ),
      ["461.p.20001", "461.p.20004"],
    );
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("benches a player once a games-limited position's projection fills it", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* fake.setLeague(capacityLeague);
    yield* fake.setRoster(capacityRoster);
    yield* fake.setPlayerScores(capacityScores);
    yield* fake.setGamesPlayed([{ position: "QB", played: 100, max: 162, projected: 165 }]);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "completed");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "changed");
    assert.deepStrictEqual(
      EffectArray.map(run.state.outcome.changes, (change) => [change.name, change.from, change.to]),
      [["QB Two", "QB", "BN"]],
    );
    const requests = yield* fake.explicitRequests;
    assert.deepStrictEqual(requests[0], [{ providerPlayerKey: "461.p.20002", slot: "BN" }]);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("records each player's scheduled and starting-lineup facts in the run observation", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const database = yield* ConnectionsDatabase;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setRoster({
      ...customRoster,
      players: EffectArray.map(customRoster.players, (player) =>
        player.providerPlayerKey === "461.p.20003"
          ? { ...player, scheduled: false }
          : player.providerPlayerKey === "461.p.20004"
            ? { ...player, startingLineup: "confirmed-not-starting" }
            : player,
      ),
    });
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const rows = yield* database
      .select({ data: lineupRunDiagnostics.data })
      .from(lineupRunDiagnostics)
      .where(
        and(eq(lineupRunDiagnostics.runId, runId), eq(lineupRunDiagnostics.kind, "observation")),
      )
      .limit(1);
    const stored = rows[0];
    assert.isDefined(stored);
    const observation = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(LineupObservation))(
      stored.data,
    );

    assert.deepStrictEqual(
      EffectArray.map(observation.players, (player) => [
        player.name,
        player.scheduled,
        player.startingLineup,
      ]),
      [
        ["QB One", true, "unconfirmed"],
        ["RB One", true, "unconfirmed"],
        ["RB Two", false, "unconfirmed"],
        ["QB Two", true, "confirmed-not-starting"],
      ],
    );
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("fails loudly when the response stops matching the decoder", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.failLeague(
      ProviderResponseInvalid.make({ operation: "read_league", field: "league.stat_modifiers" }),
    );
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "failed");
    assert.strictEqual(run.state._tag, "Failed");
    if (run.state._tag !== "Failed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "failed");
    assert.match(
      run.state.outcome.summary,
      /in a shape Lineupgrade could not read \(read_league at league.stat_modifiers\)/u,
    );
    const yielded13 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded13, 0);
    const yielded14 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded14, 0);
    yield* worker.deliver([runId]);
    const yielded15 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded15, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("reports exactly which explicit assignments differed after acceptance", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setExplicitAfter(customRoster);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "failed");
    assert.strictEqual(run.state._tag, "Failed");
    if (run.state._tag !== "Failed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "failed");
    assert.strictEqual(run.state.outcome.verified, true);
    assert.strictEqual(run.state.outcome.differences?.length, 2);
    assert.strictEqual(run.state.outcome.implementation, "custom_policy");
    const yielded16 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded16, 1);
    yield* worker.deliver([runId]);
    const yielded17 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded17, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("reports unplanned readback changes as a mismatch after acceptance", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setExplicitAfter(explicitWithExtraEdit);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "failed");
    assert.strictEqual(run.state._tag, "Failed");
    if (run.state._tag !== "Failed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "failed");
    assert.strictEqual(run.state.outcome.verified, true);
    assert.strictEqual(run.state.outcome.differences?.length, 2);
    assert.deepStrictEqual(
      optionalArrayValue(run.state.outcome.differences, (value) =>
        EffectArray.map(value, (difference) => difference.expected),
      ),
      ["QB", "BN"],
    );
    assert.strictEqual(run.state.outcome.implementation, "custom_policy");
    const yielded18 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded18, 1);
    yield* worker.deliver([runId]);
    const yielded19 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded19, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("fails an invalid explicit assignment request without retrying", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setExplicitAction("invalid");
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "failed");
    assert.strictEqual(run.state._tag, "Failed");
    if (run.state._tag !== "Failed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "failed");
    assert.strictEqual(run.state.outcome.verified, false);
    assert.strictEqual(run.state.outcome.implementation, "custom_policy");
    assert.strictEqual(run.state.outcome.provenance?.kind, "planned");
    const yielded20 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded20, 1);
    yield* worker.deliver([runId]);
    const yielded21 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded21, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("uses the recorded acceptance when verification resumes", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);
    const completed = yield* loadRun(repository, runId);
    assert.strictEqual(completed.status, "completed");
    assert.strictEqual(completed.state._tag, "Completed");
    if (completed.state._tag !== "Completed") {
      return;
    }

    const database = yield* ConnectionsDatabase;
    const intents = yield* database
      .select({ id: lineupWriteIntents.id, attempt: lineupWriteIntents.attempt })
      .from(lineupWriteIntents)
      .where(eq(lineupWriteIntents.runId, runId))
      .limit(1);
    const intent = intents[0];
    assert.isDefined(intent);
    const state = yield* Schema.encodeEffect(Schema.toCodecJson(LineupRunState))({
      _tag: "Verifying",
      team: completed.state.team,
      target: completed.state.target,
      trigger: completed.state.trigger,
      implementation: completed.state.implementation,
      implementationVersion: completed.state.implementationVersion,
      updatedAt: completed.state.updatedAt,
      lease: { token: "018f79ea-7d86-4c18-9b4a-ffffffffffff", generation: 1 },
      attempt: completed.attempts,
      writeIntent: { id: intent.id, attempt: intent.attempt, status: "accepted" },
      providerResponse: "accepted",
    });
    yield* database
      .update(lineupRuns)
      .set({ state, status: "verifying" })
      .where(eq(lineupRuns.id, runId));
    yield* database
      .update(lineupTeamLeases)
      .set({ expiresAt: DateTime.toDateUtc(DateTime.makeUnsafe("1969-12-31T23:59:00Z")) })
      .where(eq(lineupTeamLeases.runId, runId));
    yield* database
      .update(lineupWriteIntents)
      .set({ status: "accepted" })
      .where(eq(lineupWriteIntents.id, intent.id));
    yield* fake.setRoster(customRoster);

    yield* worker.deliver([runId]);

    const resumed = yield* loadRun(repository, runId);
    assert.strictEqual(resumed.status, "failed");
    assert.strictEqual(resumed.state._tag, "Failed");
    if (resumed.state._tag !== "Failed") {
      return;
    }
    assert.strictEqual(resumed.state.outcome.verified, true);
    assert.strictEqual(resumed.state.outcome.differences?.length, 2);
    assert.strictEqual(resumed.state.writeIntent?.status, "verified_mismatch");
    const [updatedIntent] = yield* database
      .select({ status: lineupWriteIntents.status })
      .from(lineupWriteIntents)
      .where(eq(lineupWriteIntents.id, intent.id));
    assert.strictEqual(updatedIntent?.status, resumed.state.writeIntent?.status);
    const yielded22 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded22, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("reconciles a lost explicit response when the readback matches the plan", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setExplicitAction("lost_response");
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "completed");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "changed");
    assert.strictEqual(run.state.outcome.verified, true);
    assert.strictEqual(run.state.outcome.reconciled, true);
    const yielded23 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded23, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect(
  "keeps a lost explicit response uncertain when the lineup changed away from the plan",
  () =>
    Effect.gen(function* () {
      const repository = yield* LineupRunRepository;
      const worker = yield* LineupWorker;
      const fake = yield* FakeProviderWorld;
      const team = yield* seedCustom(fake);
      yield* fake.setExplicitAction("lost_response");
      yield* fake.setExplicitAfter(humanEditedRoster);
      const runId = yield* createQueuedRun(repository, team);

      yield* worker.deliver([runId]);

      const run = yield* loadRun(repository, runId);
      assert.strictEqual(run.status, "uncertain");
      assert.strictEqual(run.state._tag, "Uncertain");
      if (run.state._tag !== "Uncertain") {
        return;
      }
      assert.strictEqual(run.state.outcome.kind, "uncertain");
      assert.strictEqual(run.state.outcome.differences?.length, 4);
      const yielded24 = yield* fake.explicitCallCount;
      assert.strictEqual(yielded24, 1);
      yield* worker.deliver([runId]);
      const yielded25 = yield* fake.explicitCallCount;
      assert.strictEqual(yielded25, 1);
    }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("retries a lost explicit response only when the readback is unchanged", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setExplicitAction("lost_response");
    yield* fake.setExplicitAfter(customRoster);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "retry-wait");
    assert.strictEqual(run.state._tag, "RetryWait");
    if (run.state._tag !== "RetryWait") {
      return;
    }
    assert.strictEqual(run.state.reason, "provider_outcome_unknown");
    const yielded26 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded26, 1);
    yield* worker.deliver([runId]);
    const yielded27 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded27, 1);

    const database = yield* ConnectionsDatabase;
    const stored = yield* database
      .select({ state: lineupRuns.state })
      .from(lineupRuns)
      .where(eq(lineupRuns.id, runId))
      .limit(1);
    const row = stored[0];
    assert.isDefined(row);
    const retryWait = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(LineupRunState))(
      row.state,
    );
    if (retryWait._tag !== "RetryWait") {
      return;
    }
    const state = yield* Schema.encodeEffect(Schema.toCodecJson(LineupRunState))({
      ...retryWait,
      retryAt: DateTime.makeUnsafe("1969-12-31T23:59:00Z"),
    });
    yield* database.update(lineupRuns).set({ state }).where(eq(lineupRuns.id, runId));
    yield* database
      .update(lineupTeamLeases)
      .set({ expiresAt: DateTime.toDateUtc(DateTime.makeUnsafe("1969-12-31T23:59:00Z")) })
      .where(eq(lineupTeamLeases.runId, runId));
    yield* fake.setExplicitAction("accept");
    yield* fake.setExplicitAfter(undefined);

    yield* worker.deliver([runId]);

    const yielded28 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded28, 2);
    const retried = yield* loadRun(repository, runId);
    assert.strictEqual(retried.status, "completed");
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("plans a manual run from your league's declared scores", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);

    const submitted = yield* runs.submit(owner, lineupRequest(team.id, requestId));

    assert.strictEqual(submitted.runs[0]?.status, "completed");
    assert.strictEqual(submitted.runs[0]?.implementation, "custom_policy");
    assert.strictEqual(submitted.runs[0]?.outcome?.implementation, "custom_policy");
    assert.strictEqual(submitted.runs[0]?.outcome?.provenance?.kind, "planned");
    assert.strictEqual(submitted.runs[0]?.outcome?.provenance?.label, "fake/declared-score");
    assert.strictEqual(submitted.runs[0]?.outcome?.changes.length, 2);
    const yielded29 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded29, 1);
    const yielded30 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded30, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("falls back to the native action when the planner reports a structural refusal", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* refuseCustomPlanning(fake);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "completed");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "changed");
    assert.strictEqual(run.state.outcome.implementation, "provider_native");
    assert.strictEqual(run.state.outcome.provenance?.kind, "refused");
    if (run.state.outcome.provenance?.kind !== "refused") {
      return;
    }
    assert.match(run.state.outcome.provenance.detail, /publishes no score/u);
    const yielded31 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded31, 1);
    const yielded32 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded32, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("blocks a run when the planner reports a transient refusal", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setPlanRefusal({
      refusal: "transient",
      provenance: "fake/no-observed-period",
      detail:
        "No completed scoring period is available to value the roster, so the custom planner cannot plan a lineup.",
    });
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "blocked");
    assert.strictEqual(run.state._tag, "Blocked");
    if (run.state._tag !== "Blocked") {
      return;
    }
    assert.strictEqual(run.state.outcome.kind, "blocked");
    assert.strictEqual(run.state.outcome.implementation, "custom_policy");
    assert.strictEqual(run.state.outcome.provenance?.kind, "refused");
    if (run.state.outcome.provenance?.kind !== "refused") {
      return;
    }
    assert.match(run.state.outcome.provenance.detail, /No completed scoring period/u);
    const yielded33 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded33, 0);
    const yielded34 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded34, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("runs a queued intent on the active implementation after the cutover", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const database = yield* ConnectionsDatabase;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    const runId = yield* createQueuedRun(repository, team);
    yield* setStoredImplementation(database, runId, "provider_native");

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.implementation, "custom_policy");
    assert.strictEqual(run.implementationVersion, "custom-policy/2");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.implementation, "custom_policy");
    assert.strictEqual(run.state.outcome.implementation, "custom_policy");
    const yielded35 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded35, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect(
  "reconciles an in-flight attempt instead of re-planning it under the active implementation",
  () =>
    Effect.gen(function* () {
      const repository = yield* LineupRunRepository;
      const database = yield* ConnectionsDatabase;
      const worker = yield* LineupWorker;
      const fake = yield* FakeProviderWorld;
      const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
      yield* refuseCustomPlanning(fake);
      const runId = yield* createQueuedRun(repository, team);
      yield* worker.deliver([runId]);

      const intents = yield* database
        .select({ id: lineupWriteIntents.id, attempt: lineupWriteIntents.attempt })
        .from(lineupWriteIntents)
        .where(eq(lineupWriteIntents.runId, runId))
        .limit(1);
      const intent = intents[0];
      assert.isDefined(intent);
      const completed = yield* loadRun(repository, runId);
      const state = yield* Schema.encodeEffect(Schema.toCodecJson(LineupRunState))({
        _tag: "RetryWait",
        team: completed.teamId,
        target: completed.target,
        trigger: completed.trigger,
        implementation: "provider_native",
        implementationVersion: "provider-native/1",
        updatedAt: DateTime.makeUnsafe("2026-10-25T12:00:00Z"),
        attempt: completed.attempts,
        reason: "provider_outcome_unknown",
        detail: "Your league response was lost before the native action was verified.",
        retryAt: DateTime.makeUnsafe("1969-12-31T23:59:00Z"),
        writeIntent: { id: intent.id, attempt: intent.attempt, status: "unknown" },
      });
      yield* database
        .update(lineupRuns)
        .set({
          state,
          status: "retry-wait",
          implementation: "provider_native",
          implementationVersion: "provider-native/1",
        })
        .where(eq(lineupRuns.id, runId));
      yield* database
        .update(lineupTeamLeases)
        .set({ expiresAt: DateTime.toDateUtc(DateTime.makeUnsafe("1969-12-31T23:59:00Z")) })
        .where(eq(lineupTeamLeases.runId, runId));

      yield* database
        .update(lineupWriteIntents)
        .set({ status: "unknown" })
        .where(eq(lineupWriteIntents.id, intent.id));
      yield* worker.deliver([runId]);

      const reconciled = yield* loadRun(repository, runId);
      assert.strictEqual(reconciled.implementation, "provider_native");
      assert.strictEqual(reconciled.status, "completed");
      assert.strictEqual(reconciled.state._tag, "Completed");
      if (reconciled.state._tag !== "Completed") {
        return;
      }
      assert.strictEqual(reconciled.state.outcome.implementation, "provider_native");
      assert.strictEqual(reconciled.state.outcome.reconciled, true);
      assert.strictEqual(reconciled.state.writeIntent?.status, "verified_changed");
      assert.strictEqual(reconciled.state.writeIntent?.attempt, intent.attempt);
      assert.isAbove(reconciled.attempts, intent.attempt);
      const [updatedIntent] = yield* database
        .select({ status: lineupWriteIntents.status, leaseToken: lineupWriteIntents.leaseToken })
        .from(lineupWriteIntents)
        .where(eq(lineupWriteIntents.id, intent.id));
      assert.strictEqual(updatedIntent?.status, reconciled.state.writeIntent?.status);
      const attempts = yield* database
        .select({ leaseToken: lineupRunAttempts.leaseToken })
        .from(lineupRunAttempts)
        .where(eq(lineupRunAttempts.runId, runId));
      assert.isTrue(
        EffectArray.some(attempts, (attempt) => attempt.leaseToken !== updatedIntent?.leaseToken),
      );
      const yielded36 = yield* fake.nativeCallCount;
      assert.strictEqual(yielded36, 1);
      const yielded37 = yield* fake.explicitCallCount;
      assert.strictEqual(yielded37, 0);
    }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("replans from a fresh read instead of writing a stale explicit plan", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setRosterAfterNextRead(humanEditedRoster);
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "completed");
    assert.strictEqual(run.state._tag, "Completed");
    if (run.state._tag !== "Completed") {
      return;
    }
    assert.strictEqual(run.state.outcome.implementation, "custom_policy");
    assert.strictEqual(run.state.outcome.provenance?.kind, "planned");
    assert.include(run.state.outcome.summary, "roster changed before the write");
    const requests = yield* fake.explicitRequests;
    assert.strictEqual(requests[0]?.length, 4);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("blocks an explicit write when the roster membership changed", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setRosterAfterNextRead({
      ...customRoster,
      players: [...customRoster.players, customPlayer("461.p.20005", "TE One", "TE", "BN")],
    });
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "blocked");
    const yielded38 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded38, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("blocks an explicit write when the roster period changed", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setRosterAfterNextRead({
      ...customRoster,
      coverage: { type: "week", week: 4 },
    });
    const runId = yield* createQueuedRun(repository, team);

    yield* worker.deliver([runId]);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "blocked");
    const yielded39 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded39, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("blocks an explicit write when the scoring week changes during planning", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    const gate = yield* fake.blockRosterRead;
    const runId = yield* createQueuedRun(repository, team);

    const fiber = yield* Effect.forkChild(worker.deliver([runId]));
    yield* Deferred.await(gate.started);
    yield* fake.setLeague({
      ...customLeague,
      periodWindow: { current: 4, start: 1, end: 17 },
    });
    yield* Deferred.succeed(gate.release, undefined);
    yield* Fiber.join(fiber);

    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "blocked");
    const yielded40 = yield* fake.explicitCallCount;
    assert.strictEqual(yielded40, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("lets a manual run bypass pause and enrollment after observation", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const database = yield* ConnectionsDatabase;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* refuseCustomPlanning(fake);
    const gate = yield* fake.blockRosterRead;

    const fiber = yield* Effect.forkChild(runs.submit(owner, lineupRequest(team.id, requestId)));
    yield* Deferred.await(gate.started);
    yield* database
      .update(providerTeams)
      .set({
        automationState: yield* Schema.encodeEffect(Schema.toCodecJson(TeamAutomationState))({
          _tag: "PausedUntilFantasyDayEnd",
          changedAt: DateTime.makeUnsafe("2026-10-25T12:00:00Z"),
          pausedAt: DateTime.makeUnsafe("2026-10-25T12:00:00Z"),
          resumesAt: DateTime.makeUnsafe("2026-10-26T07:00:00Z"),
          timeZone: "America/Los_Angeles",
          fantasyDay: "2026-10-25",
          fantasyDayVersion: "yahoo-pacific-midnight/1",
        }),
        automationStatus: "paused-until-fantasy-day-end",
      })
      .where(and(eq(providerTeams.userId, owner), eq(providerTeams.id, team.id)));
    yield* Deferred.succeed(gate.release, undefined);
    const submitted = yield* Fiber.join(fiber);

    assert.strictEqual(submitted.runs[0]?.status, "completed");
    assert.strictEqual(submitted.runs[0]?.outcome?.kind, "changed");
    const yielded41 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded41, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("blocks when the connection credential generation changes after observation", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const database = yield* ConnectionsDatabase;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    const gate = yield* fake.blockRosterRead;

    const fiber = yield* Effect.forkChild(runs.submit(owner, lineupRequest(team.id, requestId)));
    yield* Deferred.await(gate.started);
    yield* database
      .update(providerCredentials)
      .set({ generation: 2 })
      .where(
        and(
          eq(providerCredentials.userId, owner),
          eq(providerCredentials.connectionId, team.connectionId),
        ),
      );
    yield* Deferred.succeed(gate.release, undefined);
    const submitted = yield* Fiber.join(fiber);

    assert.strictEqual(submitted.runs[0]?.status, "blocked");
    const yielded42 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded42, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("blocks when the connection is disconnected after observation", () =>
  Effect.gen(function* () {
    const runs = yield* LineupRuns;
    const connections = yield* Connections;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    const gate = yield* fake.blockRosterRead;

    const fiber = yield* Effect.forkChild(runs.submit(owner, lineupRequest(team.id, requestId)));
    yield* Deferred.await(gate.started);
    yield* connections.disconnect(owner, [{ id: team.connectionId }]);
    yield* Deferred.succeed(gate.release, undefined);
    const submitted = yield* Fiber.join(fiber);

    assert.strictEqual(submitted.runs[0]?.status, "blocked");
    const yielded43 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded43, 0);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("serializes duplicate workers and does not replay a completed team", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* refuseCustomPlanning(fake);
    const created = yield* repository.createRequest({
      userId: owner,
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a4",
      intent: "duplicate-workers",
      runs: [
        {
          team: team.id,
          connectionId: team.connectionId,
          target: { coverage: "week", week: 3 },
          trigger: "manual",
        },
      ],
    });
    const runId = created.runs[0]?.id;
    if (runId === undefined) {
      return;
    }
    const gate = yield* fake.blockRosterRead;

    const first = yield* Effect.forkChild(worker.deliver([runId]));
    yield* Deferred.await(gate.started);
    const second = yield* Effect.forkChild(worker.deliver([runId]));
    yield* Deferred.succeed(gate.release, undefined);
    yield* Fiber.join(first);
    yield* Fiber.join(second);

    const yielded44 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded44, 1);
    yield* worker.deliver([runId]);
    const yielded45 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded45, 1);
    const loaded = yield* repository.loadRuns(owner, { runs: [runId], limit: 1 });
    assert.strictEqual(loaded.runs[0]?.status, "completed");
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("keeps a partial multi-team batch honest and never replays a completed team", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    yield* refuseCustomPlanning(fake);
    const seeded = yield* seed(fake, [
      teamFixture("461.l.1000.t.1", "Alpha"),
      teamFixture("461.l.1000.t.2", "Beta"),
    ]);
    const [first, second] = seeded;
    if (first === undefined || second === undefined) {
      return;
    }
    const created = yield* repository.createRequest({
      userId: owner,
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a5",
      intent: "partial-batch",
      runs: [
        {
          team: first.id,
          connectionId: first.connectionId,
          target: { coverage: "week", week: 3 },
          trigger: "manual",
        },
        {
          team: second.id,
          connectionId: second.connectionId,
          target: { coverage: "week", week: 99 },
          trigger: "manual",
        },
      ],
    });

    yield* worker.deliver(EffectArray.map(created.runs, (run) => run.id));

    const yielded46 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded46, 1);
    const loaded = yield* repository.loadRuns(owner, {
      request: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a5",
      limit: 10,
    });
    const statusByTeam = new Map(EffectArray.map(loaded.runs, (run) => [run.teamId, run.status]));
    assert.strictEqual(statusByTeam.get(first.id), "completed");
    assert.strictEqual(statusByTeam.get(second.id), "blocked");
    yield* worker.deliver(EffectArray.map(created.runs, (run) => run.id));
    const yielded47 = yield* fake.nativeCallCount;
    assert.strictEqual(yielded47, 1);
  }).pipe(Effect.provide(LineupTestLayer)),
);

function setStoredImplementation(
  database: ConnectionsDatabase["Service"],
  runId: import("./LineupRun.ts").LineupRunId,
  implementation: "provider_native" | "custom_policy",
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const rows = yield* database
      .select({ state: lineupRuns.state })
      .from(lineupRuns)
      .where(eq(lineupRuns.id, runId))
      .limit(1);
    const row = rows[0];
    if (row === undefined) {
      return yield* Effect.die(new Error("The queued run could not be loaded"));
    }
    const stored = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(LineupRunState))(row.state);
    const implementationVersion =
      implementation === "custom_policy" ? "custom-policy/2" : "provider-native/1";
    const state = yield* Schema.encodeEffect(Schema.toCodecJson(LineupRunState))({
      ...stored,
      implementation,
      implementationVersion,
    });
    yield* database
      .update(lineupRuns)
      .set({ state, implementation, implementationVersion })
      .where(eq(lineupRuns.id, runId));
  }).pipe(Effect.orDie);
}

function createQueuedRun(
  repository: LineupRunRepository["Service"],
  team: { readonly id: import("./FantasyTeam.ts").TeamId; readonly connectionId: ConnectionId },
): Effect.Effect<import("./LineupRun.ts").LineupRunId> {
  return Effect.gen(function* () {
    const created = yield* repository.createRequest({
      userId: owner,
      requestId: testRequestId(),
      intent: "custom-policy",
      runs: [
        {
          team: team.id,
          connectionId: team.connectionId,
          target: { coverage: "week", week: 3 },
          trigger: "manual",
        },
      ],
    });
    const runId = created.runs[0]?.id;
    if (runId === undefined) {
      return yield* Effect.die(new Error("The custom run was not created"));
    }
    return runId;
  }).pipe(Effect.orDie);
}

function loadRun(
  repository: LineupRunRepository["Service"],
  runId: import("./LineupRun.ts").LineupRunId,
): Effect.Effect<LineupRunRecord> {
  return repository.loadRuns(owner, { runs: [runId], limit: 1 }).pipe(
    Effect.map((loaded) => {
      const run = loaded.runs[0];
      if (run === undefined) {
        throw new Error("The created run could not be loaded");
      }
      return run;
    }),
    Effect.orDie,
  );
}

function seedCustom(
  fake: FakeProviderWorld["Service"],
): Effect.Effect<
  { readonly id: import("./FantasyTeam.ts").TeamId; readonly connectionId: ConnectionId },
  never,
  Connections
> {
  return Effect.gen(function* () {
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* fake.setLeague(customLeague);
    yield* fake.setRoster(customRoster);
    yield* fake.setPlayerScores(customScores);
    return team;
  });
}

function customPlayer(
  providerPlayerKey: string,
  name: string,
  position: string,
  slot: string,
): ProviderRoster["players"][number] {
  return {
    providerPlayerKey,
    name,
    displayPosition: position,
    primaryPosition: position,
    positionType: "O",
    proTeamAbbreviation: undefined,
    eligiblePositions: [position],
    slot: { status: "verified", slot },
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
  };
}

const customLeague: ProviderLeagueSettings = {
  providerLeagueKey: "461.l.1000",
  name: "Custom League",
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
  format: "head_to_head_points",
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
    { position: "RB", positionType: "O", count: 1, kind: "starting", eligibility: ["RB"] },
    { position: "BN", positionType: "B", count: 2, kind: "bench", eligibility: [] },
  ],
  rosterConstraints: {
    rosterMaximum: 4,
    benchCapacity: "generic",
    startingSlotsMayStandEmpty: true,
    reserveEligibility: { kind: "published_positions" },
  },
  statCategories: [
    {
      statId: 4,
      name: "Yards",
      displayName: "Yards",
      abbreviation: "Yds",
      group: "",
      enabled: true,
      displayOnly: false,
      positionTypes: [],
    },
  ],
  statModifiers: [{ statId: 4, points: "1" }],
};

const customRoster: ProviderRoster = {
  providerTeamKey: "461.l.1000.t.1",
  providerLeagueKey: "461.l.1000",
  coverage: { type: "week", week: 3 },
  players: [
    customPlayer("461.p.20001", "QB One", "QB", "QB"),
    customPlayer("461.p.20002", "RB One", "RB", "RB"),
    customPlayer("461.p.20003", "RB Two", "RB", "BN"),
    customPlayer("461.p.20004", "QB Two", "QB", "BN"),
  ],
};

type TestScore = {
  readonly providerPlayerKey: string;
  readonly score: number | null;
  readonly availability: ProviderAvailabilityTier;
};

const customScores: ReadonlyArray<TestScore> = [
  { providerPlayerKey: "461.p.20001", score: 10, availability: "will-play" },
  { providerPlayerKey: "461.p.20002", score: 5, availability: "will-play" },
  { providerPlayerKey: "461.p.20003", score: 15, availability: "will-play" },
  { providerPlayerKey: "461.p.20004", score: 1, availability: "will-play" },
];

const reserveLeague: ProviderLeagueSettings = {
  ...customLeague,
  rosterPositions: [
    { position: "QB", positionType: "O", count: 1, kind: "starting", eligibility: ["QB"] },
    { position: "IR", positionType: "I", count: 1, kind: "reserve", eligibility: ["IR"] },
    { position: "BN", positionType: "B", count: 1, kind: "bench", eligibility: [] },
  ],
  rosterConstraints: {
    rosterMaximum: 2,
    benchCapacity: "generic",
    startingSlotsMayStandEmpty: true,
    reserveEligibility: { kind: "published_positions" },
  },
};

const reserveRoster: ProviderRoster = {
  ...customRoster,
  players: [
    {
      ...customPlayer("461.p.20001", "QB Hurt", "QB", "QB"),
      eligiblePositions: ["QB", "IR"],
      injuryCode: "O",
    },
    {
      ...customPlayer("461.p.20002", "QB Parked", "QB", "IR"),
      eligiblePositions: ["QB", "IR"],
    },
    customPlayer("461.p.20003", "QB Bench", "QB", "BN"),
  ],
};

const reserveScores: ReadonlyArray<TestScore> = [
  { providerPlayerKey: "461.p.20001", score: 20, availability: "will-not-play" },
  { providerPlayerKey: "461.p.20002", score: 30, availability: "will-play" },
  { providerPlayerKey: "461.p.20003", score: 5, availability: "will-play" },
];

const parkedLeague: ProviderLeagueSettings = {
  ...customLeague,
  rosterPositions: [
    { position: "QB", positionType: "O", count: 1, kind: "starting", eligibility: ["QB"] },
    { position: "RB", positionType: "O", count: 1, kind: "starting", eligibility: ["RB"] },
    { position: "BN", positionType: "B", count: 1, kind: "bench", eligibility: [] },
    { position: "IR", positionType: "I", count: 1, kind: "reserve", eligibility: ["IR"] },
  ],
  rosterConstraints: {
    rosterMaximum: 3,
    benchCapacity: "generic",
    startingSlotsMayStandEmpty: true,
    reserveEligibility: { kind: "published_positions" },
  },
};

const parkedRoster: ProviderRoster = {
  ...customRoster,
  players: [
    customPlayer("461.p.20001", "Healthy Skater", "QB", "IR"),
    customPlayer("461.p.20002", "Starting Runner", "RB", "RB"),
    customPlayer("461.p.20003", "Bench Runner", "RB", "BN"),
    customPlayer("461.p.20004", "Bench Passer", "QB", "QB"),
  ],
};

const parkedScores: ReadonlyArray<TestScore> = [
  { providerPlayerKey: "461.p.20001", score: 9000, availability: "will-play" },
  { providerPlayerKey: "461.p.20002", score: 500, availability: "will-play" },
  { providerPlayerKey: "461.p.20003", score: 800, availability: "will-play" },
  { providerPlayerKey: "461.p.20004", score: 100, availability: "will-play" },
];

const capacityLeague: ProviderLeagueSettings = {
  ...customLeague,
  rosterPositions: [
    { position: "QB", positionType: "O", count: 2, kind: "starting", eligibility: ["QB"] },
    { position: "BN", positionType: "B", count: 3, kind: "bench", eligibility: [] },
  ],
  rosterConstraints: {
    rosterMaximum: 5,
    benchCapacity: "generic",
    startingSlotsMayStandEmpty: true,
    reserveEligibility: { kind: "published_positions" },
  },
};

const capacityRoster: ProviderRoster = {
  ...customRoster,
  players: [
    customPlayer("461.p.20001", "QB One", "QB", "QB"),
    customPlayer("461.p.20002", "QB Two", "QB", "QB"),
    customPlayer("461.p.20003", "QB Three", "QB", "BN"),
    customPlayer("461.p.20004", "QB Four", "QB", "BN"),
  ],
};

const capacityScores: ReadonlyArray<TestScore> = [
  { providerPlayerKey: "461.p.20001", score: 10, availability: "will-play" },
  { providerPlayerKey: "461.p.20002", score: 5, availability: "will-play" },
  { providerPlayerKey: "461.p.20003", score: 3, availability: "will-play" },
  { providerPlayerKey: "461.p.20004", score: 1, availability: "will-play" },
];

const humanEditedRoster: ProviderRoster = {
  ...customRoster,
  players: [
    customPlayer("461.p.20001", "QB One", "QB", "BN"),
    customPlayer("461.p.20002", "RB One", "RB", "RB"),
    customPlayer("461.p.20003", "RB Two", "RB", "BN"),
    customPlayer("461.p.20004", "QB Two", "QB", "QB"),
  ],
};

const explicitWithExtraEdit: ProviderRoster = {
  ...customRoster,
  players: [
    customPlayer("461.p.20001", "QB One", "QB", "BN"),
    customPlayer("461.p.20002", "RB One", "RB", "BN"),
    customPlayer("461.p.20003", "RB Two", "RB", "RB"),
    customPlayer("461.p.20004", "QB Two", "QB", "QB"),
  ],
};

function testRequestId(): string {
  requestSerial += 1;
  return `018f79ea-7d86-4c18-9b4a-${String(requestSerial).padStart(12, "0")}`;
}

it.effect("records a skipped outcome and its reason for a scheduled run", () =>
  Effect.gen(function* () {
    const fake = yield* FakeProviderWorld;
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    const at = yield* DateTime.now;
    const created = yield* repository.createScheduledRuns({
      userId: owner,
      at,
      runs: [{ team: team.id, connectionId: team.connectionId }],
    });
    const runId = Array.getUnsafe(created.runs, 0).id;

    yield* worker.deliver([runId]);

    const loaded = yield* repository.loadRuns(owner, { runs: [runId], limit: 1 });
    const run = Array.getUnsafe(loaded.runs, 0);
    assert.strictEqual(run.state._tag, "Skipped");
    assert.strictEqual(
      run.state._tag === "Skipped" ? run.state.outcome.kind : undefined,
      "skipped",
    );
    assert.strictEqual(
      run.state._tag === "Skipped" ? run.state.outcome.summary : undefined,
      "No games before the next scheduled check.",
    );
    const outcome = run.state._tag === "Skipped" ? run.state.outcome : undefined;
    assert.strictEqual(
      outcome?.nextTickAt === undefined ? undefined : DateTime.formatIso(outcome.nextTickAt),
      "2026-11-02T13:00:00.000Z",
    );
    assert.strictEqual(
      outcome?.nextGameAt === undefined ? undefined : DateTime.formatIso(outcome.nextGameAt),
      "2026-11-05T23:30:00.000Z",
    );
  }).pipe(Effect.provide(SkippingLayer)),
);

it.effect("refuses a delivery on a known-dead connection before its first provider read", () =>
  Effect.gen(function* () {
    const fake = yield* FakeProviderWorld;
    const worker = yield* LineupWorker;
    const repository = yield* LineupRunRepository;
    const connections = yield* Connections;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    const runId = yield* createQueuedRun(repository, team);

    yield* fake.rejectSession(true);
    yield* Effect.flip(connections.discoverTeams(owner, [{ id: team.connectionId }]));
    yield* fake.rejectSession(false);

    const before = yield* fake.providerReads;
    const report = yield* worker.deliver([runId]);

    assert.strictEqual((yield* fake.providerReads) - before, 0);
    assert.deepStrictEqual(report.stopped, []);
    const run = yield* loadRun(repository, runId);
    assert.strictEqual(run.status, "blocked");
    assert.strictEqual(run.state._tag, "Blocked");
    if (run.state._tag !== "Blocked") {
      return;
    }
    assert.strictEqual(run.state.outcome.summary, `Not started: ${providerSessionReconnectDetail}`);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect(
  "stops a connection at its first session rejection and leaves another connection alone",
  () =>
    Effect.gen(function* () {
      const fake = yield* FakeProviderWorld;
      const worker = yield* LineupWorker;
      const repository = yield* LineupRunRepository;
      const connections = yield* Connections;
      yield* refuseCustomPlanning(fake);
      yield* fake.setTeamRoster("461.l.1000.t.2", {
        ...roster,
        providerTeamKey: "461.l.1000.t.2",
      });

      const deadSession = "A1=dead-session-cookie";
      const first = yield* seedConnection(
        fake,
        [teamFixture("461.l.1000.t.1", "Alpha"), teamFixture("461.l.1000.t.2", "Beta")],
        deadSession,
      );
      const second = yield* seedConnection(
        fake,
        [teamFixture("461.l.1000.t.3", "Gamma")],
        "A1=healthy-session-cookie",
      );
      const firstTeam = first.teams[0];
      const secondTeamOnSameConnection = first.teams[1];
      const healthyTeam = second.teams[0];
      yield* fake.setRoster({ ...roster, providerTeamKey: "461.l.1000.t.3" });
      yield* fake.setNativeAfter({ ...nativeAfter, providerTeamKey: "461.l.1000.t.3" });
      if (
        firstTeam === undefined ||
        secondTeamOnSameConnection === undefined ||
        healthyTeam === undefined
      ) {
        assert.fail("the seeded connections did not discover their teams");
        return;
      }
      const failingRun = yield* createQueuedRun(repository, firstTeam);
      const refusedRun = yield* createQueuedRun(repository, secondTeamOnSameConnection);
      const healthyRun = yield* createQueuedRun(repository, healthyTeam);

      yield* fake.rejectSessionFor([deadSession]);
      const report = yield* worker.deliver([failingRun, refusedRun, healthyRun]);

      assert.deepStrictEqual(report.stopped, [
        { connectionId: first.connectionId, detail: providerSessionReconnectDetail },
      ]);
      const failed = yield* loadRun(repository, failingRun);
      assert.strictEqual(failed.status, "failed");
      const refused = yield* loadRun(repository, refusedRun);
      assert.strictEqual(refused.status, "blocked");
      if (refused.state._tag !== "Blocked") {
        return;
      }
      assert.strictEqual(
        refused.state.outcome.summary,
        `Not started: ${providerSessionReconnectDetail}`,
      );
      const healthy = yield* loadRun(repository, healthyRun);
      assert.strictEqual(healthy.status, "completed");

      const listed = yield* connections.list(owner);
      const dead = EffectOption.getOrUndefined(
        EffectArray.findFirst(listed, (row) => row.id === first.connectionId),
      );
      const alive = EffectOption.getOrUndefined(
        EffectArray.findFirst(listed, (row) => row.id === second.connectionId),
      );
      assert.strictEqual(dead?.status, "reconnect-required");
      assert.strictEqual(dead?.session.usable, false);
      assert.strictEqual(dead?.session.action, "reconnect-provider-connection");
      assert.strictEqual(alive?.status, "ready");
      assert.strictEqual(alive?.session.usable, true);
    }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("counts the four provider reads one ordinary check makes", () =>
  Effect.gen(function* () {
    const fake = yield* FakeProviderWorld;
    const runs = yield* LineupRuns;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    const before = yield* fake.providerReads;
    yield* runs.submit(owner, lineupRequest(team.id, requestId));
    const reads = (yield* fake.providerReads) - before;
    assert.strictEqual(reads, 4);
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("lets a manual set_lineup bypass the schedule gate", () =>
  Effect.gen(function* () {
    const fake = yield* FakeProviderWorld;
    const runs = yield* LineupRuns;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    yield* refuseCustomPlanning(fake);

    const submitted = yield* runs.submit(owner, lineupRequest(team.id, requestId));
    assert.strictEqual(submitted.runs.length, 1);
    assert.notStrictEqual(Array.getUnsafe(submitted.runs, 0).status, "skipped");
  }).pipe(Effect.provide(SkippingRunsLayer)),
);

it.effect(
  "dispatches the requested delivery directly instead of grabbing an older pending delivery",
  () =>
    Effect.gen(function* () {
      const fake = yield* FakeProviderWorld;
      const repository = yield* LineupRunRepository;
      const runs = yield* LineupRuns;
      const database = yield* ConnectionsDatabase;
      yield* refuseCustomPlanning(fake);
      yield* fake.setTeamRoster("461.l.1000.t.2", {
        ...roster,
        providerTeamKey: "461.l.1000.t.2",
      });
      const seeded = yield* seed(fake, [
        teamFixture("461.l.1000.t.1", "Alpha"),
        teamFixture("461.l.1000.t.2", "Beta"),
      ]);
      const teamB = Array.getUnsafe(seeded, 0);
      const teamA = Array.getUnsafe(seeded, 1);
      const olderRequest = yield* Schema.decodeEffect(LineupRequestInput.fields.requestId)(
        testRequestId(),
      );
      const newerRequest = testRequestId();
      yield* repository.createRequest({
        userId: owner,
        requestId: olderRequest,
        intent: "manual",
        runs: [
          {
            team: teamA.id,
            connectionId: teamA.connectionId,
            target: { coverage: "week", week: 3 },
            trigger: "manual",
          },
        ],
      });

      const submitted = yield* runs.submit(owner, lineupRequest(teamB.id, newerRequest));

      assert.strictEqual(submitted.delivery, "queued");
      assert.strictEqual(Array.getUnsafe(submitted.runs, 0).status, "completed");
      const olderDeliveryRows = yield* database
        .select()
        .from(lineupDeliveries)
        .where(
          and(eq(lineupDeliveries.userId, owner), eq(lineupDeliveries.requestId, olderRequest)),
        );
      assert.strictEqual(olderDeliveryRows[0]?.status, "pending");
      assert.strictEqual(olderDeliveryRows[0]?.attempts, 0);
    }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect(
  "reconciles an uncertain run once its lease expires even while the lease row exists",
  () =>
    Effect.gen(function* () {
      const fake = yield* FakeProviderWorld;
      const repository = yield* LineupRunRepository;
      const dispatcher = yield* LineupDispatcher;
      const runs = yield* LineupRuns;
      const database = yield* ConnectionsDatabase;
      const team = yield* seedCustom(fake);
      yield* fake.setExplicitAction("lost_response");
      yield* fake.setExplicitAfter(humanEditedRoster);
      const req = testRequestId();

      const submitted = yield* runs.submit(
        owner,
        lineupRequest(team.id, req, { coverage: "current" }),
      );
      const runId = Array.getUnsafe(submitted.runs, 0).run;
      assert.strictEqual((yield* loadRun(repository, runId)).status, "uncertain");

      const now = yield* DateTime.now;
      assert.strictEqual((yield* repository.staleRequests(now, 10)).length, 0);

      yield* database
        .update(lineupTeamLeases)
        .set({ expiresAt: DateTime.toDateUtc(DateTime.makeUnsafe("1969-12-31T23:59:00Z")) })
        .where(eq(lineupTeamLeases.runId, runId));

      const stale = yield* repository.staleRequests(now, 10);
      assert.strictEqual(stale.length, 1);

      yield* fake.setRoster({
        ...customRoster,
        players: [
          customPlayer("461.p.20001", "QB One", "QB", "QB"),
          customPlayer("461.p.20002", "RB One", "RB", "BN"),
          customPlayer("461.p.20003", "RB Two", "RB", "RB"),
          customPlayer("461.p.20004", "QB Two", "QB", "BN"),
        ],
      });
      const repaired = yield* dispatcher.repair(10);
      assert.isAbove(repaired.delivered, 0);
      assert.strictEqual((yield* loadRun(repository, runId)).status, "completed");
    }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("serializes concurrent first claims atomically without a prior lease row", () =>
  Effect.gen(function* () {
    const fake = yield* FakeProviderWorld;
    const repository = yield* LineupRunRepository;
    const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
    const runId = yield* createQueuedRun(repository, team);
    const now = yield* DateTime.now;

    const results = yield* Effect.all(
      [repository.claim(runId, now), repository.claim(runId, now)],
      { concurrency: 2 },
    );

    const winners = EffectArray.filter(results, Option.isSome);
    assert.strictEqual(winners.length, 1);
    const winner = Array.getUnsafe(winners, 0).value;
    assert.strictEqual(winner.lease.generation, 1);
    const later = DateTime.addDuration(now, 11 * 60_000);
    const reclaimed = yield* repository.claim(runId, later);
    assert.isTrue(Option.isSome(reclaimed));
    if (Option.isSome(reclaimed)) {
      assert.strictEqual(reclaimed.value.lease.generation, 2);
    }
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect("backs off retries exponentially and fails permanently at the retry limit", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const worker = yield* LineupWorker;
    const fake = yield* FakeProviderWorld;
    const team = yield* seedCustom(fake);
    yield* fake.setExplicitAction("lost_response");
    yield* fake.setExplicitAfter(customRoster);
    const baseMillis = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-02T12:00:00.000Z"));
    yield* TestClock.setTime(baseMillis);
    const runId = yield* createQueuedRun(repository, team);

    const expectedDelays = [30_000, 60_000, 120_000, 240_000];
    for (const delay of expectedDelays) {
      yield* worker.deliver([runId]);
      const currentNow = yield* DateTime.now;
      const run = yield* loadRun(repository, runId);
      assert.strictEqual(run.status, "retry-wait");
      if (run.state._tag !== "RetryWait") {
        assert.fail("Expected RetryWait state");
        return;
      }
      assert.strictEqual(
        DateTime.toEpochMillis(run.state.retryAt) - DateTime.toEpochMillis(currentNow),
        delay,
      );
      yield* TestClock.adjust(delay);
    }

    yield* worker.deliver([runId]);
    const finalRun = yield* loadRun(repository, runId);
    assert.strictEqual(finalRun.status, "failed");
    assert.strictEqual(finalRun.state._tag, "Failed");
    if (finalRun.state._tag === "Failed") {
      assert.include(finalRun.state.outcome.summary, "Maximum retry attempts exceeded.");
    }
  }).pipe(Effect.provide(LineupTestLayer)),
);

it.effect(
  "records uncertain instead of rejecting when refusing a run with an in-flight write on a disconnected connection",
  () =>
    Effect.gen(function* () {
      const worker = yield* LineupWorker;
      const repository = yield* LineupRunRepository;
      const connections = yield* Connections;
      const fake = yield* FakeProviderWorld;
      const team = yield* seedOne(fake, teamFixture("461.l.1000.t.1", "Alpha"));
      const now = yield* DateTime.now;
      const created = yield* repository.createRequest({
        userId: owner,
        requestId: lineupRequest(team.id, requestId).requestId,
        intent: "refuse-in-flight",
        runs: [
          {
            team: team.id,
            connectionId: team.connectionId,
            target: { coverage: "week", week: 3 },
            trigger: "manual",
          },
        ],
      });
      const run = Array.getUnsafe(created.runs, 0);
      const claimed = yield* repository.claim(run.id, now);
      if (Option.isNone(claimed)) {
        assert.fail("Expected run to be claimed");
      }
      const observation: LineupObservation = {
        target: { coverage: "week", week: 3 },
        players: [],
        lockedPlayers: 0,
        editablePlayers: 0,
      };
      yield* repository.recordObservation({
        runId: run.id,
        lease: claimed.value.lease,
        observation,
        at: now,
      });
      const plan = {
        _tag: "native_action" as const,
        target: { coverage: "week" as const, week: 3 },
        connectionGeneration: 1,
        lockedPlayers: 0,
        editablePlayers: 0,
      };
      yield* repository.recordPlan({
        runId: run.id,
        lease: claimed.value.lease,
        plan,
        at: now,
      });
      const started = yield* repository.beginApply({
        runId: run.id,
        lease: claimed.value.lease,
        plan,
        before: [],
        at: now,
      });
      assert.strictEqual(started.status, "started");

      yield* connections.disconnect(owner, [{ id: team.connectionId }]);
      yield* TestClock.adjust("11 minutes");

      const report = yield* worker.deliver([run.id]);
      const loaded = yield* repository.loadRuns(owner, { runs: [run.id], limit: 1 });
      const finalRun = Array.getUnsafe(loaded.runs, 0);

      assert.deepStrictEqual(report.stopped, []);
      assert.strictEqual(finalRun.state._tag, "Uncertain");
    }).pipe(Effect.provide(LineupTestLayer)),
);

function lineupRequest(
  team: import("./FantasyTeam.ts").TeamId,
  requestId: string,
  period: import("./LineupRun.ts").LineupTargetPeriod = { coverage: "week", week: 3 },
): LineupRequestInput {
  return Effect.runSync(
    Schema.decodeEffect(LineupRequestInput)({
      requestId,
      teams: [{ team, period }],
    }),
  );
}

function seedOne(
  fake: FakeProviderWorld["Service"],
  team: ProviderTeam,
): Effect.Effect<
  { readonly id: import("./FantasyTeam.ts").TeamId; readonly connectionId: ConnectionId },
  never,
  Connections
> {
  return seed(fake, [team]).pipe(
    Effect.flatMap((rows) => {
      const first = rows[0];
      return first === undefined
        ? Effect.die(new Error("The seed did not discover a team"))
        : Effect.succeed(first);
    }),
  );
}

function seedConnection(
  fake: FakeProviderWorld["Service"],
  teams: ReadonlyArray<ProviderTeam>,
  sessionValue: string,
): Effect.Effect<
  {
    readonly connectionId: ConnectionId;
    readonly teams: ReadonlyArray<{
      readonly id: import("./FantasyTeam.ts").TeamId;
      readonly connectionId: ConnectionId;
    }>;
  },
  never,
  Connections
> {
  return Effect.gen(function* () {
    const connections = yield* Connections;
    yield* fake.setTeams(teams);
    yield* fake.setLeague(league);
    yield* fake.setRoster(roster);
    yield* fake.setNativeAfter(nativeAfter);
    const yielded48 = yield* connections.link(owner, [
      { provider: decodeProviderKey("yahoo"), session: Redacted.make(sessionValue) },
    ]);
    const linked = Array.getUnsafe(yielded48, 0);
    const discovered = yield* connections.discoverTeams(owner, [{ id: linked.id }]);
    return {
      connectionId: linked.id,
      teams: EffectArray.map(discovered, (row) => ({ id: row.id, connectionId: row.connectionId })),
    };
  }).pipe(Effect.orDie);
}

function seed(
  fake: FakeProviderWorld["Service"],
  teams: ReadonlyArray<ProviderTeam>,
): Effect.Effect<
  ReadonlyArray<{
    readonly id: import("./FantasyTeam.ts").TeamId;
    readonly connectionId: ConnectionId;
  }>,
  never,
  Connections
> {
  return Effect.gen(function* () {
    const connections = yield* Connections;
    yield* fake.setTeams(teams);
    yield* fake.setLeague(league);
    yield* fake.setRoster(roster);
    yield* fake.setNativeAfter(nativeAfter);
    const yielded49 = yield* connections.link(owner, [
      { provider: decodeProviderKey("yahoo"), session },
    ]);
    const linked = Array.getUnsafe(yielded49, 0);
    const discovered = yield* connections.discoverTeams(owner, [{ id: linked.id }]);
    return EffectArray.map(discovered, (row) => ({ id: row.id, connectionId: row.connectionId }));
  }).pipe(Effect.orDie);
}

function teamFixture(providerTeamKey: string, name: string): ProviderTeam {
  return {
    provider: decodeProviderKey("yahoo"),
    providerTeamKey,
    providerLeagueKey: "461.l.1000",
    league: "nfl",
    sport: "football",
    season: 2026,
    name,
  };
}

const requestId = "018f79ea-7d86-7c18-9b4a-8b4d0c9164a2";
let ownerSerial = 0;
let requestSerial = 0;
let owner = decodeUserId(`owner-${String(++ownerSerial)}`);
beforeEach(() => {
  owner = decodeUserId(`owner-${String(++ownerSerial)}`);
});
const other = decodeUserId("other");
const session = Redacted.make("A1=test-session-cookie");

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

const nativeAfter: ProviderRoster = {
  ...roster,
  players: EffectArray.map(roster.players, (player, index) => ({
    ...player,
    slot: { status: "verified", slot: index === 0 ? "BN" : "QB" },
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
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
);
const LineupTestLayer = Layer.mergeAll(
  RunsTest,
  WorkerTest,
  DispatcherTest,
  LineupRepositoryTest,
  ConnectionsTest,
  ProviderFakeTest,
).pipe(
  Layer.provideMerge(DatabaseLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(NodeCrypto.layer),
  Layer.orDie,
);
const SkippingGateTest = Layer.succeed(ScheduleGate)({
  evaluate: () =>
    Effect.succeed({
      kind: "skip" as const,
      summary: "No games before the next scheduled check.",
      nextTickAt: DateTime.makeUnsafe("2026-11-02T13:00:00.000Z"),
      nextGameAt: DateTime.makeUnsafe("2026-11-05T23:30:00.000Z"),
    }),
});
const SkippingWorkerTest = LineupWorkerLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(QueryRepositoryTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(SkippingGateTest),
);
const SkippingLayer = Layer.mergeAll(
  SkippingWorkerTest,
  LineupRepositoryTest,
  ConnectionsTest,
  ProviderFakeTest,
).pipe(
  Layer.provideMerge(DatabaseLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(NodeCrypto.layer),
  Layer.orDie,
);
const SkippingDeliveryTest = LineupDeliveryLocal.pipe(Layer.provide(SkippingWorkerTest));
const SkippingDispatcherTest = LineupDispatcherLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(SkippingDeliveryTest),
);
const SkippingRunsTest = LineupRunsLive.pipe(
  Layer.provide(LineupRepositoryTest),
  Layer.provide(QueryRepositoryTest),
  Layer.provide(SkippingDispatcherTest),
);
const SkippingRunsLayer = Layer.mergeAll(
  SkippingRunsTest,
  SkippingWorkerTest,
  SkippingDispatcherTest,
  LineupRepositoryTest,
  ConnectionsTest,
  ProviderFakeTest,
).pipe(
  Layer.provideMerge(DatabaseLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(NodeCrypto.layer),
  Layer.orDie,
);
