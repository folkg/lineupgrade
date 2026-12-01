import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { AppShell } from "#ui/app-shell/AppShell.ts";
import { AppRoute } from "#ui/routes.ts";
import { Page } from "#ui/shared-ui/Page.ts";
import { Stack } from "#ui/shared-ui/Stack.ts";
import { Text } from "#ui/shared-ui/Text.ts";
import { TextLink } from "#ui/shared-ui/TextLink.ts";

export const AccountErasedPage = Html.component({
  name: "AccountErasedPage",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    AppShell(h, {
      key: "shell",
      props: {
        route: AppRoute.Erased(),
        hideFooter: true,
      },
      slots: {
        body: Page(h, {
          lede: "Lineupgrade erased your account and everything tied to it, and signed you out.",
          title: "Your account is erased",
          children: Stack(h, {
            gap: "md",
            children: [
              Text(h, {
                children:
                  "The download you took is now the only copy, so keep it somewhere you can find it. You can create a new account with this address whenever you want.",
              }),
              TextLink(h, {
                href: AppRoute.print(AppRoute.Auth({ search: {} })),
                children: "Sign in with this address",
              }),
            ],
          }),
        }),
      },
    }),
});
