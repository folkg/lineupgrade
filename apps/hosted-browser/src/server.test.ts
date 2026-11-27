import { readdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { connect as connectSocket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EffectString, jsonString } from "@lineupkeep/collections";
import { signHostedBrowserDescriptor } from "@lineupkeep/hosted-browser/descriptor";
import {
  encodeHostedBrowserInput,
  parseTransportMessage,
  type HostedBrowserSessionCookie,
  type HostedBrowserStatus,
} from "@lineupkeep/hosted-browser/protocol";
import type { TrustedDeviceProbeResult } from "@lineupkeep/hosted-browser/trustedDevice";
import { Array as EffectArray, Order as EffectOrder } from "effect";
import { expect, it } from "vitest";
import { WebSocket } from "ws";
import type { RawData } from "ws";

import { createHostedBrowserService, type HostedBrowserSessionEvent } from "./server.ts";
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
const descriptorKey = "service-test-descriptor-key";
it("streams provider sign-in, captures the session, and removes the profile", async () => {
  const provider = await startServer(providerHandler);
  const profileRoot = await mkdtemp(join(tmpdir(), "lineupkeep-service-test-"));
  const events: HostedBrowserSessionEvent[] = [];
  const probes: TrustedDeviceProbeResult[] = [];
  const sessionCookies: Array<ReadonlyArray<HostedBrowserSessionCookie>> = [];
  const service = createHostedBrowserService({
    descriptorKey,
    fixtureOrigin: provider.url.origin,
    profileRoot,
    trustedDeviceProbe: true,
    onSessionCookies: (cookies) => sessionCookies.push(cookies),
    onTrustedDeviceProbe: (result) => probes.push(result),
    log: (event) => events.push(event),
  });
  const port = await service.listen(0);
  try {
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ready" });
    const session = {
      sessionId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a2",
      provider: "yahoo",
      expiresAt: Date.now() + 60_000,
      loginUrl: provider.url.href,
      viewport: "desktop" as const,
    };
    const client = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const clientClosed = closed(client);
    const statuses: HostedBrowserStatus[] = [];
    const frames: Array<Uint8Array> = [];
    const waiting = Promise.withResolvers<void>();
    const acceptsInput = Promise.withResolvers<void>();
    const captured = Promise.withResolvers<string>();
    client.on("message", (data, isBinary) => {
      if (isBinary) {
        const frame = rawDataBytes(data);
        if (frame !== undefined) {
          frames.push(frame);
        }
        return;
      }
      const message = parseTransportMessage(rawDataText(data) ?? "");
      if (message?._tag === "Status") {
        statuses.push(message.status);
        if (message.status === "waiting") {
          waiting.resolve();
        }
      }
      if (message?._tag === "AcceptsInput") {
        acceptsInput.resolve();
      }
      if (message?._tag === "Captured") {
        captured.resolve(message.session);
      }
    });
    await opened(client);
    client.send(signHostedBrowserDescriptor(descriptorKey, session));
    await waiting.promise;
    await acceptsInput.promise;
    client.send(encodeHostedBrowserInput({ _tag: "Text", text: "hosted-user" }));
    client.send(encodeHostedBrowserInput({ _tag: "Key", key: "Enter" }));
    expect(await captured.promise).toBe("T=temporary-session-token; Y=temporary-user-token");
    expect(frames.length).toBeGreaterThan(0);
    expect(statuses[0]).toBe("starting");
    expect(await clientClosed).toBe(1000);
    await waitForEmptyDirectory(profileRoot);
    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({ signedIn: false, issuedSession: false });
    expect(sessionCookies).toEqual([[{ name: "T" }, { name: "Y" }]]);
    expect(events.at(-1)).toMatchObject({ outcome: "captured" });
  } finally {
    await service.close();
    await closeServer(provider.server);
    await rm(profileRoot, { recursive: true, force: true });
  }
}, 60_000);
it("reports a refused identifier when the provider page shows its refusal", async () => {
  const provider = await startServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html>
<html><body><p>To use a Gmail address, sign in with Google.</p></body></html>`);
  });
  const profileRoot = await mkdtemp(join(tmpdir(), "lineupkeep-service-test-"));
  const service = createHostedBrowserService({
    descriptorKey,
    fixtureOrigin: provider.url.origin,
    profileRoot,
    log: () => undefined,
  });
  const port = await service.listen(0);
  try {
    const client = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const refused = Promise.withResolvers<void>();
    client.on("message", (data, isBinary) => {
      if (isBinary) {
        return;
      }
      const message = parseTransportMessage(rawDataText(data) ?? "");
      if (message?._tag === "Status" && message.status === "identifier-refused") {
        refused.resolve();
      }
    });
    await opened(client);
    client.send(
      signHostedBrowserDescriptor(descriptorKey, {
        sessionId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a7",
        provider: "yahoo",
        expiresAt: Date.now() + 60_000,
        loginUrl: provider.url.href,
        viewport: "desktop" as const,
      }),
    );
    await refused.promise;
    client.close(1000, "Test finished");
  } finally {
    await service.close();
    await closeServer(provider.server);
    await rm(profileRoot, { recursive: true, force: true });
  }
}, 60_000);
it("refuses non-public destinations, records all, and reports only the active page's host", async () => {
  let blockedRequests = 0;
  const blocked = await startServer((_request, response) => {
    blockedRequests++;
    response.writeHead(200, { "content-type": "image/gif" });
    response.end();
  });
  const provider = await startServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html>
<html>
  <body>
    <img src="http://169.254.169.254/latest/meta-data/" alt="">
    <img src="http://${blocked.url.host}/pixel" alt="">
    <img src="http://localhost:${blocked.url.port}/pixel" alt="">
  </body>
</html>`);
  });
  const profileRoot = await mkdtemp(join(tmpdir(), "lineupkeep-service-test-"));
  const events: HostedBrowserSessionEvent[] = [];
  const settled = Promise.withResolvers<HostedBrowserSessionEvent>();
  const service = createHostedBrowserService({
    descriptorKey,
    fixtureOrigin: provider.url.origin,
    profileRoot,
    log: (event) => {
      events.push(event);
      if (event.outcome === "cancelled") {
        settled.resolve(event);
      }
    },
  });
  const port = await service.listen(0);
  try {
    const client = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const clientClosed = closed(client);
    const waiting = Promise.withResolvers<void>();
    const seen: Array<{ host: string; reason: string }> = [];
    client.on("message", (data, isBinary) => {
      if (isBinary) {
        return;
      }
      const message = parseTransportMessage(rawDataText(data) ?? "");
      if (message?._tag === "Status" && message.status === "waiting") {
        waiting.resolve();
      }
      if (message?._tag === "Refused") {
        seen.push({ host: message.host, reason: message.reason });
      }
    });
    await opened(client);
    client.send(
      signHostedBrowserDescriptor(descriptorKey, {
        sessionId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a6",
        provider: "yahoo",
        expiresAt: Date.now() + 60_000,
        loginUrl: provider.url.href,
        viewport: "desktop" as const,
      }),
    );
    await waiting.promise;
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(seen).toEqual([{ host: "127.0.0.1", reason: "non_public_address" }]);
    expect(blockedRequests).toBe(0);
    client.close(1000, "Test finished");
    expect(await clientClosed).toBe(1000);
    const outcome = await settled.promise;
    expect(outcome.outcome).toBe("cancelled");
    expect(
      optionalArrayValue(
        optionalArrayValue(outcome.refused, (value) =>
          EffectArray.map(value, (refusal) => refusal.host),
        ),
        (value) => EffectArray.sort(value, EffectOrder.String),
      ),
    ).toEqual(["127.0.0.1", "169.254.169.254", "localhost"]);
    expect(
      optionalArrayValue(outcome.refused, (value) =>
        EffectArray.every(value, (refusal) => refusal.reason === "non_public_address"),
      ),
    ).toBe(true);
  } finally {
    await service.close();
    await closeServer(blocked.server);
    await closeServer(provider.server);
    await rm(profileRoot, { recursive: true, force: true });
  }
}, 60_000);
it("refuses forged descriptors, replayed sessions, and a second browser", async () => {
  const provider = await startServer(providerHandler);
  const profileRoot = await mkdtemp(join(tmpdir(), "lineupkeep-service-test-"));
  const service = createHostedBrowserService({
    descriptorKey,
    fixtureOrigin: provider.url.origin,
    profileRoot,
    log: () => undefined,
  });
  const port = await service.listen(0);
  try {
    const forged = new WebSocket(`ws://127.0.0.1:${port}/session`);
    await opened(forged);
    forged.send(jsonString({ payload: "forged", signature: "forged" }));
    expect(await closed(forged)).toBe(1008);
    const session = {
      sessionId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a3",
      provider: "yahoo",
      expiresAt: Date.now() + 60_000,
      loginUrl: provider.url.href,
      viewport: "desktop" as const,
    };
    const envelope = signHostedBrowserDescriptor(descriptorKey, session);
    const first = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const firstClosed = closed(first);
    const waiting = Promise.withResolvers<void>();
    first.on("message", (data, isBinary) => {
      if (isBinary) {
        return;
      }
      const message = parseTransportMessage(rawDataText(data) ?? "");
      if (message?._tag === "Status" && message.status === "waiting") {
        waiting.resolve();
      }
    });
    await opened(first);
    first.send(envelope);
    await waiting.promise;
    const replay = new WebSocket(`ws://127.0.0.1:${port}/session`);
    await opened(replay);
    replay.send(envelope);
    expect(await closed(replay)).toBe(1008);
    const competing = new WebSocket(`ws://127.0.0.1:${port}/session`);
    await opened(competing);
    competing.send(
      signHostedBrowserDescriptor(descriptorKey, {
        ...session,
        sessionId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a4",
      }),
    );
    expect(await closed(competing)).toBe(1013);
    first.close(1000, "Test finished");
    expect(await firstClosed).toBe(1000);
    await waitForEmptyDirectory(profileRoot);
  } finally {
    await service.close();
    await closeServer(provider.server);
    await rm(profileRoot, { recursive: true, force: true });
  }
}, 60_000);
it("destroys the browser and profile when the service stops", async () => {
  const provider = await startServer(providerHandler);
  const profileRoot = await mkdtemp(join(tmpdir(), "lineupkeep-service-test-"));
  const events: HostedBrowserSessionEvent[] = [];
  const service = createHostedBrowserService({
    descriptorKey,
    fixtureOrigin: provider.url.origin,
    profileRoot,
    log: (event) => events.push(event),
  });
  const port = await service.listen(0);
  try {
    const session = {
      sessionId: "018f79ea-7d86-7c18-9b4a-8b4d0c9164a5",
      provider: "yahoo",
      expiresAt: Date.now() + 60_000,
      loginUrl: provider.url.href,
      viewport: "desktop" as const,
    };
    const client = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const clientClosed = closed(client);
    const waiting = Promise.withResolvers<void>();
    client.on("message", (data, isBinary) => {
      if (isBinary) {
        return;
      }
      const message = parseTransportMessage(rawDataText(data) ?? "");
      if (message?._tag === "Status" && message.status === "waiting") {
        waiting.resolve();
      }
    });
    await opened(client);
    client.send(signHostedBrowserDescriptor(descriptorKey, session));
    await waiting.promise;
    await service.close();
    expect(await clientClosed).toBe(1001);
    await waitForEmptyDirectory(profileRoot);
    expect(events.at(-1)).toMatchObject({ outcome: "shutdown" });
  } finally {
    await service.close();
    await closeServer(provider.server);
    await rm(profileRoot, { recursive: true, force: true });
  }
}, 60_000);

it("survives malformed upgrade URLs and pre-descriptor socket errors without crashing", async () => {
  const provider = await startServer(providerHandler);
  const profileRoot = await mkdtemp(join(tmpdir(), "lineupkeep-service-test-"));
  const service = createHostedBrowserService({
    descriptorKey,
    fixtureOrigin: provider.url.origin,
    profileRoot,
    log: () => undefined,
  });
  const port = await service.listen(0);
  try {
    await new Promise<void>((resolve) => {
      const raw = connectSocket({ host: "127.0.0.1", port });
      raw.on("connect", () => {
        raw.write(
          "GET http://[invalid HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
        );
      });
      raw.on("close", () => resolve());
      raw.on("error", () => resolve());
    });

    const resetClient = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const resetClosed = closed(resetClient);
    await opened(resetClient);
    resetClient.terminate();
    await resetClosed;

    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ready" });
  } finally {
    await service.close();
    await closeServer(provider.server);
    await rm(profileRoot, { recursive: true, force: true });
  }
}, 60_000);

it("prunes expired session IDs after descriptor TTL elapses", async () => {
  const provider = await startServer(providerHandler);
  const profileRoot = await mkdtemp(join(tmpdir(), "lineupkeep-service-test-"));
  const service = createHostedBrowserService({
    descriptorKey,
    fixtureOrigin: provider.url.origin,
    profileRoot,
    log: () => undefined,
  });
  const port = await service.listen(0);
  try {
    const sharedSessionId = "018f79ea-7d86-7c18-9b4a-8b4d0c9164b9";
    const firstExpiresAt = Date.now() + 120;
    const first = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const firstClosed = closed(first);
    await opened(first);
    first.send(
      signHostedBrowserDescriptor(descriptorKey, {
        sessionId: sharedSessionId,
        provider: "yahoo",
        expiresAt: firstExpiresAt,
        loginUrl: provider.url.href,
        viewport: "desktop" as const,
      }),
    );
    expect(await firstClosed).toBe(1000);

    const remainingTtl = firstExpiresAt + 50 - Date.now();
    if (remainingTtl > 0) {
      await new Promise((resolve) => setTimeout(resolve, remainingTtl));
    }

    const second = new WebSocket(`ws://127.0.0.1:${port}/session`);
    const secondClosed = closed(second);
    const waiting = Promise.withResolvers<void>();
    second.once("close", (code, reason) =>
      waiting.reject(new Error(`Unexpected close ${String(code)}: ${reason.toString("utf8")}`)),
    );
    second.on("message", (data, isBinary) => {
      if (isBinary) {
        return;
      }
      const message = parseTransportMessage(rawDataText(data) ?? "");
      if (message?._tag === "Status" && message.status === "waiting") {
        waiting.resolve();
      }
    });
    await opened(second);
    second.send(
      signHostedBrowserDescriptor(descriptorKey, {
        sessionId: sharedSessionId,
        provider: "yahoo",
        expiresAt: Date.now() + 60_000,
        loginUrl: provider.url.href,
        viewport: "desktop" as const,
      }),
    );
    await waiting.promise;
    second.close(1000, "Pruned test done");
    expect(await secondClosed).toBe(1000);
  } finally {
    await service.close();
    await closeServer(provider.server);
    await rm(profileRoot, { recursive: true, force: true });
  }
}, 60_000);
async function providerHandler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method === "POST") {
    request.setEncoding("utf8");
    let body = "";
    for await (const chunk of request) {
      body += chunk;
    }
    if (!EffectString.includes(body, "persistent=y")) {
      response.writeHead(400, { "content-type": "text/plain" });
      response.end("Stay signed in was not selected");
      return;
    }
    response.writeHead(200, {
      "content-type": "text/html",
      "set-cookie": [
        "T=temporary-session-token; Path=/; HttpOnly; SameSite=Lax",
        "Y=temporary-user-token; Path=/; HttpOnly; SameSite=Lax",
      ],
    });
    response.end("<html><body>Signed in</body></html>");
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end(`<!doctype html>
<html>
  <body>
    <form method="POST" action="/signed-in">
      <label>Username <input name="username" autofocus autocomplete="off"></label>
      <label>Stay signed in <input id="persistent" name="persistent" type="checkbox" value="y"></label>
      <button type="submit">Sign in</button>
    </form>
  </body>
</html>`);
}
function startServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>,
): Promise<{ readonly server: Server; readonly url: URL }> {
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      void handler(request, response);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("The test server has no loopback port"));
        return;
      }
      resolve({ server, url: new URL(`http://127.0.0.1:${address.port}/`) });
    });
  });
}
function closeServer(server: Server): Promise<void> {
  return new Promise<void>((resolve) => server.close(() => resolve()));
}
function opened(socket: WebSocket): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
}
function closed(socket: WebSocket): Promise<number> {
  return new Promise<number>((resolve) => {
    socket.once("close", (code) => resolve(code));
  });
}
async function waitForEmptyDirectory(directory: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if ((await readdir(directory)).length === 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  expect(await readdir(directory)).toEqual([]);
}
function rawDataText(data: RawData): string | undefined {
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
function rawDataBytes(data: RawData): Uint8Array | undefined {
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  return undefined;
}
