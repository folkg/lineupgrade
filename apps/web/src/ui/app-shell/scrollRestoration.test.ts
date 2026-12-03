import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  isParentReturn,
  readScrollPosition,
  saveScrollPosition,
} from "#ui/app-shell/scrollRestoration.ts";
import { AppRoute } from "#ui/routes.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.get(key) ?? null;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, value);
    },
  };
}

describe("scrollRestoration", () => {
  const originalWindow = globalThis.window;
  const originalSessionStorage = globalThis.sessionStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: globalThis,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "sessionStorage", {
      value: makeMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "sessionStorage", {
      value: originalSessionStorage,
      configurable: true,
      writable: true,
    });
  });

  it("saves and restores scroll coordinates per pathname", () => {
    saveScrollPosition("/teams", { x: 0, y: 412.6 });
    saveScrollPosition("/transactions", { x: 10, y: 820 });

    expect(readScrollPosition("/teams")).toEqual({ x: 0, y: 413 });
    expect(readScrollPosition("/transactions")).toEqual({ x: 10, y: 820 });
    expect(readScrollPosition("/account")).toBeUndefined();
  });

  it("handles corrupt sessionStorage safely", () => {
    globalThis.sessionStorage.setItem("lineupgrade:scroll:v1", "{bad");
    expect(readScrollPosition("/teams")).toBeUndefined();
  });

  it("identifies parent-return transitions from detail routes", () => {
    expect(
      isParentReturn(AppRoute.TeamDetail({ params: { teamId: "t1" } }), AppRoute.Teams()),
    ).toBe(true);
    expect(
      isParentReturn(
        AppRoute.RunDetail({ params: { runId: "r1" } }),
        AppRoute.TeamDetail({ params: { teamId: "t1" } }),
      ),
    ).toBe(true);
    expect(isParentReturn(AppRoute.RunDetail({ params: { runId: "r1" } }), AppRoute.Teams())).toBe(
      true,
    );

    expect(
      isParentReturn(AppRoute.Teams(), AppRoute.TeamDetail({ params: { teamId: "t1" } })),
    ).toBe(false);
    expect(isParentReturn(AppRoute.Teams(), AppRoute.Transactions())).toBe(false);
    expect(isParentReturn(AppRoute.Transactions(), AppRoute.Teams())).toBe(false);
  });
});
