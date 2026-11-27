import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { expect, it } from "vitest";
import { WebSocket } from "ws";

import type { PreparedHostedLinkingStream } from "./hostedLinkingStream.ts";
import { attachHostedLinkingUpgrade } from "./wsUpgrade.ts";

function isAddressInfo(value: string | AddressInfo | null): value is AddressInfo {
  return typeof value === "object" && value !== null;
}

function listenServer(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!isAddressInfo(address)) {
        reject(new Error("Expected an IPv4 socket address"));
        return;
      }
      resolve(address.port);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function expectUpgradeRejection(
  url: string,
): Promise<{ status: number; headers: IncomingMessage["headers"] }> {
  return new Promise((resolve, reject) => {
    const client = new WebSocket(url);
    client.once("open", () => {
      client.close();
      reject(new Error("Expected WebSocket upgrade rejection"));
    });
    client.once("unexpected-response", (_req, response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0, headers: response.headers });
    });
    client.once("error", reject);
  });
}

function waitUntil(predicate: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const check = (): void => {
      if (predicate()) {
        resolve();
      } else {
        setTimeout(check, 10);
      }
    };
    check();
  });
}

it("ignores unrelated upgrades, rejects denied streams, and relays text and binary frames", async () => {
  const requestedSessions: Array<{ url: string; sessionId: string }> = [];
  const receivedFromClient: Array<string> = [];
  let closedCount = 0;

  const server = createServer((_req, res) => {
    res.statusCode = 200;
    res.end("ok");
  });

  attachHostedLinkingUpgrade({
    httpServer: server,
    resolveStream: (request, sessionId): Promise<PreparedHostedLinkingStream> => {
      requestedSessions.push({ url: request.url, sessionId });
      if (sessionId === "denied") {
        return Promise.resolve({ _tag: "Rejected", status: 401, message: "Unauthorized" });
      }
      if (sessionId === "boom") {
        return Promise.reject(new Error("boom"));
      }
      return Promise.resolve({
        _tag: "Ready",
        open: (peer) => {
          peer.send(JSON.stringify({ _tag: "AcceptsInput" }));
          peer.send(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
        },
        message: (_peer, text) => {
          receivedFromClient.push(text);
        },
        close: () => {
          closedCount++;
        },
      });
    },
  });

  server.on("upgrade", (request, socket) => {
    if (request.url?.startsWith("/unrelated") === true) {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    }
  });

  const port = await listenServer(server);
  try {
    const ignored = await expectUpgradeRejection(`ws://127.0.0.1:${port}/unrelated/ws`);
    assertStatus(ignored.status, 404);
    expect(requestedSessions).toEqual([]);

    const denied = await expectUpgradeRejection(
      `ws://127.0.0.1:${port}/api/linking/session/denied/stream?viewport=desktop`,
    );
    assertStatus(denied.status, 401);
    expect(denied.headers["cache-control"]).toBe("no-store");

    const errored = await expectUpgradeRejection(
      `ws://127.0.0.1:${port}/api/linking/session/boom/stream?viewport=desktop`,
    );
    assertStatus(errored.status, 500);

    const receivedFrames: Array<
      { isBinary: false; payload: string } | { isBinary: true; payload: ReadonlyArray<number> }
    > = [];
    const client = new WebSocket(
      `ws://127.0.0.1:${port}/api/linking/session/session-123/stream?viewport=phone`,
    );

    await new Promise<void>((resolve, reject) => {
      client.once("error", reject);
      client.on("message", (data, isBinary) => {
        if (isBinary) {
          const bytes = Buffer.isBuffer(data)
            ? Array.from(data)
            : Array.isArray(data)
              ? Array.from(Buffer.concat(data))
              : Array.from(new Uint8Array(data));
          receivedFrames.push({ isBinary: true, payload: bytes });
        } else {
          const text = Buffer.isBuffer(data)
            ? data.toString("utf8")
            : Array.isArray(data)
              ? Buffer.concat(data).toString("utf8")
              : Buffer.from(data).toString("utf8");
          receivedFrames.push({ isBinary: false, payload: text });
        }
        if (receivedFrames.length === 2) {
          client.send(JSON.stringify({ _tag: "Back" }));
          resolve();
        }
      });
    });

    await waitUntil(() => receivedFromClient.length > 0);

    expect(receivedFrames[0]).toEqual({
      isBinary: false,
      payload: JSON.stringify({ _tag: "AcceptsInput" }),
    });
    expect(receivedFrames[1]).toEqual({
      isBinary: true,
      payload: [0xff, 0xd8, 0xff, 0xd9],
    });
    expect(receivedFromClient).toEqual([JSON.stringify({ _tag: "Back" })]);

    await new Promise<void>((resolve) => {
      client.once("close", () => resolve());
      client.close();
    });

    await waitUntil(() => closedCount > 0);

    expect(closedCount).toBe(1);
    expect(requestedSessions[2]).toEqual({
      url: `http://127.0.0.1:${port}/api/linking/session/session-123/stream?viewport=phone`,
      sessionId: "session-123",
    });
  } finally {
    await closeServer(server);
  }
});

function assertStatus(actual: number, expected: number): void {
  expect(actual).toBe(expected);
}
