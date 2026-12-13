import { hostedBrowserLoginUrl } from "@lineupgrade/hosted-browser/provider";

export type ProviderLoginConfig = {
  readonly loginUrl: URL;
  readonly fixtureOrigin?: string;
};

export type ProviderLoginConfigInput = {
  readonly environment: "development" | "production" | "test";
  readonly requestUrl: string;
  readonly providerKey: string;
  readonly entry?: string;
  readonly fixtureOriginOverride?: string;
};

export function providerLoginConfig(input: ProviderLoginConfigInput): ProviderLoginConfig {
  const loginUrl = hostedBrowserLoginUrl(input.providerKey, input.entry);
  if (input.environment === "production") {
    if (loginUrl === undefined) {
      throw new Error(`No hosted browser login is configured for provider "${input.providerKey}"`);
    }
    return {
      loginUrl: new URL(loginUrl),
    };
  }
  const origin =
    input.fixtureOriginOverride !== undefined && input.fixtureOriginOverride !== ""
      ? new URL(input.fixtureOriginOverride).origin
      : new URL(input.requestUrl).origin;
  const fixtureUrl = new URL("/api/dev/provider-login", origin);
  if (input.entry !== undefined) {
    fixtureUrl.searchParams.set("entry", input.entry);
  }
  return {
    loginUrl: fixtureUrl,
    fixtureOrigin: origin,
  };
}
