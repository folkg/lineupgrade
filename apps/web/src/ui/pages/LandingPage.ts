import { Component } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { AppShell } from "#ui/app-shell/AppShell.ts";
import { SessionQuery } from "#ui/queries/SessionQueries.ts";
import { AppRoute } from "#ui/routes.ts";
import { ButtonLink } from "#ui/shared-ui/ButtonLink.ts";
import { Heading } from "#ui/shared-ui/Heading.ts";
import { SectionTitle } from "#ui/shared-ui/SectionTitle.ts";
import { Spread } from "#ui/shared-ui/Spread.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";

const sections = [
  {
    id: "landing-lineup-title",
    title: "The lineup writes itself",
    body: "It reads your roster, sets the lineup your league allows for the games ahead, and checks again every hour, so a player who is ruled out or out of form does not stay in your lineup. If no legal slot fits, it leaves the player in place and tells you why.",
  },
  {
    id: "landing-agent-title",
    title: "Your agent can run your teams",
    body: "A connected agent can read your teams, set lineups, and propose adds, drops, trades, and waiver claims. It does the reading and comparisons; you review and submit every transaction.",
  },
  {
    id: "landing-control-title",
    title: "You stay in control",
    body: "Lineupgrade only sets lineups you could have set yourself. Pausing a team stops its hourly checks, and disconnecting ends that connection's access at any time.",
  },
] as const;

const LandingPageBase = Html.component({
  name: "LandingPage",
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    session: {
      query: SessionQuery,
      args: () => ({}),
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const signedIn =
      h.queries.session._tag === "Success" && h.queries.session.value.status === "authenticated";

    return AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.Landing(),
        hideFooter: true,
      },
      slots: {
        body: Spread(h, {
          variant: "showcase",
          start: Stack(h, {
            gap: "xl",
            children: [
              Stack(h, {
                gap: "lg",
                children: [
                  Text(h, {
                    as: "span",
                    type: "label",
                    tone: "muted",
                    children: "Your lineup. Looked after.",
                  }),
                  Heading(h, {
                    level: 1,
                    type: "display",
                    children: "Lineupgrade sets your fantasy lineup.",
                  }),
                  Text(h, {
                    type: "body",
                    tone: "muted",
                    children: "It keeps your lineup current; your agent can help with the rest.",
                  }),
                ],
              }),
              Stack(h, {
                align: "start",
                gap: "sm",
                children: ButtonLink(h, {
                  href: signedIn
                    ? AppRoute.print(AppRoute.Teams())
                    : AppRoute.print(AppRoute.Auth({ search: {} })),
                  variant: "primary",
                  children: signedIn ? "Open your teams" : "Sign in to get started",
                }),
              }),
            ],
          }),
          end: Stack(h, {
            gap: "2xl",
            children: sections.map((section) =>
              Stack(h, {
                as: "section",
                gap: "md",
                labelledBy: section.id,
                children: [
                  SectionTitle(h, { id: section.id, children: section.title }),
                  Text(h, { type: "body", tone: "muted", children: section.body }),
                ],
              }),
            ),
          }),
        }),
      },
    });
  },
});

export const LandingPage = LandingPageBase.pipe(Component.provide(SessionQuery.layer));
