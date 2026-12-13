export type HostedBrowserAlternateEntry = {
  readonly id: string;
  readonly label: string;
  readonly loginUrl: string;
};

export type HostedBrowserSignInHelp = {
  readonly summary: string;
  readonly heading: string;
  readonly guidance: string;
};

export type HostedBrowserRefusedIdentifier = {
  readonly text: string;
  readonly heading: string;
  readonly guidance: string;
};

export type HostedBrowserProvider = {
  readonly loginUrl: string;
  readonly alternateEntry?: HostedBrowserAlternateEntry;
  readonly signInHelp?: HostedBrowserSignInHelp;
  readonly refusedIdentifier?: HostedBrowserRefusedIdentifier;
  readonly staySignedIn?: {
    readonly selector: string;
  };
};

export const hostedBrowserProviders: ReadonlyMap<string, HostedBrowserProvider> = new Map([
  [
    "yahoo",
    {
      loginUrl: "https://login.yahoo.com/",
      alternateEntry: {
        id: "recovery",
        label: "Use phone or recovery code",
        loginUrl: "https://login.yahoo.com/forgot",
      },
      signInHelp: {
        summary: "Signing in with Google?",
        heading: "Yahoo refuses Gmail addresses in this browser.",
        guidance:
          'Use "Use phone or recovery code" below (or choose "Forgot username" on the page), then enter your recovery phone number or recovery email and follow the code. If Yahoo only resets the password, sign in with the phone number and that password.',
      },
      refusedIdentifier: {
        text: "To use a Gmail address",
        heading: "Yahoo refuses Gmail addresses in this browser.",
        guidance:
          'Choose "Use phone or recovery code" (or "Forgot username" on the page), then enter your recovery phone number or recovery email and follow the code. "Sign in with Google" does not work in this browser.',
      },
      staySignedIn: { selector: "#persistent" },
    },
  ],
]);

export function hostedBrowserProvider(key: string): HostedBrowserProvider | undefined {
  return hostedBrowserProviders.get(key);
}

export function hostedBrowserLoginUrl(key: string, entry?: string): string | undefined {
  const provider = hostedBrowserProviders.get(key);
  if (provider === undefined) {
    return undefined;
  }
  if (entry === undefined) {
    return provider.loginUrl;
  }
  return provider.alternateEntry?.id === entry ? provider.alternateEntry.loginUrl : undefined;
}
