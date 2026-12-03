import { describe, expect, it } from "vitest";

import {
  type EdgeExecutionContext,
  type EdgeFetcher,
  handleEdgeProxyRequest,
  isProxiedPath,
} from "./cloudflareEdgeProxy.ts";

describe("cloudflareEdgeProxy", () => {
  it("matches only backend API, MCP, discovery, and health paths for proxying", () => {
    expect(isProxiedPath("/api/app/teams")).toBe(true);
    expect(isProxiedPath("/api/auth/session")).toBe(true);
    expect(isProxiedPath("/api/hosted-linking/ws")).toBe(true);
    expect(isProxiedPath("/mcp")).toBe(true);
    expect(isProxiedPath("/mcp/stream")).toBe(true);
    expect(isProxiedPath("/.well-known/oauth-protected-resource")).toBe(true);
    expect(isProxiedPath("/healthz")).toBe(true);

    expect(isProxiedPath("/")).toBe(false);
    expect(isProxiedPath("/teams")).toBe(false);
    expect(isProxiedPath("/transactions")).toBe(false);
    expect(isProxiedPath("/assets/entryClient.js")).toBe(false);
  });

  it("forwards API requests with query params, cookies, and forwarded headers to UPSTREAM_ORIGIN", async () => {
    let seenUrl: string | undefined;
    let seenInit: RequestInit | undefined;

    const fetcher: EdgeFetcher = (input, init) => {
      seenUrl = input;
      seenInit = init;
      const headers = new Headers({ "content-type": "application/json" });
      headers.append("set-cookie", "session=abc; Path=/; HttpOnly; Secure");
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers }));
    };

    const request = new Request("https://lineupgrade.pages.dev/api/app/teams?sport=nhl", {
      method: "GET",
      headers: {
        cookie: "session=existing",
        host: "lineupgrade.pages.dev",
      },
    });

    const response = await handleEdgeProxyRequest(
      request,
      { UPSTREAM_ORIGIN: "https://lineupkeep-web.us-east1.run.app" },
      undefined,
      fetcher,
    );

    expect(seenUrl).toBe("https://lineupkeep-web.us-east1.run.app/api/app/teams?sport=nhl");
    const forwardedHeaders = new Headers(seenInit?.headers);
    expect(forwardedHeaders.get("cookie")).toBe("session=existing");
    expect(forwardedHeaders.get("x-forwarded-host")).toBe("lineupgrade.pages.dev");
    expect(forwardedHeaders.get("x-forwarded-proto")).toBe("https");
    expect(forwardedHeaders.has("host")).toBe(false);
    expect(seenInit?.redirect).toBe("manual");

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBe("session=abc; Path=/; HttpOnly; Secure");
    expect(await response.json()).toEqual({ ok: true });
  });

  it("rewrites same-origin upstream Location redirects back to the edge origin", async () => {
    const fetcher: EdgeFetcher = () =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: {
            location: "https://lineupkeep-web.us-east1.run.app/teams?linked=1#top",
          },
        }),
      );

    const request = new Request("https://app.lineupgrade.dev/api/auth/callback");
    const response = await handleEdgeProxyRequest(
      request,
      { UPSTREAM_ORIGIN: "https://lineupkeep-web.us-east1.run.app" },
      undefined,
      fetcher,
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://app.lineupgrade.dev/teams?linked=1#top");
  });

  it("preserves external Location redirects untouched", async () => {
    const fetcher: EdgeFetcher = () =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: {
            location: "https://api.login.yahoo.com/oauth2/request_auth",
          },
        }),
      );

    const request = new Request("https://app.lineupgrade.dev/api/auth/start");
    const response = await handleEdgeProxyRequest(
      request,
      { UPSTREAM_ORIGIN: "https://lineupkeep-web.us-east1.run.app" },
      undefined,
      fetcher,
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://api.login.yahoo.com/oauth2/request_auth",
    );
  });

  it("fails closed with 503 when UPSTREAM_ORIGIN is missing or invalid", async () => {
    const request = new Request("https://app.lineupgrade.dev/api/app/teams");

    const missing = await handleEdgeProxyRequest(request, {});
    expect(missing.status).toBe(503);

    const invalid = await handleEdgeProxyRequest(request, {
      UPSTREAM_ORIGIN: "not-a-url",
    });
    expect(invalid.status).toBe(503);
  });

  it("wakes Cloud Run via ctx.waitUntil without blocking document asset responses", async () => {
    let wakeUrl: string | undefined;
    let wakeHeader: string | null = null;
    let releaseWake: (() => void) | undefined;
    const backgroundTasks: Array<Promise<unknown>> = [];
    const ctx: EdgeExecutionContext = {
      waitUntil(promise) {
        backgroundTasks.push(promise);
      },
    };
    const fetcher: EdgeFetcher = (input, init) => {
      wakeUrl = input;
      wakeHeader = new Headers(init?.headers).get("x-lineupgrade-wake");
      return new Promise<Response>((resolve) => {
        releaseWake = () => resolve(new Response("ok", { status: 200 }));
      });
    };

    const request = new Request("https://app.lineupgrade.dev/teams", {
      method: "GET",
      headers: { "sec-fetch-dest": "document" },
    });
    const response = await handleEdgeProxyRequest(
      request,
      {
        UPSTREAM_ORIGIN: "https://lineupkeep-web.us-east1.run.app",
        ASSETS: {
          fetch: () =>
            Promise.resolve(
              new Response("<html></html>", {
                status: 200,
                headers: { "content-type": "text/html" },
              }),
            ),
        },
      },
      ctx,
      fetcher,
    );

    expect(response.status).toBe(200);
    expect(wakeUrl).toBe("https://lineupkeep-web.us-east1.run.app/api/health");
    expect(wakeHeader).toBe("1");
    expect(backgroundTasks).toHaveLength(1);

    releaseWake?.();
    await Promise.all(backgroundTasks);
  });

  it("does not trigger an upstream wake for non-document asset requests", async () => {
    let wakeCalled = false;
    const backgroundTasks: Array<Promise<unknown>> = [];
    const ctx: EdgeExecutionContext = {
      waitUntil(promise) {
        backgroundTasks.push(promise);
      },
    };
    const fetcher: EdgeFetcher = () => {
      wakeCalled = true;
      return Promise.resolve(new Response("ok", { status: 200 }));
    };

    const request = new Request("https://app.lineupgrade.dev/robots.txt", {
      method: "GET",
      headers: { "sec-fetch-dest": "empty" },
    });
    const response = await handleEdgeProxyRequest(
      request,
      {
        UPSTREAM_ORIGIN: "https://lineupkeep-web.us-east1.run.app",
        ASSETS: {
          fetch: () => Promise.resolve(new Response("User-agent: *", { status: 200 })),
        },
      },
      ctx,
      fetcher,
    );

    expect(response.status).toBe(200);
    expect(wakeCalled).toBe(false);
    expect(backgroundTasks).toHaveLength(0);
  });
});
