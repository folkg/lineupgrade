import { Route } from "@effect/ui";
import { Schema } from "effect";

export const FeedbackSurfaceSchema = Schema.Literals([
  "app",
  "teams",
  "team",
  "run",
  "connections",
  "mcp",
]);

export const AppRoute = Route.union({
  Landing: Route.make("/"),
  Auth: Route.make("/auth", {
    search: {
      redirect: Schema.optional(Schema.String),
      error: Schema.optional(Schema.String),
    },
  }),
  Consent: Route.make("/consent"),
  Erased: Route.make("/erased"),
  Connections: Route.make("/connections", {
    search: {
      connect: Schema.optional(Schema.String),
      connection: Schema.optional(Schema.String),
    },
  }),
  Account: Route.make("/account"),
  Feedback: Route.make("/feedback", {
    search: {
      surface: Schema.optional(FeedbackSurfaceSchema),
      team: Schema.optional(Schema.String),
      teamName: Schema.optional(Schema.String),
    },
  }),
  Teams: Route.make("/teams"),
  TeamDetail: Route.make("/teams/:teamId", { params: { teamId: Schema.String } }),
  RunDetail: Route.make("/runs/:runId", { params: { runId: Schema.String } }),
  Transactions: Route.make("/transactions"),
  NotFound: Route.make("/*"),
});

export type AppRoute = typeof AppRoute.Type;

export type NavSection = "teams" | "transactions" | "account";

export function routeMatchesNav(current: AppRoute, section: NavSection): boolean {
  switch (section) {
    case "teams":
      return (
        current._tag === "Teams" || current._tag === "TeamDetail" || current._tag === "RunDetail"
      );
    case "transactions":
      return current._tag === "Transactions";
    case "account":
      return current._tag === "Account";
  }
}
