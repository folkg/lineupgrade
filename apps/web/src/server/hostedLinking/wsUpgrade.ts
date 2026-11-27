import { Array as EffectArray } from "effect";
import { type RawData, WebSocket, WebSocketServer } from "ws";

import type {
  HostedLinkingStreamPeer,
  PreparedHostedLinkingStream,
} from "./hostedLinkingStream.ts";

type UpgradeRequest = Parameters<WebSocketServer["handleUpgrade"]>[0];
type UpgradeSocket = Parameters<WebSocketServer["handleUpgrade"]>[1];

export type UpgradeHttpServer = {
  readonly on: (
    event: "upgrade",
    listener: (request: UpgradeRequest, socket: UpgradeSocket, head: Buffer) => void,
  ) => unknown;
};

export type HostedLinkingUpgradeOptions = {
  readonly httpServer: UpgradeHttpServer;
  readonly resolveStream: (
    request: Request,
    sessionId: string,
  ) => Promise<PreparedHostedLinkingStream>;
};

const statusReasons: Readonly<Record<number, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  426: "Upgrade Required",
  500: "Internal Server Error",
  501: "Not Implemented",
};

export function attachHostedLinkingUpgrade(options: HostedLinkingUpgradeOptions): void {
  const wss = new WebSocketServer({ noServer: true });
  options.httpServer.on(
    "upgrade",
    (request: UpgradeRequest, socket: UpgradeSocket, head: Buffer) => {
      const webRequest = upgradeRequest(request);
      const pathname = new URL(webRequest.url).pathname;
      const sessionId = parseStreamSessionId(pathname);
      if (sessionId === undefined) {
        return;
      }
      void options
        .resolveStream(webRequest, sessionId)
        .then((prepared) => {
          if (prepared._tag === "Rejected") {
            writeRejection(socket, prepared.status, prepared.message);
            return;
          }
          wss.handleUpgrade(request, socket, head, (ws) => {
            const peer: HostedLinkingStreamPeer = {
              send: (data) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(data, { binary: data instanceof Uint8Array });
                }
              },
              close: (code, reason) => {
                ws.close(code, reason);
              },
            };
            prepared.open(peer);
            ws.on("message", (data, isBinary) => {
              if (isBinary) {
                return;
              }
              prepared.message(peer, rawDataToString(data));
            });
            ws.on("close", () => {
              prepared.close();
            });
            ws.on("error", () => {
              prepared.close();
            });
          });
        })
        .catch(() => {
          writeRejection(socket, 500, "Internal error");
        });
    },
  );
}

function parseStreamSessionId(pathname: string): string | undefined {
  if (!pathname.startsWith("/api/linking/session/") || !pathname.endsWith("/stream")) {
    return undefined;
  }
  const segments = pathname.split("/");
  if (segments.length !== 6) {
    return undefined;
  }
  const sessionId = segments[4];
  return sessionId === undefined || sessionId === "" ? undefined : sessionId;
}

function upgradeRequest(request: UpgradeRequest): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) {
      headers.set(name, EffectArray.isArray(value) ? EffectArray.join(value, ", ") : value);
    }
  }
  const forwardedProto = request.headers["x-forwarded-proto"];
  const protoValue = EffectArray.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  const protocol = protoValue?.split(",")[0]?.trim() === "https" ? "https" : "http";
  return new Request(
    new URL(request.url ?? "/", `${protocol}://${request.headers.host ?? "127.0.0.1"}`),
    {
      method: request.method ?? "GET",
      headers,
    },
  );
}

function writeRejection(socket: UpgradeSocket, status: number, message: string): void {
  if (socket.destroyed || !socket.writable) {
    return;
  }
  const reason = statusReasons[status] ?? "Error";
  const length = Buffer.byteLength(message, "utf8");
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\nCache-Control: no-store\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: ${length}\r\n\r\n${message}`,
  );
}

function rawDataToString(data: RawData): string {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (EffectArray.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  return Buffer.from(data).toString("utf8");
}
