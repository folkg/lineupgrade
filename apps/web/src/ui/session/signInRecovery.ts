import { AppRoute } from "#ui/routes.ts";

export function signInDestinations(
  rawQuery: string,
  redirect: string | undefined,
): {
  readonly returnTo: string;
  readonly errorReturnTo: string;
} {
  const returnTo = redirect !== undefined && isApplicationPath(redirect) ? redirect : "/account";
  return {
    returnTo,
    errorReturnTo: new URLSearchParams(rawQuery).has("sig")
      ? `/auth${rawQuery}`
      : `/auth?${new URLSearchParams({ redirect: returnTo }).toString()}`,
  };
}

export function isApplicationPath(path: string): boolean {
  const base = "http://application.invalid";
  return path.startsWith("/") && new URL(path, base).origin === base;
}

export function signInPathFor(returnTo: string): string {
  return AppRoute.print(
    isApplicationPath(returnTo)
      ? AppRoute.Auth({ search: { redirect: returnTo } })
      : AppRoute.Auth({ search: {} }),
  );
}
