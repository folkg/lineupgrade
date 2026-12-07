import { Effect } from "effect";
import { Schema } from "effect";
import { Array as EffectArray, Option as EffectOption } from "effect";

import { expect, signUp, test } from "./support";
import { captureCheckpoint } from "./verify/capture";

test("proposes a move into one team queue and runs it from the transactions page", async ({
  page,
  services,
  mcp,
}, info) => {
  await signUp(page);
  const discovered = Effect.runSync(
    Schema.decodeUnknownEffect(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
        }),
      ),
    )(
      await services.exercise(
        page,
        "link the provider fake and discover teams",
        "connectYahooAndDiscoverTeams",
        {},
      ),
    ),
  );
  const football = EffectOption.getOrUndefined(
    EffectArray.findFirst(discovered, (team) => team.name === "Embedded Browser Team"),
  );
  const hockey = EffectOption.getOrUndefined(
    EffectArray.findFirst(discovered, (team) => team.name === "Hosted Hockey Team"),
  );
  expect(football, "a football team").toBeDefined();
  expect(hockey, "a hockey team").toBeDefined();
  if (football === undefined || hockey === undefined) {
    return;
  }

  const client = await mcp(["fantasy:read", "transactions:review"], page);
  const roster = await client.callTool("get_rosters", { team: football.id });
  expect(roster.isError).toBe(false);
  const players = Effect.runSync(
    Schema.decodeUnknownEffect(
      Schema.Struct({ players: Schema.Array(Schema.Struct({ player: Schema.String })) }),
    )(roster.structuredContent),
  ).players;
  const drop = players[0]?.player;
  expect(drop, "a rostered player reference").toBeDefined();
  if (drop === undefined) {
    return;
  }

  const reason = "Open a bench spot for the incoming wing.";
  const proposed = await client.callTool("propose_transactions", {
    team: football.id,
    moves: [{ kind: "drop", drops: [drop], reason }],
  });
  expect(proposed.isError).toBe(false);
  const queued = Effect.runSync(
    Schema.decodeUnknownEffect(
      Schema.Struct({
        team: Schema.Struct({ id: Schema.String, name: Schema.String }),
        moves: Schema.Array(
          Schema.Struct({
            move: Schema.String,
            kind: Schema.String,
            drops: Schema.Array(Schema.Struct({ name: Schema.optional(Schema.String) })),
          }),
        ),
        refused: Schema.Array(Schema.Struct({ code: Schema.String })),
      }),
    )(proposed.structuredContent),
  );
  expect(queued.team.id).toBe(football.id);
  expect(queued.moves).toHaveLength(1);
  expect(queued.refused).toStrictEqual([]);

  await page.goto("/teams");
  await expect(page.getByRole("heading", { name: "Teams", exact: true })).toBeVisible();
  await captureCheckpoint(page, info, "teams-list");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureCheckpoint(page, info, "teams-list-phone");
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await captureCheckpoint(page, info, "teams-list-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.goto("/transactions", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Transactions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(page.getByText(/^1 open transaction · /u)).toBeVisible();
  await expect(page.getByText("1 transaction for today", { exact: true })).toBeVisible();
  await expect(page.getByText(reason, { exact: true })).toBeHidden();
  await expect(page.getByText("Embedded Browser Team", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Needs your decision", { exact: true })).toBeVisible();
  await expect(page.getByText(/1 move needs your decision before it can run/u)).toBeVisible();
  await captureCheckpoint(page, info, "transactions-today");

  await page.setViewportSize({ width: 390, height: 844 });
  await captureCheckpoint(page, info, "transactions-today-phone");
  await page.setViewportSize({ width: 1280, height: 1000 });

  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await captureCheckpoint(page, info, "transactions-today-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  const why = page.getByText("Why these moves", { exact: true });
  await why.click();
  await expect(page.getByText(reason, { exact: true })).toBeVisible();
  await why.click();

  const card = page.locator("[data-card]").first();
  const beforeRunBox = await card.boundingBox();
  expect(beforeRunBox, "card box before Run now").not.toBeNull();

  const runNow = page.getByRole("button", {
    name: /Run now: Drop Riverside Receiver/u,
  });
  await expect(runNow).toBeEnabled();
  await runNow.click();

  await expect(card).toHaveAttribute("data-settled", "true");
  await expect(card.getByText("Ran", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Ran: Drop Riverside Receiver/u })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: /Discard: Drop Riverside Receiver/u }),
  ).toBeDisabled();
  const afterRunBox = await card.boundingBox();
  expect(afterRunBox, "card box after Run now").not.toBeNull();
  if (beforeRunBox !== null && afterRunBox !== null) {
    expect(Math.abs(afterRunBox.y - beforeRunBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterRunBox.height - beforeRunBox.height)).toBeLessThanOrEqual(1);
  }
  await captureCheckpoint(page, info, "transactions-ran");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByText("Nothing needs you today", { exact: true })).toBeVisible();

  const earlier = page.getByRole("button", { name: "Show earlier moves" });
  await expect(earlier).toHaveAttribute("aria-expanded", "false");
  await earlier.click();
  await expect(page.getByRole("button", { name: "Hide earlier moves" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(page.getByRole("img", { name: "Ran immediately" })).toBeVisible();
  await expect(page.getByText("Drop Riverside Receiver", { exact: true })).toBeVisible();

  const content = await page.content();
  expect(content).not.toContain("461.p.90001");
  expect(content).not.toContain("461.l.9000.t.1");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: /Submit today/u })).toHaveCount(0);
});

test("discards a move today and keeps it out of earlier", async ({ page, services, mcp }) => {
  await signUp(page);
  const discovered = Effect.runSync(
    Schema.decodeUnknownEffect(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
        }),
      ),
    )(
      await services.exercise(
        page,
        "link the provider fake and discover teams",
        "connectYahooAndDiscoverTeams",
        {},
      ),
    ),
  );
  const football = EffectOption.getOrUndefined(
    EffectArray.findFirst(discovered, (team) => team.name === "Embedded Browser Team"),
  );
  expect(football, "a football team").toBeDefined();
  if (football === undefined) {
    return;
  }

  const client = await mcp(["fantasy:read", "transactions:review"], page);
  const roster = await client.callTool("get_rosters", { team: football.id });
  const drop = Effect.runSync(
    Schema.decodeUnknownEffect(
      Schema.Struct({ players: Schema.Array(Schema.Struct({ player: Schema.String })) }),
    )(roster.structuredContent),
  ).players[0]?.player;
  expect(drop, "a rostered player reference").toBeDefined();
  if (drop === undefined) {
    return;
  }

  const reason = "Free the bench spot before the waiver run.";
  const proposed = await client.callTool("propose_transactions", {
    team: football.id,
    moves: [{ kind: "drop", drops: [drop], reason }],
  });
  expect(proposed.isError).toBe(false);

  await page.goto("/transactions", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  const move = page.getByText("Drop Riverside Receiver", { exact: true });
  await expect(move).toBeVisible();

  const card = page.locator("[data-card]").first();
  const beforeDiscardBox = await card.boundingBox();
  expect(beforeDiscardBox, "card box before Discard").not.toBeNull();

  await page.getByRole("button", { name: /Discard: Drop Riverside Receiver/u }).click();
  await expect(card).toHaveAttribute("data-settled", "true");
  await expect(card.getByText("Discarded", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Discard: Drop Riverside Receiver/u }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: /Run now: Drop Riverside Receiver/u }),
  ).toBeDisabled();
  const afterDiscardBox = await card.boundingBox();
  expect(afterDiscardBox, "card box after Discard").not.toBeNull();
  if (beforeDiscardBox !== null && afterDiscardBox !== null) {
    expect(Math.abs(afterDiscardBox.y - beforeDiscardBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterDiscardBox.height - beforeDiscardBox.height)).toBeLessThanOrEqual(1);
  }
  await expect(
    page
      .getByRole("region", { name: "Today" })
      .getByText("Drop Riverside Receiver", { exact: true }),
  ).toBeVisible();

  await page.reload({ waitUntil: "networkidle" });
  await expect(
    page
      .getByRole("region", { name: "Today" })
      .getByText("Drop Riverside Receiver", { exact: true }),
  ).toHaveCount(0);

  const earlier = page.getByRole("button", { name: "Show earlier moves" });
  await expect(earlier).toHaveAttribute("aria-expanded", "false");
  await earlier.click();
  await expect(page.getByText("No earlier moves", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Discarded" })).toHaveCount(0);
  await expect(page.getByText("Drop Riverside Receiver", { exact: true })).toHaveCount(0);
});

test("names a refused move without storing it or returning an identifier", async ({
  page,
  services,
  mcp,
}) => {
  await signUp(page);
  const discovered = Effect.runSync(
    Schema.decodeUnknownEffect(
      Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
    )(
      await services.exercise(
        page,
        "link the provider fake and discover teams",
        "connectYahooAndDiscoverTeams",
        {},
      ),
    ),
  );
  const football = EffectOption.getOrUndefined(
    EffectArray.findFirst(discovered, (team) => team.name === "Embedded Browser Team"),
  );
  expect(football, "a football team").toBeDefined();
  if (football === undefined) {
    return;
  }

  const client = await mcp(["fantasy:read", "transactions:review"], page);
  const proposed = await client.callTool("propose_transactions", {
    team: football.id,
    moves: [{ kind: "drop", drops: ["r1.not-a-player"], reason: "Try a move that cannot run." }],
  });
  expect(proposed.isError).toBe(false);
  const body = Effect.runSync(
    Schema.decodeUnknownEffect(
      Schema.Struct({
        moves: Schema.Array(Schema.Unknown),
        refused: Schema.Array(Schema.Struct({ code: Schema.String, detail: Schema.String })),
      }),
    )(proposed.structuredContent),
  );
  expect(body.moves).toHaveLength(0);
  expect(body.refused).toHaveLength(1);
  expect(body.refused[0]?.code).toBe("reference_invalid");

  await page.goto("/transactions", { waitUntil: "networkidle" });
  await expect(page.getByText(/^0 open transactions · /u)).toBeVisible();
});

test("opens the timeline on the first visit from the primary navigation", async ({
  page,
  services,
}) => {
  await signUp(page);
  await services.exercise(
    page,
    "link the provider fake and discover teams",
    "connectYahooAndDiscoverTeams",
    {},
  );

  await page.goto("/teams");
  await page.getByRole("link", { name: "Embedded Browser Team", exact: true }).click();
  await expect(page.getByRole("link", { name: "All teams" })).toBeVisible();

  const release = Promise.withResolvers<void>();
  await page.route("**/_serverFn/**", async (route) => {
    await release.promise;
    await route.continue();
  });

  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: /Transactions/u })
    .click();
  await page.waitForURL("**/transactions");
  await page.waitForTimeout(250);
  await expect(
    page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: /Transactions/u }),
  ).toBeVisible();
  await expect(page.getByText(/Something went wrong/u)).toHaveCount(0);

  release.resolve();
  await page.unrouteAll({ behavior: "wait" });

  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
});

test("renders the transactions surface before client scripts and hydrates its queries", async ({
  page,
}) => {
  await signUp(page);
  const hydrationWarnings: string[] = [];
  page.on("console", (message) => {
    if (/hydration|unclaimed/i.test(message.text())) {
      hydrationWarnings.push(message.text());
    }
  });
  const scripts = Promise.withResolvers<void>();
  await page.route("**/*.js", async (route) => {
    await scripts.promise;
    await route.continue();
  });

  try {
    await page.goto("/transactions", { waitUntil: "commit" });
    await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
    await expect(page.getByText("Nothing needs you today", { exact: true })).toBeVisible();
  } finally {
    scripts.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }

  await expect(page.getByRole("link", { name: "Transactions", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Teams", exact: true }).click();
  await expect(page).toHaveURL("/teams");
  expect(hydrationWarnings).toEqual([]);
});
