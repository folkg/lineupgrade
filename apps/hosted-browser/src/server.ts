import { createServer } from "node:http";
import type { ServerResponse } from "node:http";

import { createHostedBrowser, type HostedBrowserHandle } from "@lineupgrade/hosted-browser/browser";
import {
  verifyHostedBrowserDescriptor,
  type HostedBrowserDescriptor,
} from "@lineupgrade/hosted-browser/descriptor";
import type { EgressRefusal } from "@lineupgrade/hosted-browser/egress";
import {
  encodeTransportMessage,
  parseHostedBrowserInput,
  type HostedBrowserFailure,
  type HostedBrowserInput,
  type HostedBrowserSessionCookie,
  type HostedBrowserTransportMessage,
} from "@lineupgrade/hosted-browser/protocol";
import type { TrustedDeviceProbeResult } from "@lineupgrade/hosted-browser/trustedDevice";
import { WebSocketServer, WebSocket } from "ws";
import type { RawData } from "ws";
const descriptorTimeoutMillis = 5_000;
const shutdownTimeoutMillis = 4_000;
const maximumInputMessages = 2_000;
const maximumPendingInputs = 64;
const maximumSeenSessions = 10_000;
const sessionPath = "/session";
export type HostedBrowserServiceOptions = {
  readonly descriptorKey: string;
  readonly fixtureOrigin?: string;
  readonly profileRoot?: string;
  readonly chromiumSandbox?: boolean;
  readonly trustedDeviceProbe?: boolean;
  readonly onSessionCookies?: (cookies: ReadonlyArray<HostedBrowserSessionCookie>) => void;
  readonly onTrustedDeviceProbe?: (result: TrustedDeviceProbeResult) => void;
  readonly log?: (event: HostedBrowserSessionEvent) => void;
};
export type HostedBrowserService = {
  readonly listen: (port: number) => Promise<number>;
  readonly close: () => Promise<void>;
};
type HostedBrowserSessionOutcome =
  | "captured"
  | "cancelled"
  | "expired"
  | "failed"
  | "rejected"
  | "shutdown";
export type HostedBrowserSessionEvent = {
  readonly event: "hosted_browser.session";
  readonly outcome: HostedBrowserSessionOutcome;
  readonly durationMillis: number;
  readonly sessionId?: string;
  readonly failure?: HostedBrowserFailure;
  readonly refused?: ReadonlyArray<EgressRefusal>;
};
type HostedBrowserSessionCookieEvent = {
  readonly event: "hosted_browser.session_cookies";
  readonly cookies: ReadonlyArray<HostedBrowserSessionCookie>;
};
type HostedBrowserTrustedDeviceEvent = {
  readonly event: "hosted_browser.trusted_device_probe";
  readonly cookieSummaries: TrustedDeviceProbeResult["cookieSummaries"];
  readonly signedIn: boolean;
  readonly issuedSession: boolean;
  readonly error?: TrustedDeviceProbeResult["error"];
};
type HostedBrowserLogEvent =
  | HostedBrowserSessionEvent
  | HostedBrowserSessionCookieEvent
  | HostedBrowserTrustedDeviceEvent;
export function createHostedBrowserService(
  options: HostedBrowserServiceOptions,
): HostedBrowserService {
  const browser = createHostedBrowser({
    profileRoot: options.profileRoot,
    chromiumSandbox: options.chromiumSandbox,
    trustedDeviceProbe: options.trustedDeviceProbe,
  });
  const log = options.log ?? writeLog;
  const seenSessions = new Map<string, number>();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1_024 });
  let live: LiveSession | undefined;
  const pendingCloses = new Set<Promise<void>>();
  const pendingSessions = new Set<Promise<void>>();
  let shuttingDown = false;
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/healthz") {
      respond(response, 200, { status: shuttingDown ? "stopping" : "ready" });
      return;
    }
    respond(response, 404, { status: "not_found" });
  });
  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    let pathname: string;
    try {
      pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== sessionPath || shuttingDown) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (peer) => {
      sockets.emit("connection", peer, request);
    });
  });
  sockets.on("connection", (peer) => {
    acceptSession(peer);
  });
  function acceptSession(peer: WebSocket): void {
    const startedAt = Date.now();
    const reject = (outcome: HostedBrowserSessionOutcome, code: number, reason: string): void => {
      log({ event: "hosted_browser.session", outcome, durationMillis: Date.now() - startedAt });
      peer.close(code, reason);
    };
    const descriptorTimer = setTimeout(() => {
      reject("rejected", 1008, "Session descriptor required");
    }, descriptorTimeoutMillis);
    const onPendingError = (): void => {
      clearTimeout(descriptorTimer);
    };
    const onPendingClose = (): void => {
      clearTimeout(descriptorTimer);
      peer.off("error", onPendingError);
    };
    peer.on("error", onPendingError);
    peer.once("close", onPendingClose);
    peer.once("message", (data: RawData, isBinary: boolean) => {
      clearTimeout(descriptorTimer);
      peer.off("close", onPendingClose);
      peer.off("error", onPendingError);
      const now = Date.now();
      pruneSeenSessions(seenSessions, now);
      const text = isBinary ? undefined : textOf(data);
      const descriptor =
        text === undefined
          ? undefined
          : verifyHostedBrowserDescriptor(options.descriptorKey, text, now);
      if (descriptor === undefined) {
        reject("rejected", 1008, "Invalid session descriptor");
        return;
      }
      if (seenSessions.has(descriptor.sessionId)) {
        reject("rejected", 1008, "Session descriptor already used");
        return;
      }
      if (live !== undefined) {
        log({
          event: "hosted_browser.session",
          outcome: "rejected",
          durationMillis: Date.now() - startedAt,
          sessionId: descriptor.sessionId,
          failure: "browser_unavailable",
        });
        peer.close(1013, "The hosted browser is busy");
        return;
      }
      seenSessions.set(descriptor.sessionId, descriptor.expiresAt);
      const session = runSession(peer, descriptor, startedAt);
      pendingSessions.add(session);
      void session.finally(() => pendingSessions.delete(session));
    });
  }
  async function runSession(
    peer: WebSocket,
    descriptor: HostedBrowserDescriptor,
    startedAt: number,
  ): Promise<void> {
    let inputCount = 0;
    let terminal: HostedBrowserSessionOutcome | undefined;
    let handle: HostedBrowserHandle | undefined;
    const refused: EgressRefusal[] = [];
    const pendingInputs: HostedBrowserInput[] = [];
    const handleReady = Promise.withResolvers<void>();
    const closeHandle = (): Promise<void> => {
      const closing = handle?.close().catch(() => undefined) ?? Promise.resolve();
      pendingCloses.add(closing);
      void closing.finally(() => pendingCloses.delete(closing));
      return closing;
    };
    const liveSession: LiveSession = {
      sessionId: descriptor.sessionId,
      startedAt,
      stop: () => settle("shutdown"),
      close: async () => {
        await handleReady.promise;
        await closeHandle();
      },
    };
    live = liveSession;
    const settle = (outcome: HostedBrowserSessionOutcome, failure?: HostedBrowserFailure): void => {
      if (terminal !== undefined) {
        return;
      }
      terminal = outcome;
      if (live === liveSession) {
        live = undefined;
      }
      log({
        event: "hosted_browser.session",
        outcome,
        durationMillis: Date.now() - startedAt,
        sessionId: descriptor.sessionId,
        ...(failure === undefined ? {} : { failure }),
        ...(refused.length === 0 ? {} : { refused: [...refused] }),
      });
      peer.removeAllListeners("message");
    };
    const send = (message: HostedBrowserTransportMessage): void => {
      if (peer.readyState === WebSocket.OPEN) {
        peer.send(encodeTransportMessage(message));
      }
    };
    peer.on("message", (data, isBinary) => {
      inputCount++;
      if (inputCount > maximumInputMessages) {
        peer.close(1008, "Too many control messages");
        return;
      }
      const text = isBinary ? undefined : textOf(data);
      const input = text === undefined ? undefined : parseHostedBrowserInput(text);
      if (input === undefined) {
        return;
      }
      if (handle === undefined) {
        if (pendingInputs.length < maximumPendingInputs) {
          pendingInputs.push(input);
        }
        return;
      }
      handle.input(input);
    });
    peer.on("close", () => {
      if (terminal !== undefined) {
        return;
      }
      settle("cancelled");
      void closeHandle();
    });
    peer.on("error", () => {
      if (terminal !== undefined) {
        return;
      }
      settle("cancelled");
      void closeHandle();
    });
    try {
      handle = await browser.open(
        {
          id: descriptor.sessionId,
          provider: descriptor.provider,
          expiresAt: descriptor.expiresAt,
          loginUrl: descriptor.loginUrl,
          viewport: descriptor.viewport,
          ...(options.fixtureOrigin === undefined ? {} : { fixtureOrigin: options.fixtureOrigin }),
        },
        {
          onFrame: (frame) => {
            if (peer.readyState === WebSocket.OPEN) {
              peer.send(frame, { binary: true });
            }
          },
          onStatus: (status) => send({ _tag: "Status", status }),
          onAcceptsInput: () => send({ _tag: "AcceptsInput" }),
          onRefused: (refusal, visible) => {
            refused.push(refusal);
            if (visible) {
              send({ _tag: "Refused", host: refusal.host, reason: refusal.reason });
            }
          },
          onCaptured: (cookieHeader) => {
            send({ _tag: "Captured", session: cookieHeader });
            settle("captured");
            peer.close(1000, "Captured");
          },
          onSessionCookies: (cookies) => {
            if (options.onSessionCookies === undefined) {
              writeLog({ event: "hosted_browser.session_cookies", cookies });
            } else {
              options.onSessionCookies(cookies);
            }
          },
          onTrustedDeviceProbe: (result) => {
            if (options.onTrustedDeviceProbe === undefined) {
              writeLog({ event: "hosted_browser.trusted_device_probe", ...result });
            } else {
              options.onTrustedDeviceProbe(result);
            }
          },
          onFailure: (reason) => {
            send({ _tag: "Failed", reason });
            settle("failed", reason);
            peer.close(1011, "Browser failed");
          },
          onExpired: () => {
            send({ _tag: "Expired" });
            settle("expired");
            peer.close(1000, "Expired");
          },
        },
      );
      for (const input of pendingInputs) {
        handle.input(input);
      }
      pendingInputs.length = 0;
      if (terminal !== undefined) {
        await closeHandle();
      }
    } catch {
      if (terminal === undefined) {
        send({ _tag: "Failed", reason: "browser_unavailable" });
        settle("failed", "browser_unavailable");
        peer.close(1011, "Browser unavailable");
      }
    } finally {
      handleReady.resolve();
    }
  }
  return {
    listen: (port) =>
      new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "0.0.0.0", () => {
          const address = server.address();
          if (address === null || typeof address === "string") {
            reject(new Error("The hosted browser service did not bind a port"));
            return;
          }
          resolve(address.port);
        });
      }),
    close: async () => {
      shuttingDown = true;
      const active = live;
      if (active !== undefined) {
        live = undefined;
        active.stop();
        await Promise.race([
          active.close(),
          new Promise<void>((resolve) => setTimeout(resolve, shutdownTimeoutMillis)),
        ]);
      }
      for (const client of sockets.clients) {
        client.close(1001, "Service shutting down");
      }
      await browser.closeAll().catch(() => undefined);
      await Promise.allSettled(pendingCloses);
      await Promise.allSettled(pendingSessions);
      for (const client of sockets.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
function respond(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}
function writeLog(event: HostedBrowserLogEvent): void {
  console.log(JSON.stringify(event));
}
function textOf(data: RawData): string | undefined {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  return undefined;
}
type LiveSession = {
  readonly sessionId: string;
  readonly startedAt: number;
  readonly stop: () => void;
  readonly close: () => Promise<void>;
};

function pruneSeenSessions(seenSessions: Map<string, number>, now: number): void {
  for (const [id, expiresAt] of seenSessions) {
    if (expiresAt <= now) {
      seenSessions.delete(id);
    }
  }
  while (seenSessions.size >= maximumSeenSessions) {
    const oldest = seenSessions.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    seenSessions.delete(oldest);
  }
}
