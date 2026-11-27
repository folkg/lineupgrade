import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EffectArray } from "@lineupkeep/collections";
import { EffectOption } from "@lineupkeep/collections";
import { chromium } from "playwright";
import type { BrowserContext, Page } from "playwright";

import { createEgressProxy, type EgressProxy, type EgressRefusal } from "./egress.ts";
import {
  viewportSize,
  type HostedBrowserFailure,
  type HostedBrowserInput,
  type HostedBrowserSessionCookie,
  type HostedBrowserStatus,
  type HostedBrowserViewportProfile,
} from "./protocol.ts";
import { hostedBrowserProvider } from "./provider.ts";
import {
  hasSessionCookies,
  trustedDeviceCookies,
  trustedDeviceCookieSummaries,
} from "./trustedDevice.ts";
import type { TrustedDeviceProbeResult } from "./trustedDevice.ts";

const capturePollMillis = 400;
const staySignedInChecks = new WeakMap<Page, Promise<void>>();
const navigationTimeoutMillis = 30_000;
const maximumFrameBytes = 1_500_000;

export type HostedBrowserSession = {
  readonly id: string;
  readonly provider: string;
  readonly expiresAt: number;
  readonly loginUrl: string;
  readonly viewport: HostedBrowserViewportProfile;
  readonly fixtureOrigin?: string;
};

export type HostedBrowserEvents = {
  readonly onFrame: (frame: Uint8Array) => void;
  readonly onStatus: (status: HostedBrowserStatus) => void;
  readonly onAcceptsInput: () => void;
  readonly onRefused: (refusal: EgressRefusal, visible: boolean) => void;
  readonly onCaptured: (cookieHeader: string) => void;
  readonly onSessionCookies?: (cookies: ReadonlyArray<HostedBrowserSessionCookie>) => void;
  readonly onTrustedDeviceProbe?: (result: TrustedDeviceProbeResult) => void;
  readonly onFailure: (reason: HostedBrowserFailure) => void;
  readonly onExpired: () => void;
};

export type HostedBrowserHandle = {
  readonly input: (input: HostedBrowserInput) => void;
  readonly close: () => Promise<void>;
};

export type HostedBrowser = {
  readonly open: (
    session: HostedBrowserSession,
    events: HostedBrowserEvents,
  ) => Promise<HostedBrowserHandle>;

  readonly closeAll: () => Promise<void>;
};

export type HostedBrowserOptions = {
  readonly profileRoot?: string;
  readonly chromiumSandbox?: boolean;
  readonly trustedDeviceProbe?: boolean;
};

export function createHostedBrowser(options: HostedBrowserOptions = {}): HostedBrowser {
  const live = new Map<string, () => Promise<void>>();
  return {
    open: async (session, events) => {
      if (live.has(session.id)) {
        throw new Error("A hosted browser is already open for this session");
      }
      live.set(session.id, () => Promise.resolve());
      try {
        const handle = await openBrowser(session, events, () => live.delete(session.id), options);
        live.set(session.id, handle.close);
        return handle;
      } catch (error) {
        live.delete(session.id);
        throw error;
      }
    },
    closeAll: async () => {
      await Promise.all(
        EffectArray.map([...live.values()], (close) => close().catch(() => undefined)),
      );
      live.clear();
    },
  };
}

async function openBrowser(
  session: HostedBrowserSession,
  events: HostedBrowserEvents,
  onClosed: () => void,
  options: HostedBrowserOptions,
): Promise<HostedBrowserHandle> {
  const profileDirectory = await mkdtemp(
    join(options.profileRoot ?? tmpdir(), "lineupkeep-hosted-browser-"),
  );
  const viewport = viewportSize(session.viewport);
  let closed = false;
  let settled = false;
  let capturePoll: NodeJS.Timeout | undefined;
  let expiryTimer: NodeJS.Timeout | undefined;
  let inputQueue = Promise.resolve();
  let switchQueue = Promise.resolve();
  let context: BrowserContext | undefined;
  let active: Page | undefined;
  const targets = new Map<Page, Target>();
  const activationOrder: Page[] = [];

  let egress: EgressProxy;
  try {
    egress = await createEgressProxy({
      fixtureOrigins: session.fixtureOrigin === undefined ? [] : [session.fixtureOrigin],
      onRefused: (refusal) => {
        if (!closed) {
          events.onRefused(
            refusal,
            refusalAffectsActivePage(active?.url(), refusal.host, session.loginUrl),
          );
        }
      },
    });
  } catch (error) {
    await removeProfile(profileDirectory);
    throw error;
  }

  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    if (capturePoll !== undefined) {
      clearInterval(capturePoll);
    }
    if (expiryTimer !== undefined) {
      clearTimeout(expiryTimer);
    }
    await context?.close().catch(() => undefined);
    await egress.close().catch(() => undefined);
    await removeProfile(profileDirectory);
    onClosed();
  };

  const report = (status: HostedBrowserStatus): void => {
    if (!closed) {
      events.onStatus(status);
    }
  };
  const fail = async (reason: HostedBrowserFailure): Promise<void> => {
    if (closed) {
      return;
    }
    events.onFailure(reason);
    await close();
  };

  report("starting");

  try {
    context = await chromium.launchPersistentContext(profileDirectory, {
      headless: true,
      viewport,
      deviceScaleFactor: 1,
      serviceWorkers: "block",
      locale: "en-US",
      args: chromiumArguments(egress.url, options.chromiumSandbox ?? true),
    });
  } catch {
    await fail("browser_unavailable");
    throw new Error("The hosted browser could not start");
  }

  context.on("page", (opened) => {
    registerTarget(opened);
  });

  const initial = context.pages()[0] ?? (await context.newPage());
  registerTarget(initial);
  await switchQueue;

  report("loading");
  try {
    await initial.goto(session.loginUrl, {
      waitUntil: "domcontentloaded",
      timeout: navigationTimeoutMillis,
    });
    await focusDeclaredField(initial);
    await queueStaySignedIn(initial, session.provider);
    await focusDeclaredField(initial);
  } catch {
    await fail("provider_unavailable");
    throw new Error("The provider login page did not load");
  }
  report(currentStatus(initial));

  const remaining = session.expiresAt - Date.now();
  expiryTimer = setTimeout(
    () => {
      if (closed || settled) {
        return;
      }
      settled = true;
      void close()
        .catch(() => undefined)
        .finally(() => {
          events.onExpired();
        });
    },
    Math.max(remaining, 0),
  );

  const captureWhenSignedIn = async (): Promise<void> => {
    if (closed || settled) {
      return;
    }
    const cookies = await context.cookies([session.loginUrl]);
    const token = EffectOption.getOrUndefined(
      EffectArray.findFirst(cookies, (cookie) => cookie.name === "T" && cookie.value !== ""),
    );
    const user = EffectOption.getOrUndefined(
      EffectArray.findFirst(cookies, (cookie) => cookie.name === "Y" && cookie.value !== ""),
    );
    if (token === undefined || user === undefined) {
      return;
    }
    settled = true;
    events.onSessionCookies?.(
      EffectArray.map([token, user], (cookie) => ({
        name: cookie.name,
        ...(cookie.expires > 0
          ? { expiresAt: new Date(cookie.expires * 1_000).toISOString() }
          : {}),
      })),
    );
    if (options.trustedDeviceProbe === true) {
      const probe = await probeTrustedDevice(context, session, active).catch(
        (): TrustedDeviceProbeResult => ({
          cookieSummaries: [],
          signedIn: false,
          issuedSession: false,
          error: "probe_failed",
        }),
      );
      events.onTrustedDeviceProbe?.(probe);
    }
    const cookieHeader = `T=${token.value}; Y=${user.value}`;
    await close().catch(() => undefined);
    events.onCaptured(cookieHeader);
  };

  capturePoll = setInterval(() => {
    void captureWhenSignedIn().catch(() => undefined);
  }, capturePollMillis);

  function registerTarget(page: Page): void {
    if (closed) {
      void page.close().catch(() => undefined);
      return;
    }
    if (targets.has(page)) {
      return;
    }
    const target: Target = {
      generation: 0,
      streaming: false,
      inputGeneration: 0,
      inputWatch: undefined,
      refusalWatch: undefined,
    };
    targets.set(page, target);
    activationOrder.push(page);
    page.on("dialog", (dialog) => {
      void dialog.dismiss();
    });
    page.on("download", (download) => {
      void download.cancel();
    });
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) {
        return;
      }
      if (active === page) {
        report(currentStatus(page));
      }
      watchForInput(page);
      watchForIdentifierRefusal(page);
      void queueStaySignedIn(page, session.provider);
    });
    page.on("close", () => {
      forgetTarget(page);
    });
    void page.setViewportSize(viewport).catch(() => undefined);
    activate(page);
  }

  function activate(page: Page): void {
    if (closed || active === page) {
      return;
    }
    active = page;
    void page.bringToFront().catch(() => undefined);
    switchQueue = switchQueue.then(() => streamTarget(page)).catch(() => undefined);
    watchForInput(page);
    watchForIdentifierRefusal(page);
  }

  async function streamTarget(page: Page): Promise<void> {
    for (const [other, target] of targets) {
      if (other !== page && target.streaming) {
        target.streaming = false;
        target.generation++;
        await other.screencast.stop().catch(() => undefined);
      }
    }
    const target = targets.get(page);
    if (target === undefined || target.streaming || closed) {
      return;
    }
    const generation = ++target.generation;
    try {
      await page.screencast.start({
        onFrame: ({ data }) => {
          if (
            !closed &&
            active === page &&
            target.generation === generation &&
            data.length <= maximumFrameBytes
          ) {
            events.onFrame(new Uint8Array(data));
          }
        },
        size: viewport,
        quality: 55,
        fps: 5,
      });
      target.streaming = true;
    } catch {
      target.streaming = false;
    }
    if (active === page) {
      report(currentStatus(page));
    }
  }

  function forgetTarget(page: Page): void {
    const target = targets.get(page);
    if (target?.streaming === true) {
      target.generation++;
      void page.screencast.stop().catch(() => undefined);
    }
    target?.inputWatch?.abort();
    target?.refusalWatch?.abort();
    targets.delete(page);
    const index = activationOrder.lastIndexOf(page);
    if (index >= 0) {
      activationOrder.splice(index, 1);
    }
    if (active !== page) {
      return;
    }
    active = undefined;
    const fallback = EffectOption.getOrUndefined(
      EffectArray.findFirst([...activationOrder].reverse(), (candidate) => targets.has(candidate)),
    );
    if (fallback !== undefined) {
      activate(fallback);
    } else if (!settled) {
      void fail("page_unavailable");
    }
  }

  function watchForInput(page: Page): void {
    const target = targets.get(page);
    if (target === undefined || closed) {
      return;
    }
    target.inputWatch?.abort();
    const watch = new AbortController();
    target.inputWatch = watch;
    const generation = ++target.inputGeneration;
    void page
      .waitForFunction(focusedEditable, undefined, { timeout: 0, signal: watch.signal })
      .then(() => {
        if (target.inputGeneration === generation && active === page && !closed) {
          events.onAcceptsInput();
        }
      })
      .catch(() => undefined);
  }

  function watchForIdentifierRefusal(page: Page): void {
    const target = targets.get(page);
    const marker = hostedBrowserProvider(session.provider)?.refusedIdentifier?.text;
    if (target === undefined || marker === undefined || closed) {
      return;
    }
    target.refusalWatch?.abort();
    const watch = new AbortController();
    target.refusalWatch = watch;
    void page
      .waitForFunction((text) => document.body.innerText.includes(text), marker, {
        timeout: 0,
        signal: watch.signal,
      })
      .then(() => {
        if (!closed && active === page) {
          report("identifier-refused");
        }
        return page.waitForFunction((text) => !document.body.innerText.includes(text), marker, {
          timeout: 0,
          signal: watch.signal,
        });
      })
      .then(() => {
        if (!closed && active === page) {
          report(currentStatus(page));
        }
      })
      .catch(() => undefined);
  }

  return {
    input: (input) => {
      inputQueue = inputQueue
        .then(() => {
          const page = active;
          return page === undefined ? Promise.resolve() : applyInput(page, input, viewport);
        })
        .catch(() => undefined);
    },
    close,
  };
}

function refusalAffectsActivePage(
  pageUrl: string | undefined,
  host: string,
  loginUrl: string,
): boolean {
  if (pageUrl === undefined || pageUrl === "" || pageUrl === "about:blank") {
    try {
      return new URL(loginUrl).hostname === host;
    } catch {
      return true;
    }
  }
  try {
    const activeHost = new URL(pageUrl).hostname;
    return (
      activeHost === host || activeHost.endsWith(`.${host}`) || host.endsWith(`.${activeHost}`)
    );
  } catch {
    return true;
  }
}

function queueStaySignedIn(page: Page, provider: string): Promise<void> {
  const previous = staySignedInChecks.get(page) ?? Promise.resolve();
  const next = previous.then(() => staySignedIn(page, provider)).catch(() => undefined);
  staySignedInChecks.set(page, next);
  return next;
}

async function staySignedIn(page: Page, provider: string): Promise<void> {
  const selector = hostedBrowserProvider(provider)?.staySignedIn?.selector;
  if (selector === undefined) {
    return;
  }
  await page
    .locator(selector)
    .check({ timeout: 2_000 })
    .catch(() => undefined);
}

async function focusDeclaredField(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      const element = document.querySelector("[autofocus]");
      if (element instanceof HTMLElement) {
        element.focus();
      }
    })
    .catch(() => undefined);
}

function focusedEditable(): boolean {
  const element = document.activeElement;
  if (element instanceof HTMLTextAreaElement) {
    return true;
  }
  if (element instanceof HTMLElement && element.isContentEditable) {
    return true;
  }
  if (!(element instanceof HTMLInputElement)) {
    return false;
  }
  switch (element.type) {
    case "text":
    case "search":
    case "email":
    case "password":
    case "tel":
    case "url":
    case "number":
      return true;
    default:
      return false;
  }
}

async function applyInput(
  page: Page,
  input: HostedBrowserInput,
  viewport: { readonly width: number; readonly height: number },
): Promise<void> {
  switch (input._tag) {
    case "Click":
      await page.mouse.click(
        Math.round(input.x * viewport.width),
        Math.round(input.y * viewport.height),
      );
      return;
    case "Text":
      await page.keyboard.insertText(input.text);
      return;
    case "Key":
      await page.keyboard.press(input.key);
      return;
    case "Scroll":
      await page.mouse.wheel(0, input.deltaY);
      return;
    case "Back":
      await page
        .goBack({ waitUntil: "domcontentloaded", timeout: navigationTimeoutMillis })
        .catch(() => undefined);
      return;
  }
}

async function probeTrustedDevice(
  context: BrowserContext,
  session: HostedBrowserSession,
  active: Page | undefined,
): Promise<TrustedDeviceProbeResult> {
  const probeUrl = active?.url();
  if (probeUrl === undefined || probeUrl === "" || probeUrl === "about:blank") {
    return { cookieSummaries: [], signedIn: false, issuedSession: false, error: "probe_failed" };
  }
  const host = new URL(probeUrl).hostname;
  const candidates = trustedDeviceCookies(await context.cookies(), host);
  const cookieSummaries = trustedDeviceCookieSummaries(candidates);
  const browser = context.browser();
  if (browser === null || candidates.length === 0) {
    return { cookieSummaries, signedIn: false, issuedSession: false };
  }
  let probe: BrowserContext | undefined;
  try {
    probe = await browser.newContext({
      viewport: viewportSize(session.viewport),
      deviceScaleFactor: 1,
      serviceWorkers: "block",
      locale: "en-US",
    });
    await probe.addCookies([...candidates]);
    const page = await probe.newPage();
    await page.goto(probeUrl, {
      waitUntil: "domcontentloaded",
      timeout: navigationTimeoutMillis,
    });
    await page.waitForTimeout(2_000);
    const issuedSession = hasSessionCookies(await probe.cookies([probeUrl]));
    return { cookieSummaries, signedIn: issuedSession, issuedSession };
  } catch {
    return { cookieSummaries, signedIn: false, issuedSession: false, error: "probe_failed" };
  } finally {
    await probe?.close().catch(() => undefined);
  }
}

function currentStatus(page: Page): HostedBrowserStatus {
  const value = page.url();
  if (value === "" || value === "about:blank") {
    return "loading";
  }
  try {
    return challengeStatus(new URL(value)) ?? "waiting";
  } catch {
    return "waiting";
  }
}

function challengeStatus(url: URL): HostedBrowserStatus | undefined {
  const mode = url.searchParams.get("mode");
  if (mode === "blocked") {
    return "blocked";
  }
  if (
    mode === "two-factor" ||
    /\/(?:challenge|verify|account-locked)(?:\/|$)/u.test(url.pathname)
  ) {
    return "two-factor";
  }
  return undefined;
}

function chromiumArguments(proxyUrl: string, chromiumSandbox: boolean): string[] {
  return [
    ...(chromiumSandbox ? [] : ["--no-sandbox"]),
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-dev-shm-usage",
    "--disable-features=NetworkPrediction,OptimizationHints,MediaRouter,WebRtcHideLocalIpsWithMdns",
    "--disable-quic",
    "--disable-sync",
    "--dns-prefetch-disable",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--metrics-recording-only",
    "--no-first-run",
    "--no-pings",
    "--password-store=basic",
    `--proxy-bypass-list=<-loopback>`,
    `--proxy-server=${proxyUrl}`,
  ];
}

async function removeProfile(directory: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await rm(directory, { recursive: true, force: true, maxRetries: 0 });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
  throw new Error("The temporary browser profile could not be removed");
}

type Target = {
  generation: number;
  streaming: boolean;
  inputGeneration: number;
  inputWatch: AbortController | undefined;
  refusalWatch: AbortController | undefined;
};
