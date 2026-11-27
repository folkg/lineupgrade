import { dual } from "effect/Function";

export const canonicalHostRedirect: {
  (request: Request, canonicalUrl: string): Response | undefined;
  (canonicalUrl: string): (request: Request) => Response | undefined;
} = dual(2, (request: Request, canonicalUrl: string): Response | undefined => {
  const url = new URL(request.url);
  const canonical = new URL(canonicalUrl);
  if (url.host === canonical.host) {
    return undefined;
  }
  if (
    !url.hostname.endsWith(".run.app") ||
    url.pathname === "/healthz" ||
    url.pathname.startsWith("/api/internal/")
  ) {
    return undefined;
  }
  return Response.redirect(new URL(`${url.pathname}${url.search}`, canonical), 308);
});
