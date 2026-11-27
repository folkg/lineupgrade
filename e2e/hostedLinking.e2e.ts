import { expect, signUp, test } from "./support";
import { captureCheckpoint } from "./verify/capture";

test("signs in through the hosted browser and refuses cross-user or replayed streams", async ({
  page,
  newUser,
}, info) => {
  test.setTimeout(60_000);
  const sockets: string[] = [];
  page.on("websocket", (socket) => sockets.push(socket.url()));

  await signUp(page);
  await expect(page.getByRole("link", { name: "Connect Yahoo" })).toBeVisible();
  await page.getByRole("link", { name: "Connect Yahoo" }).click();
  await expect(page).toHaveURL(/\/connections\?connect=yahoo$/u);
  await expect(page.getByRole("heading", { name: "Connect Yahoo", exact: true })).toBeVisible();

  const signInView = page.getByRole("textbox", { name: "Yahoo sign-in browser" });
  await expect(signInView).toBeVisible();
  await expect(page.locator('img[alt="Yahoo sign-in page"]')).toBeVisible({ timeout: 20_000 });
  await captureCheckpoint(page, info, "hosted-browser-open");

  const target = sockets[0];
  if (target === undefined) {
    throw new Error("The hosted browser did not open a WebSocket");
  }

  const other = await newUser();
  await signUp(other);
  const otherOutcome = await other.evaluate(
    (url) =>
      new Promise<string>((resolve) => {
        const socket = new WebSocket(url);
        socket.onopen = () => {
          socket.close();
          resolve("open");
        };
        socket.onerror = () => resolve("error");
        socket.onclose = () => resolve("closed");
      }),
    target,
  );
  expect(otherOutcome).not.toBe("open");

  await signInView.focus();
  await page.keyboard.type("hosted-user");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/teams$/u, { timeout: 20_000 });
  await expect(page.getByText("Embedded Browser Team", { exact: true })).toBeVisible();
  await expect(page.getByText("Hosted Hockey Team", { exact: true })).toBeVisible();
  await captureCheckpoint(page, info, "hosted-teams");

  const replayOutcome = await page.evaluate(
    (url) =>
      new Promise<string>((resolve) => {
        const socket = new WebSocket(url);
        socket.onopen = () => {
          socket.close();
          resolve("open");
        };
        socket.onerror = () => resolve("error");
        socket.onclose = () => resolve("closed");
      }),
    target,
  );
  expect(replayOutcome).not.toBe("open");
});
