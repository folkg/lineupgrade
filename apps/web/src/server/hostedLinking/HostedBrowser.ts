import type { UserId } from "@lineupgrade/backend/auth/User";
import type { ConnectionId } from "@lineupgrade/backend/connections/Connection";
import type { HostedLinkingSessionId } from "@lineupgrade/backend/connections/HostedLinking";
import type { DateTime, Redacted } from "effect";

import type {
  HostedBrowserFailure,
  HostedBrowserInput,
  HostedBrowserMessage,
  HostedBrowserViewportProfile,
} from "#contracts/connections/hostedBrowserProtocol.ts";

export type HostedBrowserSession = {
  readonly id: HostedLinkingSessionId;
  readonly userId: UserId;
  readonly provider: string;
  readonly expiresAt: DateTime.Utc;
  readonly loginUrl: URL;
  readonly viewport: HostedBrowserViewportProfile;
  readonly fixtureOrigin?: string;
};

export type HostedBrowserCompletion =
  | {
      readonly status: "ready";
      readonly connectionId: ConnectionId;
      readonly teamsDiscovered: number;
    }
  | { readonly status: "failed"; readonly reason: HostedBrowserFailure };

export type HostedBrowserCallbacks = {
  readonly onFrame: (frame: Uint8Array) => void;
  readonly onMessage: (message: HostedBrowserMessage) => void;
  readonly complete: (session: Redacted.Redacted<string>) => Promise<HostedBrowserCompletion>;
  readonly fault: (reason: HostedBrowserFailure) => Promise<void>;
  readonly expire: () => Promise<void>;
};

export type HostedBrowserHandle = {
  readonly input: (input: HostedBrowserInput) => void;
  readonly close: () => Promise<void>;
};

export type HostedBrowserFactory = {
  readonly open: (
    session: HostedBrowserSession,
    callbacks: HostedBrowserCallbacks,
  ) => Promise<HostedBrowserHandle>;

  readonly warm?: () => Promise<void>;

  readonly closeAll: () => Promise<void>;
};
