export type EdgeAssetsBinding = {
  readonly fetch: (request: Request) => Promise<Response>;
};

export type EdgeExecutionContext = {
  readonly waitUntil: (promise: Promise<unknown>) => void;
};

export type EdgeProxyEnv = {
  readonly UPSTREAM_ORIGIN?: string | undefined;
  readonly ASSETS?: EdgeAssetsBinding | undefined;
};

export type EdgeFetcher = (input: string, init?: RequestInit) => Promise<Response>;

const proxiedExactPaths = new Set(["/api", "/mcp", "/healthz"]);
const proxiedPrefixes = ["/api/", "/mcp/", "/.well-known/"];

export function isProxiedPath(pathname: string): boolean {
  if (proxiedExactPaths.has(pathname)) {
    return true;
  }
  return proxiedPrefixes.some((prefix) => pathname.startsWith(prefix));
}

function parseUpstreamOrigin(raw: string | undefined): URL | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function isDocumentNavigation(request: Request): boolean {
  if (request.method.toUpperCase() !== "GET") {
    return false;
  }
  const destination = request.headers.get("sec-fetch-dest");
  if (destination !== null) {
    return destination === "document";
  }
  const accept = request.headers.get("accept");
  return accept !== null && accept.includes("text/html");
}

function wakeUpstream(upstreamOrigin: URL, fetcher: EdgeFetcher): Promise<void> {
  const wakeUrl = new URL("/api/health", upstreamOrigin).toString();
  return fetcher(wakeUrl, {
    method: "GET",
    headers: { "x-lineupgrade-wake": "1" },
    redirect: "manual",
  })
    .then((response) => response.body?.cancel())
    .then(
      () => undefined,
      () => undefined,
    );
}

function rewriteLocationHeader(location: string, upstreamOrigin: URL, requestOrigin: URL): string {
  try {
    const resolved = new URL(location, upstreamOrigin);
    if (resolved.origin !== upstreamOrigin.origin) {
      return location;
    }
    return `${requestOrigin.origin}${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return location;
  }
}

function isWebSocketUpgradeResponse(response: Response): boolean {
  return "webSocket" in response && response.webSocket !== null && response.webSocket !== undefined;
}

export async function handleEdgeProxyRequest(
  request: Request,
  env: EdgeProxyEnv,
  ctx?: EdgeExecutionContext,
  fetcher: EdgeFetcher = (input, init) => fetch(input, init),
): Promise<Response> {
  const requestUrl = new URL(request.url);
  const upstreamOrigin = parseUpstreamOrigin(env.UPSTREAM_ORIGIN);

  if (!isProxiedPath(requestUrl.pathname)) {
    if (upstreamOrigin !== undefined && ctx !== undefined && isDocumentNavigation(request)) {
      ctx.waitUntil(wakeUpstream(upstreamOrigin, fetcher));
    }
    if (env.ASSETS !== undefined) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  }

  if (upstreamOrigin === undefined) {
    return new Response("Upstream origin is not configured", { status: 503 });
  }

  const targetUrl = new URL(`${requestUrl.pathname}${requestUrl.search}`, upstreamOrigin);
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.set("x-forwarded-host", requestUrl.host);
  headers.set("x-forwarded-proto", requestUrl.protocol.replace(/:$/u, ""));

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const upstreamResponse = await fetcher(targetUrl.toString(), {
    method: request.method,
    headers,
    redirect: "manual",
    ...(hasBody ? { body: request.body } : {}),
  });

  if (isWebSocketUpgradeResponse(upstreamResponse)) {
    return upstreamResponse;
  }

  const location = upstreamResponse.headers.get("location");
  if (location === null) {
    return upstreamResponse;
  }

  const rewrittenLocation = rewriteLocationHeader(location, upstreamOrigin, requestUrl);
  if (rewrittenLocation === location) {
    return upstreamResponse;
  }

  const responseHeaders = new Headers(upstreamResponse.headers);
  responseHeaders.set("location", rewrittenLocation);
  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  });
}

export default {
  fetch(request: Request, env: EdgeProxyEnv, ctx: EdgeExecutionContext): Promise<Response> {
    return handleEdgeProxyRequest(request, env, ctx);
  },
};
