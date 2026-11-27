import { expect, it } from "vitest";

import { providerLoginConfig } from "./providerLogin.ts";

it("ignores fixture origin overrides in production", () => {
  const config = providerLoginConfig({
    environment: "production",
    requestUrl: "https://app.example.test/api/connections/hosted/session",
    providerKey: "yahoo",
    fixtureOriginOverride: "http://host.docker.internal:41234",
  });

  expect(config.loginUrl.href).toBe("https://login.yahoo.com/");
  expect(config.fixtureOrigin).toBeUndefined();
});

it("uses requestUrl origin in test when override is omitted", () => {
  const config = providerLoginConfig({
    environment: "test",
    requestUrl: "http://127.0.0.1:4100/api/connections/hosted/session",
    providerKey: "yahoo",
  });

  expect(config.loginUrl.href).toBe("http://127.0.0.1:4100/api/dev/provider-login");
  expect(config.fixtureOrigin).toBe("http://127.0.0.1:4100");
});

it("uses fixtureOriginOverride in test when set", () => {
  const config = providerLoginConfig({
    environment: "test",
    requestUrl: "http://127.0.0.1:4100/api/connections/hosted/session",
    providerKey: "yahoo",
    fixtureOriginOverride: "http://host.docker.internal:41234/ignored-path",
  });

  expect(config.loginUrl.href).toBe("http://host.docker.internal:41234/api/dev/provider-login");
  expect(config.fixtureOrigin).toBe("http://host.docker.internal:41234");
});
