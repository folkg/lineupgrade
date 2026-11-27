import { Option } from "effect";
import { describe, expect, it } from "vitest";

import { AppRoute, routeMatchesNav } from "#ui/routes.ts";

describe("AppRoute", () => {
  it("prints and parses every route cleanly", () => {
    const cases = [
      AppRoute.Landing(),
      AppRoute.Auth({ search: { redirect: "/teams", error: "expired" } }),
      AppRoute.Consent(),
      AppRoute.Erased(),
      AppRoute.Connections({ search: { connect: "yahoo", connection: "conn-1" } }),
      AppRoute.Account(),
      AppRoute.Feedback({
        search: { surface: "team", team: "team-1", teamName: "Sluggers" },
      }),
      AppRoute.Teams(),
      AppRoute.TeamDetail({ params: { teamId: "team-42" } }),
      AppRoute.RunDetail({ params: { runId: "run-99" } }),
      AppRoute.Transactions(),
    ] as const;

    for (const route of cases) {
      const printed = AppRoute.print(route);
      const parsed = Option.getOrUndefined(AppRoute.parse(printed));
      expect(parsed?._tag).toBe(route._tag);
      expect(AppRoute.print(parsed ?? route)).toBe(printed);
    }

    expect(AppRoute.print(AppRoute.Landing())).toBe("/");
    expect(AppRoute.print(AppRoute.Auth())).toBe("/auth");
    expect(Option.getOrUndefined(AppRoute.parse("/missing-page"))?._tag).toBe("NotFound");
  });

  it("matches navigation sections consistently", () => {
    const teamDetail = AppRoute.TeamDetail({ params: { teamId: "t1" } });
    const runDetail = AppRoute.RunDetail({ params: { runId: "r1" } });
    const transactions = AppRoute.Transactions();
    const account = AppRoute.Account();

    expect(routeMatchesNav(AppRoute.Teams(), "teams")).toBe(true);
    expect(routeMatchesNav(teamDetail, "teams")).toBe(true);
    expect(routeMatchesNav(runDetail, "teams")).toBe(true);
    expect(routeMatchesNav(transactions, "teams")).toBe(false);

    expect(routeMatchesNav(transactions, "transactions")).toBe(true);
    expect(routeMatchesNav(account, "transactions")).toBe(false);

    expect(routeMatchesNav(account, "account")).toBe(true);
    expect(routeMatchesNav(AppRoute.Landing(), "account")).toBe(false);
  });
});
