import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { assert, beforeEach, it } from "@effect/vitest";
import { decodeUserId } from "@lineupkeep/backend/auth/User";
import { and, eq } from "drizzle-orm";
import { Array, DateTime, Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { Config } from "effect";
import { Array as EffectArray } from "effect";
import { Option as EffectOption } from "effect";
import { TestClock } from "effect/testing";

import { decodeProviderKey } from "#contexts/connections/ProviderKey.ts";
import { DatabaseConnection } from "#database/DatabaseConnection.ts";
import { PostgresLive } from "#database/internal/PostgresLive.ts";

import { agentNoteLimit } from "./AgentNote.ts";
import { Connections } from "./Connections.ts";
import { decodeTeamId } from "./FantasyTeam.ts";
import type { TeamAutomation, TeamId } from "./FantasyTeam.ts";
import { ConnectionCredentialEncryption } from "./internal/ConnectionCredentialEncryption.ts";
import { ConnectionEncryptionKey } from "./internal/ConnectionEncryptionKey.ts";
import { ConnectionRepository } from "./internal/ConnectionRepository.ts";
import { ConnectionsDatabase } from "./internal/ConnectionsDatabase.ts";
import { ConnectionsDatabaseTest } from "./internal/ConnectionsDatabaseTest.ts";
import { ConnectionsLive } from "./internal/ConnectionsLive.ts";
import { providerTeams } from "./internal/ConnectionTables.ts";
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
import { ScheduleGateTest } from "./internal/ScheduleGateTest.ts";
import { TeamRepository } from "./internal/TeamRepository.ts";
import { TeamsLive } from "./internal/TeamsLive.ts";
import { LineupRequestInput } from "./LineupRun.ts";
import { LineupRuns } from "./LineupRuns.ts";
import type { ProviderLeagueSettings, ProviderRoster, ProviderTeam } from "./Provider.ts";
import { teamNoteLimit } from "./TeamNote.ts";
import { TeamAgentNoteRejected, TeamNotFound } from "./Teams.ts";
import type { TeamAutomationAction, TeamControlResult } from "./Teams.ts";
import { TeamNoteRejected, TeamPersistenceFailed, Teams } from "./Teams.ts";

it.effect("enrolls, disables, and re-enrolls a team without deleting its configuration", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);

    const yielded1 = yield* control(teams, seeded, "enable");
    const enabled = found(yielded1);
    const yielded2 = yield* control(teams, seeded, "disable");
    const disabled = found(yielded2);
    const yielded3 = yield* control(teams, seeded, "enable");
    const reenabled = found(yielded3);

    assert.strictEqual(enabled.outcome, "changed");
    assert.strictEqual(enabled.enrolled, true);
    assert.strictEqual(enabled.automation.status, "enabled");
    assert.strictEqual(disabled.outcome, "changed");
    assert.strictEqual(disabled.enrolled, false);
    assert.strictEqual(disabled.automation.status, "disabled");
    assert.strictEqual(reenabled.outcome, "changed");
    assert.strictEqual(reenabled.automation.status, "enabled");

    const current = yield* teams.get(owner, seeded);
    assert.strictEqual(current.team.name, "Alpha");
    assert.strictEqual(current.team.availability, "available");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("pauses until the provider fantasy day ends and resumes explicitly", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-25T12:00:00Z")));
    const seeded = yield* seedTeam(fake);
    yield* control(teams, seeded, "enable");

    const yielded4 = yield* control(teams, seeded, "pause-today");
    const paused = found(yielded4);
    const yielded5 = yield* control(teams, seeded, "resume");
    const resumed = found(yielded5);

    assert.strictEqual(paused.outcome, "changed");
    assert.strictEqual(paused.enrolled, true);
    assert.strictEqual(paused.automation.status, "paused-until-fantasy-day-end");
    assert.strictEqual(paused.automation.timeZone, "America/Los_Angeles");
    assert.strictEqual(paused.automation.fantasyDay, "2026-10-25");
    assert.isDefined(paused.automation.resumesAt);
    assert.include(paused.detail, "paused until");
    assert.strictEqual(resumed.outcome, "changed");
    assert.strictEqual(resumed.enrolled, true);
    assert.strictEqual(resumed.automation.status, "enabled");
    assert.isUndefined(resumed.automation.resumesAt);
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("reports repeated actions as unchanged no-ops", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);

    yield* control(teams, seeded, "disable");
    const yielded6 = yield* control(teams, seeded, "disable");
    const repeatedDisable = found(yielded6);
    yield* control(teams, seeded, "enable");
    const yielded7 = yield* control(teams, seeded, "enable");
    const repeatedEnable = found(yielded7);
    const yielded8 = yield* control(teams, seeded, "pause-today");
    const paused = found(yielded8);
    const yielded9 = yield* control(teams, seeded, "pause-today");
    const repeatedPause = found(yielded9);
    yield* control(teams, seeded, "resume");
    const yielded10 = yield* control(teams, seeded, "resume");
    const repeatedResume = found(yielded10);

    assert.strictEqual(repeatedDisable.outcome, "unchanged");
    assert.strictEqual(repeatedDisable.automation.status, "disabled");
    assert.strictEqual(repeatedEnable.outcome, "unchanged");
    assert.strictEqual(repeatedEnable.automation.status, "enabled");
    assert.strictEqual(repeatedPause.outcome, "unchanged");
    assert.deepStrictEqual(repeatedPause.automation.resumesAt, paused.automation.resumesAt);
    assert.strictEqual(repeatedResume.outcome, "unchanged");
    assert.strictEqual(repeatedResume.automation.status, "enabled");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("rejects a mismatched action without changing the stored state", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    yield* control(teams, seeded, "enable");
    yield* control(teams, seeded, "pause-today");

    const yielded11 = yield* control(teams, seeded, "enable");
    const enableWhilePaused = found(yielded11);
    yield* control(teams, seeded, "disable");
    const yielded12 = yield* control(teams, seeded, "pause-today");
    const pauseWhileDisabled = found(yielded12);
    const yielded13 = yield* control(teams, seeded, "resume");
    const resumeWhileDisabled = found(yielded13);

    assert.strictEqual(enableWhilePaused.outcome, "rejected");
    assert.strictEqual(enableWhilePaused.automation.status, "paused-until-fantasy-day-end");
    assert.include(enableWhilePaused.detail, "Use resume");
    assert.strictEqual(pauseWhileDisabled.outcome, "rejected");
    assert.strictEqual(pauseWhileDisabled.automation.status, "disabled");
    assert.include(pauseWhileDisabled.detail, "Enable it before pausing");
    assert.strictEqual(resumeWhileDisabled.outcome, "rejected");
    assert.strictEqual(resumeWhileDisabled.automation.status, "disabled");
    assert.include(resumeWhileDisabled.detail, "Enable it before resuming");
    assert.strictEqual((yield* teams.get(owner, seeded)).team.automation.status, "disabled");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("keeps availability separate from the automation setting", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const database = yield* ConnectionsDatabase;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    yield* database
      .update(providerTeams)
      .set({ availability: "unavailable" })
      .where(and(eq(providerTeams.userId, owner), eq(providerTeams.id, seeded)));

    const yielded14 = yield* control(teams, seeded, "enable");
    const enabled = found(yielded14);
    const yielded15 = yield* control(teams, seeded, "enable");
    const repeated = found(yielded15);
    const yielded16 = yield* control(teams, seeded, "pause-today");
    const paused = found(yielded16);
    const yielded17 = yield* control(teams, seeded, "resume");
    const resumed = found(yielded17);

    assert.strictEqual(enabled.outcome, "changed");
    assert.strictEqual(enabled.enrolled, true);
    assert.strictEqual(enabled.availability, "unavailable");
    assert.ok(!enabled.detail.includes("unavailable"));
    assert.strictEqual(repeated.outcome, "unchanged");
    assert.strictEqual(repeated.availability, "unavailable");
    assert.strictEqual(paused.outcome, "changed");
    assert.strictEqual(paused.automation.status, "paused-until-fantasy-day-end");
    assert.strictEqual(paused.availability, "unavailable");
    assert.ok(!paused.detail.includes("unavailable"));
    assert.strictEqual(resumed.outcome, "changed");
    assert.strictEqual(resumed.automation.status, "enabled");
    assert.strictEqual(resumed.availability, "unavailable");
    const current = yield* teams.get(owner, seeded);
    assert.strictEqual(current.team.availability, "unavailable");
    assert.strictEqual(current.team.automation.status, "enabled");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("hides another owner's team behind not-found and leaves it untouched", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    yield* control(teams, seeded, "enable");

    const yielded18 = yield* teams.control(other, [{ team: seeded, action: "disable" }]);
    const foreign = Array.getUnsafe(yielded18, 0);
    const current = yield* teams.get(owner, seeded);

    assert.strictEqual(foreign.outcome, "not_found");
    assert.strictEqual(foreign.team, seeded);
    assert.strictEqual(current.team.automation.status, "enabled");
    const yielded19 = yield* teams.list(other);
    assert.deepStrictEqual(yielded19, []);
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("serializes competing controls and never stores an invalid combination", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    yield* control(teams, seeded, "enable");

    const pausedOrDisabled = yield* Effect.all(
      [control(teams, seeded, "pause-today"), control(teams, seeded, "disable")],
      { concurrency: "unbounded" },
    );
    const afterPauseRace = yield* teams.get(owner, seeded);
    yield* control(teams, seeded, "enable");
    const enabledOrDisabled = yield* Effect.all(
      [control(teams, seeded, "enable"), control(teams, seeded, "disable")],
      { concurrency: "unbounded" },
    );
    const afterEnrollmentRace = yield* teams.get(owner, seeded);

    assert.strictEqual(pausedOrDisabled.length, 2);
    assert.isTrue(
      ["disabled", "paused-until-fantasy-day-end"].includes(afterPauseRace.team.automation.status),
    );
    assert.strictEqual(enabledOrDisabled.length, 2);
    assert.isTrue(["disabled", "enabled"].includes(afterEnrollmentRace.team.automation.status));
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("reports mixed batch outcomes in input order", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeams(fake, seedTeamFixtures());
    const first = Array.getUnsafe(seeded, 0);
    const second = Array.getUnsafe(seeded, 1);
    const third = Array.getUnsafe(seeded, 2);
    const missing = decodeTeamId("00000000-0000-7000-8000-000000000099");
    yield* control(teams, first, "enable");

    const results = yield* teams.control(owner, [
      { team: first, action: "pause-today" },
      { team: second, action: "disable" },
      { team: third, action: "resume" },
      { team: missing, action: "enable" },
    ]);

    assert.strictEqual(results.length, 4);
    assert.strictEqual(Array.getUnsafe(results, 0).outcome, "changed");
    assert.strictEqual(Array.getUnsafe(results, 1).outcome, "unchanged");
    assert.strictEqual(Array.getUnsafe(results, 2).outcome, "rejected");
    assert.strictEqual(Array.getUnsafe(results, 3).outcome, "not_found");
    assert.strictEqual(
      found(Array.getUnsafe(results, 0)).automation.status,
      "paused-until-fantasy-day-end",
    );
    assert.strictEqual(found(Array.getUnsafe(results, 1)).automation.status, "disabled");
    assert.strictEqual(found(Array.getUnsafe(results, 2)).automation.status, "disabled");
    assert.strictEqual(
      (yield* teams.get(owner, first)).team.automation.status,
      "paused-until-fantasy-day-end",
    );
    assert.strictEqual((yield* teams.get(owner, second)).team.automation.status, "disabled");
    assert.strictEqual((yield* teams.get(owner, third)).team.automation.status, "disabled");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("expires pauses only at the stored fantasy-day boundary", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const repository = yield* TeamRepository;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    yield* control(teams, seeded, "enable");
    yield* control(teams, seeded, "pause-today");
    const paused = yield* teams.get(owner, seeded);
    const resumesAt = requiredResumeBoundary(paused.team.automation);

    const notYet = yield* repository.expirePauses(
      10,
      DateTime.subtractDuration(resumesAt, "1 millis"),
    );
    const expired = yield* repository.expirePauses(10, resumesAt);
    const after = yield* teams.get(owner, seeded);
    const repeated = yield* repository.expirePauses(10, resumesAt);

    assert.deepStrictEqual(notYet, []);
    assert.strictEqual(expired.length, 1);
    assert.strictEqual(after.team.automation.status, "enabled");
    assert.deepStrictEqual(repeated, []);
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("uses a 23-hour fantasy day across the spring DST transition", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const repository = yield* TeamRepository;
    const fake = yield* FakeProviderWorld;
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-03-08T08:00:00Z")));
    const seeded = yield* seedTeam(fake);
    yield* control(teams, seeded, "enable");

    const yielded20 = yield* control(teams, seeded, "pause-today");
    const paused = found(yielded20);
    const resumesAt = requiredResumeBoundary(paused.automation);
    const expired = yield* repository.expirePauses(10, resumesAt);

    assert.strictEqual(DateTime.formatIso(resumesAt), "2026-03-09T07:00:00.000Z");
    assert.strictEqual(expired.length, 1);
    assert.strictEqual((yield* teams.get(owner, seeded)).team.automation.status, "enabled");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("uses a 25-hour fantasy day across the autumn DST transition", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const repository = yield* TeamRepository;
    const fake = yield* FakeProviderWorld;
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-01T07:00:00Z")));
    const seeded = yield* seedTeam(fake);
    yield* control(teams, seeded, "enable");

    const yielded21 = yield* control(teams, seeded, "pause-today");
    const paused = found(yielded21);
    const resumesAt = requiredResumeBoundary(paused.automation);
    const expired = yield* repository.expirePauses(10, resumesAt);

    assert.strictEqual(DateTime.formatIso(resumesAt), "2026-11-02T08:00:00.000Z");
    assert.strictEqual(expired.length, 1);
    assert.strictEqual((yield* teams.get(owner, seeded)).team.automation.status, "enabled");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("includes the latest verified run in team activity", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    yield* refuseCustomPlanning(fake);
    yield* control(teams, seeded, "enable");

    const submitted = yield* runs.submit(owner, lineupRequest(seeded));
    const detail = yield* teams.get(owner, seeded);

    assert.strictEqual(submitted.runs[0]?.status, "completed");
    assert.strictEqual(detail.lastRun?.run, submitted.runs[0]?.run);
    assert.strictEqual(detail.lastRun?.outcome?.kind, "changed");
    assert.strictEqual(detail.recentRuns.length, 1);
    assert.strictEqual(detail.connectionStatus, "ready");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("shows only the current fantasy day's checks and keeps the last earlier check", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const runs = yield* LineupRuns;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeams(fake, [
      { ...teamFixture, providerTeamKey: "461.l.1000.t.1", name: "Alpha" },
      { ...teamFixture, providerTeamKey: "461.l.1000.t.2", name: "Beta" },
    ]);
    const quiet = Array.getUnsafe(seeded, 0);
    const active = Array.getUnsafe(seeded, 1);
    yield* refuseCustomPlanning(fake);
    yield* teams.control(owner, [
      { team: quiet, action: "enable" },
      { team: active, action: "enable" },
    ]);

    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-25T06:00:00Z")));
    const yielded22 = yield* Schema.decodeEffect(LineupRequestInput)({
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164e2",
      teams: [
        { team: quiet, period: { coverage: "week", week: 3 } },
        { team: active, period: { coverage: "week", week: 3 } },
      ],
    });
    const earlier = yield* runs.submit(owner, yielded22);

    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-25T12:00:00Z")));
    const current = yield* runs.submit(owner, lineupRequest(active));

    const quietSummary = yield* teams.get(owner, quiet);
    const activeSummary = yield* teams.get(owner, active);

    assert.deepStrictEqual(quietSummary.recentRuns, []);
    assert.strictEqual(
      quietSummary.lastRun?.run,
      EffectOption.getOrUndefined(EffectArray.findFirst(earlier.runs, (run) => run.team === quiet))
        ?.run,
    );
    assert.deepStrictEqual(
      EffectArray.map(activeSummary.recentRuns, (run) => run.run),
      [current.runs[0]?.run],
    );
    assert.strictEqual(activeSummary.lastRun?.run, current.runs[0]?.run);
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("saves an owner note with the team and reads it back for the owner only", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);

    const saved = yield* teams.saveNote(owner, {
      team: seeded,
      note: "  Keeper through 2027; costs a round-3 pick.  ",
    });
    const read = yield* teams.get(owner, seeded);

    assert.strictEqual(saved.note, "Keeper through 2027; costs a round-3 pick.");
    assert.isNotNull(saved.updatedAt);
    assert.strictEqual(read.team.ownerNote, saved.note);
    assert.deepStrictEqual(read.team.ownerNoteUpdatedAt, saved.updatedAt);
    const foreign = yield* Effect.flip(teams.saveNote(other, { team: seeded, note: "Foreign" }));
    assert.strictEqual(foreign._tag, "team.not_found");
    assert.strictEqual((yield* teams.get(owner, seeded)).team.ownerNote, saved.note);
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("clears an owner note", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    yield* teams.saveNote(owner, { team: seeded, note: "Keep the goalies." });

    const cleared = yield* teams.saveNote(owner, { team: seeded, note: "   " });
    const read = yield* teams.get(owner, seeded);

    assert.strictEqual(cleared.note, null);
    assert.strictEqual(cleared.updatedAt, null);
    assert.strictEqual(read.team.ownerNote, null);
    assert.strictEqual(read.team.ownerNoteUpdatedAt, null);
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("refuses a note past its limit without storing it", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);

    const rejected = yield* Effect.flip(
      teams.saveNote(owner, { team: seeded, note: "a".repeat(teamNoteLimit + 1) }),
    );

    assert.instanceOf(rejected, TeamNoteRejected);
    assert.strictEqual(rejected.reason, "too_long");
    assert.ok(rejected.message.includes(String(teamNoteLimit)));
    assert.strictEqual((yield* teams.get(owner, seeded)).team.ownerNote, null);
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect(
  "appends agent notes with the authenticated client as author and leaves the owner note alone",
  () =>
    Effect.gen(function* () {
      const teams = yield* Teams;
      const queries = yield* QueryRepository;
      const fake = yield* FakeProviderWorld;
      const seeded = yield* seedTeam(fake);
      const author = { clientId: "https://agent.example/client.json", name: "Agent" };

      const first = yield* teams.addAgentNote(owner, author, {
        team: seeded,
        body: "  Goalie bubble is thinner than the roster shows.  ",
      });
      yield* TestClock.adjust(Duration.seconds(1));
      const second = yield* teams.addAgentNote(
        owner,
        { clientId: "https://second.example/client.json", name: null },
        { team: seeded, body: "The manager waits on goaltenders." },
      );

      assert.strictEqual(first.body, "Goalie bubble is thinner than the roster shows.");
      assert.deepStrictEqual(first.author, author);
      assert.strictEqual(first.team, seeded);
      assert.isNotNull(first.writtenAt);
      assert.strictEqual(second.author.name, null);

      const notes = yield* queries.recentAgentNotes(owner, seeded);
      assert.deepStrictEqual(
        EffectArray.map(notes, (note) => note.body),
        ["The manager waits on goaltenders.", "Goalie bubble is thinner than the roster shows."],
      );
      assert.deepStrictEqual(
        EffectArray.map(notes, (note) => note.author),
        [second.author, author],
      );
      assert.isTrue(
        DateTime.toEpochMillis(notes[0]?.writtenAt ?? first.writtenAt) >
          DateTime.toEpochMillis(first.writtenAt),
      );
      assert.strictEqual((yield* teams.get(owner, seeded)).team.ownerNote, null);
    }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("refuses an empty agent note and a note on a team the account does not own", () =>
  Effect.gen(function* () {
    const teams = yield* Teams;
    const queries = yield* QueryRepository;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    const author = { clientId: "https://agent.example/client.json", name: "Agent" };

    const empty = yield* Effect.flip(
      teams.addAgentNote(owner, author, { team: seeded, body: " " }),
    );
    const foreign = yield* Effect.flip(
      teams.addAgentNote(other, author, { team: seeded, body: "Foreign memory" }),
    );
    const tooLong = yield* Effect.flip(
      teams.addAgentNote(owner, author, {
        team: seeded,
        body: "a".repeat(agentNoteLimit + 1),
      }),
    );

    assert.instanceOf(empty, TeamAgentNoteRejected);
    assert.strictEqual(empty.reason, "empty");
    assert.instanceOf(foreign, TeamNotFound);
    assert.instanceOf(tooLong, TeamAgentNoteRejected);
    assert.strictEqual(tooLong.reason, "too_long");
    const yielded23 = yield* queries.recentAgentNotes(owner, seeded);
    assert.deepStrictEqual(yielded23, []);
  }).pipe(Effect.provide(TeamsTestLayer)),
);

it.effect("keeps an owner note when discovery refreshes the team", () =>
  Effect.gen(function* () {
    const connections = yield* Connections;
    const teams = yield* Teams;
    const fake = yield* FakeProviderWorld;
    const seeded = yield* seedTeam(fake);
    yield* teams.saveNote(owner, { team: seeded, note: "Dynasty; keep both goalies." });
    const yielded24 = yield* connections.list(owner);
    const connection = Array.getUnsafe(yielded24, 0);

    yield* fake.setTeams([{ ...teamFixture, name: "Renamed Alpha" }]);
    yield* connections.discoverTeams(owner, [{ id: connection.id }]);
    const refreshed = yield* teams.get(owner, seeded);

    assert.strictEqual(refreshed.team.name, "Renamed Alpha");
    assert.strictEqual(refreshed.team.ownerNote, "Dynasty; keep both goalies.");
  }).pipe(Effect.provide(TeamsTestLayer)),
);

function control(
  teams: Teams["Service"],
  team: TeamId,
  action: TeamAutomationAction,
): Effect.Effect<TeamControlResult, TeamPersistenceFailed> {
  return teams
    .control(owner, [{ team, action }])
    .pipe(Effect.map((results) => Array.getUnsafe(results, 0)));
}

function found(
  result: TeamControlResult,
): Exclude<TeamControlResult, { readonly outcome: "not_found" }> {
  if (result.outcome === "not_found") {
    throw new Error(`Expected an owned team result for ${result.team}`);
  }
  return result;
}

function requiredResumeBoundary(automation: TeamAutomation): DateTime.Utc {
  if (automation.resumesAt === undefined) {
    throw new Error("A paused team is missing its resume boundary");
  }
  return automation.resumesAt;
}

function lineupRequest(team: TeamId): LineupRequestInput {
  return Effect.runSync(
    Schema.decodeEffect(LineupRequestInput)({
      requestId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164e1",
      teams: [{ team, period: { coverage: "week", week: 3 } }],
    }),
  );
}

function seedTeam(fake: FakeProviderWorld["Service"]): Effect.Effect<TeamId, never, Connections> {
  return seedTeams(fake, [teamFixture]).pipe(Effect.map((teams) => Array.getUnsafe(teams, 0)));
}

function seedTeams(
  fake: FakeProviderWorld["Service"],
  fixtures: ReadonlyArray<ProviderTeam>,
): Effect.Effect<ReadonlyArray<TeamId>, never, Connections> {
  return Effect.gen(function* () {
    const connections = yield* Connections;
    yield* fake.setTeams(fixtures);
    yield* fake.setLeague(league);
    yield* fake.setRoster(roster);
    yield* fake.setNativeAfter(nativeAfter);
    const yielded25 = yield* connections.link(owner, [
      { provider: decodeProviderKey("yahoo"), session },
    ]);
    const linked = Array.getUnsafe(yielded25, 0);
    const foundTeams = yield* connections.discoverTeams(owner, [{ id: linked.id }]);
    return EffectArray.map(foundTeams, (team) => team.id);
  }).pipe(Effect.orDie);
}

let owner = decodeUserId("automation-owner-1");
const other = decodeUserId("automation-other");
const session = Redacted.make("A1=test-session-cookie");

let ownerSerial = 0;
beforeEach(() => {
  ownerSerial += 1;
  owner = decodeUserId(`automation-owner-${String(ownerSerial)}`);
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

const additionalTeams: ReadonlyArray<ProviderTeam> = [
  {
    ...teamFixture,
    providerTeamKey: "461.l.1000.t.2",
    name: "Beta",
  },
  {
    ...teamFixture,
    providerTeamKey: "461.l.1000.t.3",
    name: "Gamma",
  },
];

function seedTeamFixtures(): ReadonlyArray<ProviderTeam> {
  return [teamFixture, ...additionalTeams];
}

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
        status: "published",
        adds: 37,
        drops: 3,
        window: "provider_current_day",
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
  Layer.provide(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
);
const TeamsRepositoryTest = TeamRepository.layer.pipe(Layer.provide(DatabaseLayer));
const TeamsTest = TeamsLive.pipe(
  Layer.provide(TeamsRepositoryTest),
  Layer.provide(LineupRepositoryTest),
  Layer.provide(ConnectionsTest),
);
const TeamsTestLayer = Layer.mergeAll(
  TeamsTest,
  TeamsRepositoryTest,
  QueryRepositoryTest,
  RunsTest,
  ConnectionsTest,
).pipe(
  Layer.provideMerge(DatabaseLayer),
  Layer.provideMerge(ProviderFakeTest),
  Layer.provide(EncryptionTestLayer),
  Layer.provide(NodeCrypto.layer),
  Layer.orDie,
);
