import type { UserId } from "@lineupgrade/backend/auth/User";
import { Context } from "effect";
import type { Effect } from "effect";

import type {
  CompleteReconnectInput,
  ConnectionError,
  ConnectionIdInput,
  LinkInput,
  ProviderConnection,
} from "./Connection.ts";
import type { ConnectionId } from "./Connection.ts";
import type { FantasyTeam } from "./FantasyTeam.ts";
import type { ProviderTeamCard } from "./Provider.ts";

export type TeamCardRead = {
  readonly cards: ReadonlyArray<ProviderTeamCard & { readonly connectionId: ConnectionId }>;
  readonly failures: ReadonlyArray<{
    readonly connectionId: ConnectionId;
    readonly reason: string;
  }>;
};

export class Connections extends Context.Service<Connections, ConnectionsShape>()(
  "@lineupgrade/backend/contexts/connections/Connections",
) {}

export type ConnectionsShape = {
  readonly list: (
    userId: UserId,
  ) => Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError>;

  readonly link: (
    userId: UserId,
    inputs: ReadonlyArray<LinkInput>,
  ) => Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError>;

  readonly completeReconnect: (
    userId: UserId,
    inputs: ReadonlyArray<CompleteReconnectInput>,
  ) => Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError>;

  readonly verify: (
    userId: UserId,
    inputs: ReadonlyArray<ConnectionIdInput>,
  ) => Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError>;

  readonly disconnect: (
    userId: UserId,
    inputs: ReadonlyArray<ConnectionIdInput>,
  ) => Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError>;

  readonly discoverTeams: (
    userId: UserId,
    inputs: ReadonlyArray<ConnectionIdInput>,
  ) => Effect.Effect<ReadonlyArray<FantasyTeam>, ConnectionError>;

  readonly listTeams: (
    userId: UserId,
  ) => Effect.Effect<ReadonlyArray<FantasyTeam>, ConnectionError>;

  readonly readTeamCards: (userId: UserId) => Effect.Effect<TeamCardRead, ConnectionError>;
};
