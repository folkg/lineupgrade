import { Effect, Schema } from "effect";

import type { AppRoute } from "#ui/routes.ts";

const storageKey = "lineupgrade:scroll:v1";
const maxEntries = 32;

const ScrollPositionSchema = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
});

const ScrollMapSchema = Schema.Record(Schema.String, ScrollPositionSchema);

type ScrollPosition = typeof ScrollPositionSchema.Type;

function getSessionStorage(): Storage | undefined {
  if (typeof window === "undefined" || typeof sessionStorage === "undefined") {
    return undefined;
  }
  return sessionStorage;
}

function readScrollMap(): Record<string, ScrollPosition> {
  const storage = getSessionStorage();
  if (storage === undefined) {
    return {};
  }
  try {
    const raw = storage.getItem(storageKey);
    if (raw === null) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    return Effect.runSync(
      Schema.decodeUnknownEffect(ScrollMapSchema)(parsed).pipe(
        Effect.catch(() => Effect.succeed({})),
      ),
    );
  } catch {
    return {};
  }
}

export function readScrollPosition(pathname: string): ScrollPosition | undefined {
  return readScrollMap()[pathname];
}

export function saveScrollPosition(pathname: string, position: ScrollPosition): void {
  const storage = getSessionStorage();
  if (storage === undefined) {
    return;
  }
  const map = { ...readScrollMap() };
  delete map[pathname];
  map[pathname] = {
    x: Math.max(0, Math.round(position.x)),
    y: Math.max(0, Math.round(position.y)),
  };
  const keys = Object.keys(map);
  if (keys.length > maxEntries) {
    for (const staleKey of keys.slice(0, keys.length - maxEntries)) {
      delete map[staleKey];
    }
  }
  try {
    storage.setItem(storageKey, JSON.stringify(map));
  } catch {
    return;
  }
}

export function isParentReturn(from: AppRoute, to: AppRoute): boolean {
  if (from._tag === "TeamDetail" && to._tag === "Teams") {
    return true;
  }
  if (from._tag === "RunDetail" && (to._tag === "TeamDetail" || to._tag === "Teams")) {
    return true;
  }
  return false;
}

export function restoreSavedScroll(pathname: string): void {
  if (typeof window === "undefined" || window.location.hash !== "") {
    return;
  }
  const saved = readScrollPosition(pathname);
  if (saved === undefined || (saved.x === 0 && saved.y === 0)) {
    return;
  }
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      if (window.location.pathname === pathname) {
        window.scrollTo({ left: saved.x, top: saved.y, behavior: "instant" });
      }
    });
  });
}

export function installScrollTracking(): void {
  if (typeof window === "undefined") {
    return;
  }
  let frameId: number | undefined;
  const persistCurrent = (): void => {
    frameId = undefined;
    saveScrollPosition(window.location.pathname, {
      x: window.scrollX,
      y: window.scrollY,
    });
  };
  window.addEventListener(
    "scroll",
    () => {
      frameId ??= window.requestAnimationFrame(persistCurrent);
    },
    { passive: true },
  );
  window.addEventListener("pagehide", persistCurrent);
}
