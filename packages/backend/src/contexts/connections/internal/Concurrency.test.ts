import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { Array as EffectArray, Config, DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { decodeUserId } from "#contexts/auth/User.ts";
import { decodeConnectionId } from "#contexts/connections/Connection.ts";
import { TeamId } from "#contexts/connections/FantasyTeam.ts";
import { DatabaseConnection } from "#database/DatabaseConnection.ts";
import { PostgresLive } from "#database/internal/PostgresLive.ts";

import { ConnectionsDatabase } from "./ConnectionsDatabase.ts";
import { ConnectionsDatabaseTest } from "./ConnectionsDatabaseTest.ts";
import { providerConnections, providerTeams } from "./ConnectionTables.ts";
import { LineupRunRepository } from "./LineupRunRepository.ts";
import { TransactionPlanRepository } from "./TransactionPlanRepository.ts";

const DatabaseLayer = Layer.unwrap(
  Effect.gen(function* () {
    const postgresUrl = yield* Config.option(Config.String("TEST_POSTGRES_URL"));
    if (Option.isSome(postgresUrl) && postgresUrl.value.length > 0) {
      const url = postgresUrl.value;
      return ConnectionsDatabase.layer.pipe(
        Layer.provide(
          PostgresLive.pipe(
            Layer.provide(
              DatabaseConnection.fromConnectionString({
                connectionString: () => url,
                prepareStatements: true,
              }),
            ),
          ),
        ),
        Layer.orDie,
      );
    }
    return ConnectionsDatabaseTest;
  }).pipe(Effect.orDie),
);

const ConcurrencyTestLayer = Layer.mergeAll(
  LineupRunRepository.layer,
  TransactionPlanRepository.layer,
).pipe(Layer.provideMerge(DatabaseLayer), Layer.provideMerge(NodeCrypto.layer));

it.effect("grants a transaction plan run claim to exactly one concurrent caller", () =>
  Effect.gen(function* () {
    const database = yield* ConnectionsDatabase;
    const repository = yield* TransactionPlanRepository;
    const random = yield* SecureRandom.SecureRandom;
    const ownerSuffix = yield* random.ulid;
    const rawConnectionId = yield* random.ulid;
    const rawTeamId = yield* random.ulid;
    const owner = decodeUserId(`concurrency-owner-${ownerSuffix}`);
    const connectionId = decodeConnectionId(rawConnectionId);
    const team = yield* Schema.decodeEffect(TeamId)(rawTeamId);
    const at = DateTime.makeUnsafe("2026-12-02T12:00:00.000Z");
    const atDate = DateTime.toDateUtc(at);
    yield* database.insert(providerConnections).values({
      id: connectionId,
      userId: owner,
      requestId: `req-${yield* random.ulid}`,
      provider: "yahoo",
      status: "ready",
      createdAt: atDate,
      updatedAt: atDate,
    });
    yield* database.insert(providerTeams).values({
      id: team,
      connectionId,
      userId: owner,
      provider: "yahoo",
      providerTeamKey: `nhl.l.1.t.${yield* random.ulid}`,
      providerLeagueKey: "nhl.l.1",
      league: "nhl",
      sport: "hockey",
      season: 2026,
      name: "Concurrency Team",
      automationState: {},
      automationStatus: "disabled",
      lastSeenAt: atDate,
      createdAt: atDate,
      updatedAt: atDate,
    });
    const claims = yield* Effect.forEach(
      EffectArray.makeBy(8, (index) => index),
      (index) => Effect.map(random.ulid, (id) => `claim-${String(index)}-${id}`),
      { concurrency: 1 },
    );

    const firstWave = yield* Effect.forEach(
      claims,
      (runClaim) => repository.claimRun({ userId: owner, team, runClaim, at }),
      { concurrency: "unbounded" },
    );

    const winners = EffectArray.filter(firstWave, (entry) => entry.status === "claimed");
    const held = EffectArray.filter(firstWave, (entry) => entry.status === "held");
    expect(winners.length).toBe(1);
    expect(held.length).toBe(claims.length - 1);

    const winningClaim = winners[0]?.plan.runClaim;
    expect(winningClaim).toBeDefined();
    if (winningClaim !== undefined) {
      const released = yield* repository.releaseRun({
        userId: owner,
        team,
        runClaim: winningClaim,
        at: DateTime.makeUnsafe("2026-12-02T12:01:00.000Z"),
      });
      expect(Option.isSome(released)).toBe(true);
    }

    const wave2Claims = yield* Effect.forEach(
      EffectArray.makeBy(8, (index) => index),
      (index) => Effect.map(random.ulid, (id) => `claim-wave2-${String(index)}-${id}`),
      { concurrency: 1 },
    );
    const secondWave = yield* Effect.forEach(
      wave2Claims,
      (runClaim) =>
        repository.claimRun({
          userId: owner,
          team,
          runClaim,
          at: DateTime.makeUnsafe("2026-12-02T12:02:00.000Z"),
        }),
      { concurrency: "unbounded" },
    );
    expect(EffectArray.filter(secondWave, (entry) => entry.status === "claimed").length).toBe(1);
  }).pipe(Effect.provide(ConcurrencyTestLayer)),
);

it.effect("grants a lineup run lease to exactly one concurrent claimer", () =>
  Effect.gen(function* () {
    const repository = yield* LineupRunRepository;
    const random = yield* SecureRandom.SecureRandom;
    const ownerSuffix = yield* random.ulid;
    const rawTeamId = yield* random.ulid;
    const rawConnectionId = yield* random.ulid;
    const owner = decodeUserId(`lineup-owner-${ownerSuffix}`);
    const team = yield* Schema.decodeEffect(TeamId)(rawTeamId);
    const connectionId = decodeConnectionId(rawConnectionId);
    const at = DateTime.makeUnsafe("2026-12-02T12:00:00.000Z");

    const scheduled = yield* repository.createScheduledRuns({
      userId: owner,
      at,
      runs: [{ team, connectionId }],
    });
    const run = scheduled.runs[0];
    expect(run).toBeDefined();
    if (run === undefined) {
      return;
    }

    const attempts = yield* Effect.forEach(
      EffectArray.makeBy(8, (index) => index),
      () => repository.claim(run.id, at),
      { concurrency: "unbounded" },
    );

    const claimed = EffectArray.filter(attempts, Option.isSome);
    const missed = EffectArray.filter(attempts, Option.isNone);
    expect(claimed.length).toBe(1);
    expect(missed.length).toBe(7);
  }).pipe(Effect.provide(ConcurrencyTestLayer)),
);
