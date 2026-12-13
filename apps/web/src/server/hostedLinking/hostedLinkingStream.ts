import { AuthService } from "@lineupgrade/backend/auth/Auth";
import { UserId } from "@lineupgrade/backend/auth/User";
import {
  HostedLinking,
  HostedLinkingSessionId,
  HostedLinkingTicket,
} from "@lineupgrade/backend/connections/HostedLinking";
import { Config, Effect, Option, Schema } from "effect";
import { dual } from "effect/Function";

import {
  encodeHostedBrowserMessage,
  hostedBrowserLoginUrl,
  isHostedBrowserViewportProfile,
  parseHostedBrowserInput,
} from "#contracts/connections/hostedBrowserProtocol.ts";
import type {
  HostedBrowserFailure,
  HostedBrowserInput,
  HostedBrowserMessage,
  HostedBrowserViewportProfile,
} from "#contracts/connections/hostedBrowserProtocol.ts";
import { deploymentTarget } from "#deployment-target";
import { runBackend } from "#server/backendEntry.ts";

import type {
  HostedBrowserCallbacks,
  HostedBrowserHandle,
  HostedBrowserSession,
} from "./HostedBrowser.ts";
import { providerLoginConfig } from "./providerLogin.ts";

const maximumPendingInputs = 64;
const maximumStreamMessages = 500;
const maximumStreamMessageBytes = 4_096;

export type HostedLinkingStreamPeer = {
  readonly send: (data: string | Uint8Array) => void;
  readonly close: (code?: number, reason?: string) => void;
};

export type PreparedHostedLinkingStream =
  | {
      readonly _tag: "Rejected";
      readonly status: number;
      readonly message: string;
    }
  | {
      readonly _tag: "Ready";
      readonly open: (peer: HostedLinkingStreamPeer) => void;
      readonly message: (peer: HostedLinkingStreamPeer, text: string) => void;
      readonly close: () => void;
    };

export const prepareHostedLinkingStream: {
  (sessionId: string): (request: Request) => Promise<PreparedHostedLinkingStream>;
  (request: Request, sessionId: string): Promise<PreparedHostedLinkingStream>;
} = dual(2, (request: Request, sessionId: string): Promise<PreparedHostedLinkingStream> => {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return Promise.resolve(rejectUpgrade(426, "WebSocket upgrade is required."));
  }
  const url = new URL(request.url);
  const viewport = url.searchParams.get("viewport");
  if (!isHostedBrowserViewportProfile(viewport)) {
    return Promise.resolve(rejectUpgrade(400, "A browser viewport profile is required."));
  }
  const rawEntry = url.searchParams.get("entry");
  const entry = rawEntry === null || rawEntry === "" ? undefined : rawEntry;
  const ticket = hostedLinkingTicket(request.headers.get("cookie"));
  if (ticket === undefined) {
    return Promise.resolve(rejectUpgrade(401, "Unauthorized"));
  }
  return authorizeStream(request, sessionId, ticket, viewport, entry);
});

function authorizeStream(
  request: Request,
  sessionId: string,
  ticket: string,
  viewport: HostedBrowserViewportProfile,
  entry: string | undefined,
): Promise<PreparedHostedLinkingStream> {
  return runBackend(
    request,
    "hosted_linking.stream",
    Effect.gen(function* () {
      const auth = yield* AuthService;
      const session = yield* auth.getSession(request.headers);
      if (session === undefined) {
        return yield* Effect.fail("unauthorized");
      }
      const userId = yield* Schema.decodeEffect(UserId)(session.user.id);
      const hosted = yield* HostedLinking;
      const linking = yield* hosted.authorize(userId, {
        id: yield* Schema.decodeEffect(HostedLinkingSessionId)(sessionId),
        ticket,
      });
      const environment = yield* Config.Literals(
        ["development", "production", "test"],
        "APP_ENV",
      ).pipe(
        Config.orElse(() => Config.Literals(["development", "production", "test"], "NODE_ENV")),
        Config.withDefault("production"),
      );
      const fixtureOrigin = yield* Config.option(Config.String("HOSTED_BROWSER_FIXTURE_ORIGIN"));
      return { userId, linking, environment, fixtureOrigin };
    }).pipe(Effect.option),
  ).then((authorized) => {
    if (authorized._tag === "None") {
      return rejectUpgrade(401, "Unauthorized");
    }
    const { userId, linking, environment, fixtureOrigin } = authorized.value;
    const factory = deploymentTarget.hostedBrowser;
    if (factory === undefined) {
      return rejectUpgrade(501, "Hosted browser linking is unavailable");
    }
    if (entry !== undefined && hostedBrowserLoginUrl(linking.provider, entry) === undefined) {
      return rejectUpgrade(400, "Unknown sign-in entry for this provider");
    }
    const fixtureOriginOverride = Option.getOrUndefined(fixtureOrigin);
    const providerLogin = providerLoginConfig({
      environment,
      requestUrl: request.url,
      providerKey: linking.provider,
      ...(entry === undefined ? {} : { entry }),
      ...(fixtureOriginOverride === undefined ? {} : { fixtureOriginOverride }),
    });
    const browserSession: HostedBrowserSession = {
      id: linking.id,
      userId,
      provider: linking.provider,
      expiresAt: linking.expiresAt,
      loginUrl: providerLogin.loginUrl,
      viewport,
      ...(providerLogin.fixtureOrigin === undefined
        ? {}
        : { fixtureOrigin: providerLogin.fixtureOrigin }),
    };

    let browser: HostedBrowserHandle | undefined;
    const pendingInputs: HostedBrowserInput[] = [];
    let peerForHooks: HostedLinkingStreamPeer | undefined;
    let settled = false;
    let closed = false;
    let messageCount = 0;

    const send = (peer: HostedLinkingStreamPeer, message: HostedBrowserMessage): void => {
      try {
        peer.send(encodeHostedBrowserMessage(message));
      } catch {
        closed = true;
      }
    };
    const sendInput = (input: HostedBrowserInput): void => {
      if (browser === undefined) {
        if (pendingInputs.length < maximumPendingInputs) {
          pendingInputs.push(input);
        }
        return;
      }
      browser.input(input);
    };
    const settle = (): void => {
      settled = true;
    };
    const closeBrowser = (): Promise<void> => {
      const closing = browser?.close().catch(() => undefined) ?? Promise.resolve();
      browser = undefined;
      return closing;
    };
    const failStream = (
      peer: HostedLinkingStreamPeer,
      reason: HostedBrowserFailure,
    ): Promise<void> => {
      settle();
      send(peer, { _tag: "Failed", reason });
      return closeBrowser().then(() =>
        runBackend(
          request,
          "hosted_linking.fail",
          Effect.gen(function* () {
            const hosted = yield* HostedLinking;
            return yield* hosted.fail(userId, { id: linking.id }, providerFailureReason(reason));
          }).pipe(Effect.ignore),
        ).catch(() => undefined),
      );
    };

    const callbacks: HostedBrowserCallbacks = {
      onFrame: (frame) => {
        if (!closed) {
          try {
            peerForHooks?.send(frame);
          } catch {
            closed = true;
          }
        }
      },
      onMessage: (message) => {
        if (closed) {
          return;
        }
        const peer = peerForHooks;
        if (peer === undefined) {
          return;
        }
        if (message._tag === "Ready" || message._tag === "Failed" || message._tag === "Expired") {
          settle();
        }
        send(peer, message);
      },
      complete: (session) => {
        settle();
        return runBackend(
          request,
          "hosted_linking.complete",
          Effect.gen(function* () {
            const hosted = yield* HostedLinking;
            return yield* hosted.complete(userId, {
              id: linking.id,
              ticket,
              provider: linking.provider,
              session,
            });
          }).pipe(Effect.result),
        )
          .catch(() => undefined)
          .then((completed) => {
            if (completed === undefined || completed._tag === "Failure") {
              return {
                status: "failed" as const,
                reason:
                  completed === undefined
                    ? "completion_failed"
                    : completionFailure(completed.failure),
              };
            }
            return {
              status: "ready" as const,
              connectionId: completed.success.connection.id,
              teamsDiscovered: completed.success.teamsDiscovered,
            };
          });
      },
      fault: (reason) =>
        runBackend(
          request,
          "hosted_linking.fail",
          Effect.gen(function* () {
            const hosted = yield* HostedLinking;
            return yield* hosted.fail(userId, { id: linking.id }, providerFailureReason(reason));
          }).pipe(Effect.ignore),
        )
          .catch(() => undefined)
          .then(() => undefined),
      expire: () =>
        runBackend(
          request,
          "hosted_linking.expire",
          Effect.gen(function* () {
            const hosted = yield* HostedLinking;
            return yield* hosted.expire(userId, [{ id: linking.id }]);
          }).pipe(Effect.ignore),
        )
          .catch(() => undefined)
          .then(() => undefined),
    };

    return {
      _tag: "Ready",
      open: (peer) => {
        peerForHooks = peer;
        void factory
          .open(browserSession, callbacks)
          .then((opened) => {
            if (closed) {
              return opened.close();
            }
            browser = opened;
            for (const input of pendingInputs) {
              browser.input(input);
            }
            pendingInputs.length = 0;
            return undefined;
          })
          .catch(() => failStream(peer, "browser_unavailable"));
      },
      message: (peer, text) => {
        messageCount++;
        if (messageCount > maximumStreamMessages) {
          peer.close(1008, "Too many control messages");
          return;
        }
        if (text.length > maximumStreamMessageBytes) {
          peer.close(1008, "Control message is too large");
          return;
        }
        const parsed = parseHostedBrowserInput(text);
        if (parsed !== undefined) {
          sendInput(parsed);
        }
      },
      close: () => {
        closed = true;
        const wasSettled = settled;
        settled = true;
        void closeBrowser().then(() => {
          if (!wasSettled) {
            return runBackend(
              request,
              "hosted_linking.cancel",
              Effect.gen(function* () {
                const hosted = yield* HostedLinking;
                return yield* hosted.cancel(userId, [{ id: linking.id }]);
              }).pipe(Effect.ignore),
            ).catch(() => undefined);
          }
          return undefined;
        });
      },
    };
  });
}

function hostedLinkingTicket(cookieHeader: string | null): string | undefined {
  if (cookieHeader === null) {
    return undefined;
  }
  for (const entry of cookieHeader.split(";")) {
    const [name, value] = entry.split("=");
    if (name?.trim() === "lineupkeep_hosted_link" && value !== undefined) {
      return Option.getOrUndefined(Schema.decodeOption(HostedLinkingTicket)(value.trim()));
    }
  }
  return undefined;
}

function rejectUpgrade(status: number, message: string): PreparedHostedLinkingStream {
  return { _tag: "Rejected", status, message };
}

function providerFailureReason(
  failure: HostedBrowserFailure,
): "session_rejected" | "provider_unavailable" | "link_expired" | "persistence_failed" {
  switch (failure) {
    case "session_rejected":
      return "session_rejected";
    case "provider_unavailable":
      return "provider_unavailable";
    case "expired":
      return "link_expired";
    case "browser_unavailable":
    case "page_unavailable":
    case "completion_failed":
      return "persistence_failed";
  }
}

function completionFailure(error: unknown): HostedBrowserFailure {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    switch (error._tag) {
      case "connection.provider_rejected":
      case "hosted_linking.not_active":
      case "hosted_linking.ticket_rejected":
      case "hosted_linking.not_found":
        return "session_rejected";
      case "connection.provider_unavailable":
        return "provider_unavailable";
      case "connection.link_expired":
      case "hosted_linking.expired":
        return "expired";
    }
  }
  return "completion_failed";
}
