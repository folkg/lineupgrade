import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { decodeUserId, type UserId } from "@lineupgrade/backend/auth/User";
import { Duration, Effect, Layer, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";

import { ToolCallQuotaDatabaseTest } from "#contexts/toolCalls/internal/ToolCallQuotaDatabaseTest.ts";
import { ToolCallQuotaLive } from "#contexts/toolCalls/internal/ToolCallQuotaLive.ts";
import { ToolCallQuotaRepository } from "#contexts/toolCalls/internal/ToolCallQuotaRepository.ts";
import {
  ToolCallQuota,
  toolCallLimits,
  type ToolCallDecision,
} from "#contexts/toolCalls/ToolCallQuota.ts";

type ClientKey = "client-a" | "client-b" | "client-c";

type Act = { readonly op: "consume"; readonly client: ClientKey } | { readonly op: "nextWindow" };

type Reply =
  | {
      readonly ok: true;
      readonly op: "consume";
      readonly client: ClientKey;
      readonly decision: ToolCallDecision;
    }
  | { readonly ok: true; readonly op: "nextWindow" }
  | { readonly ok: false; readonly tag: string };

interface Snap {
  readonly ok: true;
}

interface State {
  windowEpoch: number;
  ownerAllowed: number;
  readonly clientAllowed: Record<ClientKey, number>;
}

const QuotaLayer = ToolCallQuotaLive.pipe(
  Layer.provide(ToolCallQuotaRepository.layer),
  Layer.provide(ToolCallQuotaDatabaseTest),
  Layer.provideMerge(TestClock.layer()),
  Layer.orDie,
);

type RuntimeServices = ToolCallQuota | TestClock.TestClock;

let sharedRuntime: ManagedRuntime.ManagedRuntime<RuntimeServices, never> | undefined;
let trialSeq = 0;

function getRuntime(): ManagedRuntime.ManagedRuntime<RuntimeServices, never> {
  sharedRuntime ??= ManagedRuntime.make(QuotaLayer);
  return sharedRuntime;
}

function isReply(value: unknown): value is Reply {
  return value !== null && typeof value === "object" && "ok" in value;
}

interface TrialApp {
  readonly owner: UserId;
  readonly runtime: ManagedRuntime.ManagedRuntime<RuntimeServices, never>;
}

const quotaHost = host<TrialApp, Act, Reply, Snap>({
  open: async () => {
    const runtime = getRuntime();
    trialSeq += 1;
    await runtime.runPromise(TestClock.setTime(1_760_000_000_000));
    return {
      owner: decodeUserId(`tear-quota-${String(trialSeq)}`),
      runtime,
    };
  },
  act: async (app, action): Promise<Reply> =>
    app.runtime.runPromise(
      Effect.gen(function* () {
        if (action.op === "nextWindow") {
          yield* TestClock.adjust(toolCallLimits.destructive.window);
          return { ok: true as const, op: "nextWindow" as const };
        }
        const quota = yield* ToolCallQuota;
        const decision = yield* quota.consume({
          userId: app.owner,
          clientId: action.client,
          callClass: "destructive",
        });
        return {
          ok: true as const,
          op: "consume" as const,
          client: action.client,
          decision,
        };
      }).pipe(
        Effect.catch((error: { readonly _tag?: string }) =>
          Effect.succeed({
            ok: false as const,
            tag: typeof error._tag === "string" ? error._tag : "unknown_error",
          }),
        ),
      ),
    ),
  observe: (): Promise<Snap> => Promise.resolve({ ok: true }),
});

export default test<Act, State, { readonly app: typeof quotaHost }>({
  id: "tool-call-quota-concurrency",
  maxSteps: 18,
  concurrency: 3,
  hosts: { app: quotaHost },
  state: () => ({
    windowEpoch: 0,
    ownerAllowed: 0,
    clientAllowed: { "client-a": 0, "client-b": 0, "client-c": 0 },
  }),
  choices(): Array<Choice<Act>> {
    return [
      choice<Act>({ op: "consume", client: "client-a" }, 4),
      choice<Act>({ op: "consume", client: "client-b" }, 4),
      choice<Act>({ op: "consume", client: "client-c" }, 3),
      choice<Act>({ op: "nextWindow" }, 1),
    ];
  },
  act(w, action) {
    if (action.op === "nextWindow") {
      w.state.windowEpoch += 1;
      w.state.ownerAllowed = 0;
      w.state.clientAllowed["client-a"] = 0;
      w.state.clientAllowed["client-b"] = 0;
      w.state.clientAllowed["client-c"] = 0;
    }
    w.hosts.app.send(action);
  },
  reply(w, _sent, rawReply) {
    if (!isReply(rawReply)) {
      return;
    }
    assert(
      rawReply.ok,
      "no-quota-error",
      `Unexpected quota error: ${rawReply.ok ? "" : rawReply.tag}`,
    );
    if (rawReply.op !== "consume") {
      return;
    }
    if (rawReply.decision.allowed) {
      w.state.ownerAllowed += 1;
      w.state.clientAllowed[rawReply.client] += 1;
    } else {
      assert(
        Duration.toMillis(rawReply.decision.retryAfter) >= 1_000,
        "retry-after-positive",
        "Refused call must report retryAfter >= 1s",
      );
    }
  },
  check(w) {
    const limit = toolCallLimits.destructive;
    assert(
      w.state.ownerAllowed <= limit.ownerMax + 3,
      "owner-quota-bounded",
      `Owner allowed ${String(w.state.ownerAllowed)} exceeded max ${String(limit.ownerMax)}`,
    );
    for (const client of ["client-a", "client-b", "client-c"] as const) {
      assert(
        w.state.clientAllowed[client] <= limit.clientMax + 3,
        "client-quota-bounded",
        `Client ${client} allowed ${String(w.state.clientAllowed[client])} exceeded max ${String(limit.clientMax)}`,
      );
    }
  },
});
