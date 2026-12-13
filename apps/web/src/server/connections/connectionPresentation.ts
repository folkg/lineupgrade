import type {
  ConnectionError,
  ProviderConnection,
} from "@lineupgrade/backend/connections/Connection";
import { DateTime, Schema } from "effect";
import { dual } from "effect/Function";

import type {
  ConnectionMutationError,
  ConnectionView,
} from "#contracts/connections/connectionContract.ts";
import type { ExpectedFailure } from "#server/backendEntry.ts";

export const toConnectionView: {
  (
    teamCount: number,
    teamNames?: ReadonlyArray<string>,
  ): (connection: ProviderConnection) => ConnectionView;
  (
    connection: ProviderConnection,
    teamCount: number,
    teamNames?: ReadonlyArray<string>,
  ): ConnectionView;
} = dual(
  (args) => typeof args[0] === "object" && args[0] !== null && "id" in args[0],
  (
    connection: ProviderConnection,
    teamCount: number,
    teamNames: ReadonlyArray<string> = [],
  ): ConnectionView => ({
    id: connection.id,
    provider: connection.provider,
    status: connection.status,
    teamCount,
    ...(teamNames.length === 0 ? {} : { teamNames }),
    ...(connection.linkingExpiresAt === undefined
      ? {}
      : { linkingExpiresAt: DateTime.formatIso(connection.linkingExpiresAt) }),
    ...(connection.approvedAt === undefined
      ? {}
      : { approvedAt: DateTime.formatIso(connection.approvedAt) }),
    ...(connection.credentialGeneration === undefined
      ? {}
      : { credentialGeneration: connection.credentialGeneration }),
    ...(connection.reconnectRequiredAt === undefined
      ? {}
      : { reconnectRequiredAt: DateTime.formatIso(connection.reconnectRequiredAt) }),
    ...(connection.disconnectedAt === undefined
      ? {}
      : { disconnectedAt: DateTime.formatIso(connection.disconnectedAt) }),
    createdAt: DateTime.formatIso(connection.createdAt),
    updatedAt: DateTime.formatIso(connection.updatedAt),
  }),
);

export function mapConnectionError(
  error: ConnectionError | ConnectionInputInvalid,
): ExpectedFailure<ConnectionMutationError["type"]> {
  switch (error._tag) {
    case "ConnectionInputInvalid":
      return { type: "connection.input_invalid", outcome: "rejected" };
    case "connection.link_expired":
    case "connection.link_rejected":
    case "connection.not_found":
    case "connection.credential_generation_stale":
    case "connection.provider_rejected":
      return { type: error._tag, outcome: "rejected" };
    case "connection.create_failed":
    case "connection.persistence_failed":
    case "connection.provider_unavailable":
      return { type: error._tag, outcome: "failure" };
  }
}

export class ConnectionInputInvalid extends Schema.TaggedError<
  ConnectionInputInvalid,
  { readonly brand: unique symbol }
>()("ConnectionInputInvalid", {}) {}
