import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import type { PreparedHostedLinkingStream } from "#server/hostedLinking/hostedLinkingStream.ts";
import { attachHostedLinkingUpgrade } from "#server/hostedLinking/wsUpgrade.ts";

const contentTypes: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

type SsrHandlerModule = {
  readonly handler: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly prepareHostedLinkingStream: (
    request: Request,
    sessionId: string,
  ) => Promise<PreparedHostedLinkingStream>;
};

const currentDir = fileURLToPath(new URL(".", import.meta.url));
const publicDir = resolve(currentDir, "../public");

function isSsrHandlerModule(value: unknown): value is SsrHandlerModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "handler" in value &&
    typeof value.handler === "function" &&
    "dispose" in value &&
    typeof value.dispose === "function" &&
    "prepareHostedLinkingStream" in value &&
    typeof value.prepareHostedLinkingStream === "function"
  );
}

async function loadSsrModule(): Promise<SsrHandlerModule> {
  const ssrEntryUrl = new URL("./ssr/index.js", import.meta.url).href;
  const loaded: unknown = await import(ssrEntryUrl);
  if (!isSsrHandlerModule(loaded)) {
    throw new Error("SSR module does not export handler, dispose, and prepareHostedLinkingStream");
  }
  return loaded;
}

async function tryServeStatic(
  pathname: string,
  method: string,
  response: ServerResponse,
): Promise<boolean> {
  if (method !== "GET" && method !== "HEAD") {
    return false;
  }
  const cleanPath = normalize(decodeURIComponent(pathname)).replace(/^\/+/u, "");
  if (cleanPath === "" || cleanPath.startsWith("..")) {
    return false;
  }
  const filePath = resolve(publicDir, cleanPath);
  if (!filePath.startsWith(`${publicDir}/`) && filePath !== publicDir) {
    return false;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      return false;
    }
    const mime = contentTypes[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    const isHashedAsset = cleanPath.startsWith("assets/");
    response.writeHead(200, {
      "content-type": mime,
      "content-length": String(info.size),
      "cache-control": isHashedAsset
        ? "public, max-age=31536000, immutable"
        : "public, max-age=300",
    });
    if (method === "HEAD") {
      response.end();
      return true;
    }
    await new Promise<void>((resolveStream, rejectStream) => {
      createReadStream(filePath).on("error", rejectStream).on("end", resolveStream).pipe(response);
    });
    return true;
  } catch {
    return false;
  }
}

function toRequestBody(req: IncomingMessage): BodyInit {
  const stream: unknown = Readable.toWeb(req);
  if (stream instanceof ReadableStream) {
    return stream;
  }
  throw new Error("Expected web ReadableStream from IncomingMessage");
}

function incomingToRequest(req: IncomingMessage): Request {
  const host = req.headers.host ?? "127.0.0.1";
  const proto =
    typeof req.headers["x-forwarded-proto"] === "string"
      ? req.headers["x-forwarded-proto"]
      : "http";
  const url = `${proto}://${host}${req.url ?? "/"}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else if (value !== undefined) {
      headers.set(key, value);
    }
  }
  const method = req.method ?? "GET";
  const hasBody = method !== "GET" && method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method,
    headers,
    ...(hasBody
      ? {
          body: toRequestBody(req),
          duplex: "half",
        }
      : {}),
  };
  return new Request(url, init);
}

async function writeWebResponse(webResponse: Response, res: ServerResponse): Promise<void> {
  const headers: Record<string, string | Array<string>> = {};
  const setCookies =
    typeof webResponse.headers.getSetCookie === "function"
      ? webResponse.headers.getSetCookie()
      : [];
  webResponse.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "set-cookie") {
      headers[key] = value;
    }
  });
  if (setCookies.length > 0) {
    headers["set-cookie"] = setCookies;
  }
  res.writeHead(webResponse.status, headers);
  if (webResponse.body === null) {
    res.end();
    return;
  }
  const bodyBuffer = Buffer.from(await webResponse.arrayBuffer());
  res.end(bodyBuffer);
}

const ssr = await loadSsrModule();
const port = Number(process.env["PORT"] ?? "3000");
const host = process.env["HOST"] ?? "0.0.0.0";

const server = createServer((req, res) => {
  void (async () => {
    try {
      const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
      if (await tryServeStatic(parsed.pathname, req.method ?? "GET", res)) {
        return;
      }
      const webRequest = incomingToRequest(req);
      const webResponse = await ssr.handler(webRequest);
      await writeWebResponse(webResponse, res);
    } catch {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      }
      res.end("Internal Server Error");
    }
  })();
});

attachHostedLinkingUpgrade({
  httpServer: server,
  resolveStream: (request, sessionId) => ssr.prepareHostedLinkingStream(request, sessionId),
});

const shutdown = (): void => {
  server.close(() => {
    void ssr.dispose().finally(() => {
      process.exit(0);
    });
  });
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

server.listen(port, host, () => {
  process.stdout.write(
    `Listening on http://${host}:${String(port)} (static: ${join(publicDir)})\n`,
  );
});
