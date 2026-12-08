import type { Command } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { AuthenticationRequired } from "#ui/api/AppApi.ts";
import { AuthPage } from "#ui/pages/AuthPage.ts";
import { ConnectionsPage } from "#ui/pages/ConnectionsPage.ts";
import { TeamsPage } from "#ui/pages/TeamsPage.ts";
import { TransactionsPage } from "#ui/pages/TransactionsPage.ts";

function isIssuedEffectCommand(
  value: unknown,
): value is Command.Issued<unknown, unknown, unknown, "Effect", unknown> {
  return typeof value === "object" && value !== null;
}

function firstCommand(story: {
  readonly pending: ReadonlyArray<{ readonly command: unknown }>;
}): Command.Issued<unknown, unknown, unknown, "Effect", unknown> {
  const entry = story.pending[0];
  if (entry === undefined || !isIssuedEffectCommand(entry.command)) {
    throw new Error("Expected at least one pending command");
  }
  return entry.command;
}

describe("AuthPage stories", () => {
  it("walks email validation, OTP send, resend cooldown, wrong code, and switching email", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const story = yield* Story.make(AuthPage, { redirect: "/teams" });
          expect(story.model.phase).toBe("email");

          story.keepPending("methods");
          story.send({ _tag: "EmailChanged", value: "not-an-email" });
          story.send({ _tag: "SubmitEmail" });
          expect(story.model.phase).toBe("email");
          expect(story.model.showEmailProblem).toBe(true);
          expect(story.pending).toHaveLength(0);

          story.send({ _tag: "EmailChanged", value: "player@example.com" });
          story.send({ _tag: "SubmitEmail" });
          expect(story.model.phase).toBe("sendingCode");
          expect(story.pending).toHaveLength(1);

          story.keepPending(firstCommand(story));
          story.send({ _tag: "SubmitEmail" });
          expect(story.pending).toHaveLength(1);

          story.resolve(firstCommand(story), { _tag: "Sent" });
          expect(story.model.phase).toBe("code");
          expect(story.model.sentTo).toBe("player@example.com");
          expect(story.model.resendSeconds).toBeGreaterThan(0);

          story.send({ _tag: "ResendCode" });
          expect(story.model.phase).toBe("code");
          expect(story.pending).toHaveLength(0);

          story.send({ _tag: "CodeChanged", value: "12a34b56789" });
          expect(story.model.code).toBe("123456");

          story.send({ _tag: "SubmitCode" });
          expect(story.model.phase).toBe("verifying");
          expect(story.pending).toHaveLength(1);

          story.resolve(firstCommand(story), {
            _tag: "Rejected",
            reason: { type: "code_invalid" },
          });
          expect(story.model.phase).toBe("code");
          expect(story.model.codeRejection).toEqual({ type: "code_invalid" });

          story.send({ _tag: "UseDifferentEmail" });
          expect(story.model.phase).toBe("email");
          expect(story.pending).toHaveLength(1);
          story.resolve(firstCommand(story), undefined);
          expect(story.pending).toHaveLength(0);
        }),
      ),
    ));

  it("enables resend once cooldown ticks to zero and recovers from send failure", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const story = yield* Story.make(AuthPage, { redirect: "/account" });
          story.keepPending("methods");

          story.send({ _tag: "EmailChanged", value: "player@example.com" });
          story.send({ _tag: "SubmitEmail" });
          story.resolve(firstCommand(story), { _tag: "Sent" });

          const ticks = story.model.resendSeconds;
          for (let index = 0; index < ticks; index += 1) {
            story.send({ _tag: "ResendTick" });
          }
          expect(story.model.resendSeconds).toBe(0);

          story.send({ _tag: "ResendCode" });
          expect(story.model.phase).toBe("resendingCode");
          expect(story.pending).toHaveLength(1);

          story.resolve(firstCommand(story), {
            _tag: "Failed",
            reason: { type: "email_unavailable" },
          });
          expect(story.model.phase).toBe("code");
          expect(story.model.codeOutcome).toEqual({
            type: "sendFailed",
            reason: { type: "email_unavailable" },
          });
        }),
      ),
    ));
});

describe("ConnectionsPage stories", () => {
  it("tracks hosted-linking start, streaming updates, and completion", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const story = yield* Story.make(ConnectionsPage, { provider: "yahoo" });
          expect(story.pending).toHaveLength(1);

          story.resolve(firstCommand(story), { _tag: "Start" });
          expect(story.model.starting).toBe(true);
          expect(story.model.status).toBe("starting");
          expect(story.pending).toHaveLength(1);

          story.resolve(firstCommand(story), {
            session: {
              id: "sess-1",
              expiresAt: "2026-12-02T06:00:00.000Z",
            },
            streamPath: "/api/connections/hosted-linking/stream?session=sess-1",
            viewport: "desktop",
          });
          expect(story.model.starting).toBe(false);
          expect(story.model.sessionId).toBe("sess-1");
          expect(story.model.streamPath).toContain("sess-1");

          story.send({ _tag: "StreamStatus", status: "waiting" });
          story.send({ _tag: "StreamFrame", url: "data:image/png;base64,AAAA" });
          expect(story.model.status).toBe("waiting");
          expect(story.model.frameUrl).toBe("data:image/png;base64,AAAA");

          story.send({ _tag: "StreamReady" });
          expect(story.model.ready).toBe(true);
          expect(story.model.sessionId).toBeUndefined();
          expect(story.model.streamPath).toBeUndefined();
          expect(story.pending).toHaveLength(1);
          story.resolve(firstCommand(story), undefined);
          expect(story.pending).toHaveLength(1);
          story.resolve(firstCommand(story), undefined);
          expect(story.pending).toHaveLength(0);
        }),
      ),
    ));

  it("clears active session and dispatches cancel command on Cancel", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const story = yield* Story.make(ConnectionsPage, { provider: "yahoo" });
          story.resolve(firstCommand(story), { _tag: "Start" });
          story.resolve(firstCommand(story), {
            session: {
              id: "sess-2",
              expiresAt: "2026-12-02T06:00:00.000Z",
            },
            streamPath: "/api/connections/hosted-linking/stream?session=sess-2",
            viewport: "phone",
          });
          expect(story.model.viewportProfile).toBe("phone");

          story.send({ _tag: "Cancel" });
          expect(story.model.sessionId).toBeUndefined();
          expect(story.model.streamPath).toBeUndefined();
          expect(story.pending).toHaveLength(1);
          story.resolve(firstCommand(story), undefined);
          expect(story.pending).toHaveLength(0);
        }),
      ),
    ));
});

describe("TransactionsPage stories", () => {
  it("tracks earlier toggle, busyKey lifecycle, and mutation failure recovery", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const story = yield* Story.make(TransactionsPage, {});
          expect(story.model.showEarlier).toBe(false);
          expect(story.model.busyKeys).toEqual([]);
          expect(story.model.completedKeys).toEqual([]);

          story.keepPending("counts");
          story.keepPending("timingPreference");
          story.keepPending("timeline");

          story.send({ _tag: "ToggleEarlier" });
          expect(story.model.showEarlier).toBe(true);
          story.keepPending("ended");

          story.send({
            _tag: "RunNow",
            key: "group-1",
            team: "team-1",
            moves: ["move-1", "move-2"],
          });
          expect(story.model.busyKeys).toEqual(["group-1"]);
          expect(story.pending).toHaveLength(1);

          story.resolve(firstCommand(story), {
            status: "confirmed",
            confirmed: ["move-1", "move-2"],
            counts: { moves: 2, executed: 2, pending: 0, failed: 0, skipped: 0, unknown: 0 },
            refusals: [],
          });
          expect(story.model.busyKeys).toEqual([]);
          expect(story.model.completedKeys).toEqual(["group-1"]);

          story.send({ _tag: "DiscardMove", key: "move-3", team: "team-1", move: "move-3" });
          expect(story.model.busyKeys).toEqual(["move-3"]);
          expect(story.pending).toHaveLength(1);

          story.fail(firstCommand(story), AuthenticationRequired.make({}));
          expect(story.model.busyKeys).toEqual([]);
          expect(story.model.feedback?.needsSignIn).toBe(true);
        }),
      ),
    ));
});

describe("TeamsPage stories", () => {
  it("defers TeamCardsQuery until CardsEnabled and pairs pending control state", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const story = yield* Story.make(TeamsPage, {});
          expect(story.model.cardsEnabled).toBe(false);
          expect(story.model.refreshState).toBe("idle");
          expect(story.pending).toHaveLength(1);

          story.keepPending("teams");
          story.resolve(firstCommand(story), undefined);
          expect(story.model.cardsEnabled).toBe(true);
          story.keepPending("cards");

          story.send({ _tag: "RefreshTeams" });
          expect(story.model.refreshState).toBe("working");
          expect(story.pending).toHaveLength(1);

          story.keepPending(firstCommand(story));
          story.send({ _tag: "RefreshTeams" });
          expect(story.pending).toHaveLength(1);

          story.resolve(firstCommand(story), {
            teams: [],
            refreshedConnections: 1,
            failedConnections: 0,
          });
          expect(story.model.refreshState).toBe("done");

          story.send({ _tag: "ControlTeam", team: "team-1", action: "enable" });
          expect(story.model.pendingControlTeamId).toBe("team-1");
          expect(story.model.pendingControlAction).toBe("enable");
          expect(story.pending).toHaveLength(1);

          story.resolve(firstCommand(story), { status: "enabled" });
          expect(story.model.pendingControlTeamId).toBeUndefined();
          expect(story.model.pendingControlAction).toBeUndefined();
        }),
      ),
    ));
});
