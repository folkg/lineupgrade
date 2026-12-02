import { expect, test } from "./support.ts";

const forgedMarker = "lineupkeep-forged-response";

test("does not expose TanStack server-function endpoints or return forged HTML", async ({
  page,
}, info) => {
  const forged = [
    {
      method: "POST",
      data: { query: "", accept: true },
      result: {
        status: 200,
        headers: [["content-type", "text/html"]],
        body: `<html><body>${forgedMarker}<script>window.__lineupkeepForged = true;</script></body></html>`,
      },
    },
  ];
  const response = await page.request.post("/_serverFn/forged", {
    headers: {
      "content-type": "application/json",
      "x-server-function-format": "8",
      "sec-fetch-site": "same-origin",
    },
    data: JSON.stringify(forged),
  });
  const body = await response.text();
  await info.attach("crafted server-function response", {
    body: `${response.status()} ${response.headers()["content-type"] ?? ""}\n${body}`,
    contentType: "text/plain",
  });
  expect(response.status()).toBeGreaterThanOrEqual(400);
  expect(body).not.toContain(forgedMarker);
});
