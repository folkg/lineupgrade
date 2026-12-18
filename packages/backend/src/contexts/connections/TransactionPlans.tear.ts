import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import { decodeUserId, type UserId } from "@lineupgrade/backend/auth/User";
import { eq } from "drizzle-orm";
import { DateTime, Effect, Layer, ManagedRuntime, Schema } from "effect";

import { decodeTeamId, type TeamId } from "#contexts/connections/FantasyTeam.ts";
import { ConnectionsDatabase } from "#contexts/connections/internal/ConnectionsDatabase.ts";
import { ConnectionsDatabaseTest } from "#contexts/connections/internal/ConnectionsDatabaseTest.ts";
import { providerTeams } from "#contexts/connections/internal/ConnectionTables.ts";
import {
  TransactionMoveId,
  type TransactionMoveId as TransactionMoveIdType,
} from "#contexts/connections/internal/TransactionPlanRecord.ts";
import {
  TransactionPlanRepository,
  type TransactionMoveAppend,
  type TransactionMoveContent,
} from "#contexts/connections/internal/TransactionPlanRepository.ts";
import {
  transactionMoves,
  transactionPlans,
} from "#contexts/connections/internal/TransactionPlanTables.ts";

type Act =
  | { readonly op: "loadPlan" }
  | { readonly op: "appendMove"; readonly player: "p1" | "p2" | "p3" }
  | { readonly op: "claimRun" }
  | { readonly op: "releaseRun" };

type Reply =
  | { readonly ok: true; readonly op: Act["op"]; readonly claim?: string | undefined }
  | { readonly ok: false; readonly tag: string; readonly detail: string };

interface Snap {
  readonly planCount: number;
  readonly moveCount: number;
}

interface State {
  activeClaim: string | undefined;
  appended: number;
}

const at = DateTime.makeUnsafe("2026-11-14T10:00:00.000Z");

const RepositoryLayer = TransactionPlanRepository.layer.pipe(
  Layer.provideMerge(ConnectionsDatabaseTest),
  Layer.provide(NodeCrypto.layer),
  Layer.orDie,
);

type RuntimeServices = TransactionPlanRepository | ConnectionsDatabase;

let sharedRuntime: ManagedRuntime.ManagedRuntime<RuntimeServices, never> | undefined;
let trialSeq = 0;
let moveSeq = 0;

function getRuntime(): ManagedRuntime.ManagedRuntime<RuntimeServices, never> {
  sharedRuntime ??= ManagedRuntime.make(RepositoryLayer);
  return sharedRuntime;
}

function errorDetail(cause: unknown): string {
  return cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
}

function isReply(value: unknown): value is Reply {
  return value !== null && typeof value === "object" && "ok" in value;
}

function nextMoveId(): TransactionMoveIdType {
  moveSeq += 1;
  return Effect.runSync(
    Schema.decodeEffect(TransactionMoveId)(`01K${String(moveSeq).padStart(23, "0")}`),
  );
}

function makeMove(playerKey: string): TransactionMoveAppend {
  const content: TransactionMoveContent = {
    group: undefined,
    kind: "drop",
    adds: [],
    fallbacks: [],
    drops: [{ key: playerKey, name: `Player ${playerKey}` }],
    picks: [],
    slotMove: undefined,
    intent: undefined,
    placement: undefined,
    counterpartyKey: undefined,
    bid: undefined,
    reason: "Tear concurrency move.",
    runDay: "2026-11-14",
    effectiveDate: "2026-11-15",
    phase: undefined,
    attempts: [],
    decision: "undecided",
    decidedAt: undefined,
    decidedBy: "agent",
    surface: "propose_transactions",
    confirmedAt: undefined,
    confirmedBy: undefined,
    validation: { status: "current", checkedAt: at, reasons: [] },
  };
  return {
    id: nextMoveId(),
    proposedBy: { kind: "agent", reference: "mcp", surface: "mcp" },
    content,
    claims: [{ kind: "player", key: playerKey }],
  };
}

interface TrialApp {
  readonly owner: UserId;
  readonly teamId: TeamId;
  readonly runtime: ManagedRuntime.ManagedRuntime<RuntimeServices, never>;
  lastClaim: string | undefined;
}

const transactionPlanHost = host<TrialApp, Act, Reply, Snap>({
  open: async () => {
    const runtime = getRuntime();
    trialSeq += 1;
    const seq = trialSeq;
    const owner = decodeUserId(`tear-txplan-${String(seq)}`);
    const teamId = decodeTeamId(`01ARZ3NDEK${String(seq).padStart(16, "0")}`);
    await runtime.runPromise(
      Effect.gen(function* () {
        const db = yield* ConnectionsDatabase;
        yield* db.insert(providerTeams).values({
          id: teamId,
          connectionId: `conn-${String(seq)}`,
          userId: owner,
          provider: "yahoo",
          providerTeamKey: `team-${teamId}`,
          providerLeagueKey: `league-${teamId}`,
          league: "nhl" as const,
          sport: "hockey" as const,
          season: 2026,
          name: `Team ${String(seq)}`,
          automationState: {},
          automationStatus: "disabled" as const,
          lastSeenAt: DateTime.toDateUtc(at),
          createdAt: DateTime.toDateUtc(at),
          updatedAt: DateTime.toDateUtc(at),
        });
      }),
    );
    return { owner, teamId, runtime, lastClaim: undefined };
  },
  act: async (app, action): Promise<Reply> =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const repository = yield* TransactionPlanRepository;
        switch (action.op) {
          case "loadPlan":
            yield* repository.loadPlan({ userId: app.owner, team: app.teamId, at });
            return { ok: true as const, op: "loadPlan" as const };
          case "appendMove":
            yield* repository.appendMoves({
              userId: app.owner,
              team: app.teamId,
              at,
              moves: [makeMove(`nhl.${action.player}.${String(moveSeq + 1)}`)],
            });
            return { ok: true as const, op: "appendMove" as const };
          case "claimRun": {
            const runClaim = `claim-${String(trialSeq)}-${String(++moveSeq)}`;
            const claimed = yield* repository.claimRun({
              userId: app.owner,
              team: app.teamId,
              runClaim,
              at,
            });
            if (claimed.status === "claimed") {
              app.lastClaim = runClaim;
            }
            return {
              ok: true as const,
              op: "claimRun" as const,
              claim: claimed.status === "claimed" ? runClaim : undefined,
            };
          }
          case "releaseRun": {
            if (app.lastClaim !== undefined) {
              const claim = app.lastClaim;
              app.lastClaim = undefined;
              yield* repository.releaseRun({
                userId: app.owner,
                team: app.teamId,
                runClaim: claim,
                at,
              });
            }
            return { ok: true as const, op: "releaseRun" as const };
          }
        }
      }).pipe(
        Effect.catch((error: { readonly _tag?: string; readonly cause?: unknown }) =>
          Effect.succeed({
            ok: false as const,
            tag: typeof error._tag === "string" ? error._tag : "unknown_error",
            detail: errorDetail(error.cause),
          }),
        ),
      ),
    ),
  observe: async (app): Promise<Snap> =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        const db = yield* ConnectionsDatabase;
        const plans = yield* db
          .select({ teamId: transactionPlans.teamId })
          .from(transactionPlans)
          .where(eq(transactionPlans.userId, app.owner));
        const moves = yield* db
          .select({ id: transactionMoves.id })
          .from(transactionMoves)
          .where(eq(transactionMoves.userId, app.owner));
        return { planCount: plans.length, moveCount: moves.length };
      }),
    ),
});

export default test<Act, State, { readonly app: typeof transactionPlanHost }>({
  id: "transaction-plans-concurrency",
  maxSteps: 12,
  concurrency: 2,
  hosts: { app: transactionPlanHost },
  state: () => ({ activeClaim: undefined, appended: 0 }),
  choices(): Array<Choice<Act>> {
    return [
      choice<Act>({ op: "loadPlan" }, 2),
      choice<Act>({ op: "appendMove", player: "p1" }, 2),
      choice<Act>({ op: "appendMove", player: "p2" }, 2),
      choice<Act>({ op: "claimRun" }, 2),
      choice<Act>({ op: "releaseRun" }, 2),
    ];
  },
  act(w, action) {
    w.hosts.app.send(action);
  },
  reply(w, _sent, rawReply) {
    if (!isReply(rawReply)) {
      return;
    }
    assert(
      rawReply.ok,
      "no-transaction-plan-error",
      `Unexpected transaction plan error: ${rawReply.ok ? "" : `${rawReply.tag} (${rawReply.detail})`}`,
    );
    if (rawReply.op === "appendMove") {
      w.state.appended += 1;
    }
  },
  check(w) {
    const snap = w.snapshots.app;
    assert(
      snap.planCount <= 1,
      "at-most-one-plan-per-team",
      `Expected at most 1 plan per team, found ${String(snap.planCount)}`,
    );
    expect(snap.moveCount, "no-lost-appended-moves").toEqual(w.state.appended);
  },
});
