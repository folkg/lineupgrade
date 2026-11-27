import { assert, expect, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, Redacted } from "effect";

import {
  secondProvider,
  secondProviderKey,
  secondProviderLeague,
} from "./internal/SecondProviderFakeTest.ts";
import { ProviderRequestFailed } from "./Provider.ts";
import type { ProviderShape } from "./Provider.ts";
import { makeProviderReadCache } from "./ProviderReadCache.ts";

const leagueInput = {
  provider: secondProviderKey,
  session: Redacted.make("session-token"),
  providerLeagueKey: "atlas.l.900",
  sport: "basketball" as const,
};

it.effect("coalesces concurrent identical reads into a single provider request", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let calls = 0;

    const provider: ProviderShape = {
      ...secondProvider,
      readLeague: () =>
        Effect.gen(function* () {
          calls += 1;
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(release);
          return secondProviderLeague;
        }),
    };
    const wrapped = makeProviderReadCache().wrap(provider, "user-1");

    const first = yield* wrapped.readLeague(leagueInput).pipe(Effect.forkChild);
    yield* Deferred.await(started);
    const second = yield* wrapped.readLeague(leagueInput).pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;

    expect(calls).toBe(1);

    yield* Deferred.succeed(release, undefined);
    const [a, b] = yield* Effect.all([Fiber.join(first), Fiber.join(second)], {
      concurrency: "unbounded",
    });
    const third = yield* wrapped.readLeague(leagueInput);

    expect(calls).toBe(1);
    expect(a).toEqual(secondProviderLeague);
    expect(b).toEqual(secondProviderLeague);
    expect(third).toEqual(secondProviderLeague);
  }),
);

it.effect("shares and caches a typed ProviderReadFailure across concurrent callers", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const failure = ProviderRequestFailed.make({ operation: "read_league", status: 503 });
    let calls = 0;

    const provider: ProviderShape = {
      ...secondProvider,
      readLeague: () =>
        Effect.gen(function* () {
          calls += 1;
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(release);
          return yield* failure;
        }),
    };
    const wrapped = makeProviderReadCache().wrap(provider, "user-1");

    const first = yield* wrapped.readLeague(leagueInput).pipe(Effect.forkChild);
    yield* Deferred.await(started);
    const second = yield* wrapped.readLeague(leagueInput).pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;

    yield* Deferred.succeed(release, undefined);
    const exits = yield* Effect.all([Fiber.await(first), Fiber.await(second)], {
      concurrency: "unbounded",
    });
    const thirdExit = yield* Effect.exit(wrapped.readLeague(leagueInput));

    expect(calls).toBe(1);
    const [firstExit, secondExit] = exits;
    assert.isTrue(Exit.isFailure(firstExit));
    assert.isTrue(Exit.isFailure(secondExit));
    assert.isTrue(Exit.isFailure(thirdExit));
    if (Exit.isFailure(firstExit) && Exit.isFailure(secondExit) && Exit.isFailure(thirdExit)) {
      assert.deepStrictEqual(Cause.findFail(firstExit.cause), Cause.findFail(secondExit.cause));
      expect(Cause.squash(thirdExit.cause)).toEqual(failure);
    }
  }),
);

it.effect("evicts a pending entry and wakes waiters when the initiating fiber is interrupted", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const gate = yield* Deferred.make<void>();
    let calls = 0;

    const provider: ProviderShape = {
      ...secondProvider,
      readLeague: () =>
        Effect.gen(function* () {
          calls += 1;
          if (calls === 1) {
            yield* Deferred.succeed(started, undefined);
            yield* Deferred.await(gate);
          }
          return secondProviderLeague;
        }),
    };
    const wrapped = makeProviderReadCache().wrap(provider, "user-1");

    const initiator = yield* wrapped.readLeague(leagueInput).pipe(Effect.forkChild);
    yield* Deferred.await(started);
    const waiter = yield* wrapped.readLeague(leagueInput).pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;

    yield* Fiber.interrupt(initiator);
    const waiterExit = yield* Fiber.await(waiter);
    const retried = yield* wrapped.readLeague(leagueInput);

    expect(Exit.isFailure(waiterExit)).toBe(true);
    expect(Exit.isFailure(waiterExit) && Cause.hasInterrupts(waiterExit.cause)).toBe(true);
    expect(calls).toBe(2);
    expect(retried).toEqual(secondProviderLeague);
  }),
);
