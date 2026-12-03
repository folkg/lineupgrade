import { hostedBrowserProvider } from "@lineupgrade/hosted-browser/provider";

export type ProviderLoginConfig = {
  readonly loginUrl: URL;
  readonly fixtureOrigin?: string;
};

export type ProviderLoginConfigInput = {
  readonly environment: "development" | "production" | "test";
  readonly requestUrl: string;
  readonly providerKey: string;
  readonly fixtureOriginOverride?: string;
};

export function providerLoginConfig(input: ProviderLoginConfigInput): ProviderLoginConfig {
  const provider = hostedBrowserProvider(input.providerKey);
  if (input.environment === "production") {
    if (provider === undefined) {
      throw new Error(`No hosted browser login is configured for provider "${input.providerKey}"`);
    }
    return {
      loginUrl: new URL(provider.loginUrl),
    };
  }
  const origin =
    input.fixtureOriginOverride !== undefined && input.fixtureOriginOverride !== ""
      ? new URL(input.fixtureOriginOverride).origin
      : new URL(input.requestUrl).origin;
  return {
    loginUrl: new URL("/api/dev/provider-login", origin),
    fixtureOrigin: origin,
  };
}
