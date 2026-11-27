import { Schema } from "effect";

export const ThemePreferenceSchema = Schema.Literals(["system", "light", "dark"]);
export type ThemePreference = typeof ThemePreferenceSchema.Type;

type ResolvedTheme = "light" | "dark";

const themeStorageKey = "theme-preference";

export const themeBootstrapScript = `(function () {
  var stored;
  try {
    stored = localStorage.getItem("${themeStorageKey}");
  } catch {}
  var dark = stored === "dark" ||
    (stored !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
})();`;

function systemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === "system" ? systemTheme() : preference;
}

export function applyTheme(preference: ThemePreference): void {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.classList.toggle("dark", resolveTheme(preference) === "dark");
}

export function readStoredTheme(): ThemePreference | undefined {
  if (typeof window === "undefined" || typeof localStorage === "undefined") {
    return undefined;
  }
  try {
    const stored = localStorage.getItem(themeStorageKey);
    return stored === "system" || stored === "light" || stored === "dark" ? stored : undefined;
  } catch {
    return undefined;
  }
}

export function storeTheme(preference: ThemePreference): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") {
    return;
  }
  try {
    localStorage.setItem(themeStorageKey, preference);
  } catch {
    return;
  }
}
