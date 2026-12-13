import type { UserId } from "@lineupgrade/backend/auth/User";
import type {
  ConnectionError,
  ProviderConnection,
} from "@lineupgrade/backend/connections/Connection";
import { Connections } from "@lineupgrade/backend/connections/Connections";
import type { FantasyTeam } from "@lineupgrade/backend/connections/FantasyTeam";
import { Effect } from "effect";
import { Array as EffectArray } from "effect";
import { dual } from "effect/Function";

import type {
  ConnectionChangeView,
  ConnectionView,
} from "#contracts/connections/connectionContract.ts";

import { toConnectionView } from "./connectionPresentation.ts";

export function loadConnectionViews(
  userId: UserId,
): Effect.Effect<ReadonlyArray<ConnectionView>, ConnectionError, Connections> {
  return Effect.gen(function* () {
    const connections = yield* Connections.use((service) => service.list(userId));
    const teams = yield* Connections.use((service) => service.listTeams(userId));
    const teamsByConnection = groupTeamNamesByConnection(teams);
    return EffectArray.map(connections, (connection) => {
      const names = teamNamesFor(teamsByConnection, connection.id);
      return toConnectionView(connection, names.length, names);
    });
  });
}

export const loadConnectionChange: {
  (
    connection: ProviderConnection,
  ): (userId: UserId) => Effect.Effect<ConnectionChangeView, ConnectionError, Connections>;
  (
    userId: UserId,
    connection: ProviderConnection,
  ): Effect.Effect<ConnectionChangeView, ConnectionError, Connections>;
} = dual(
  2,
  (
    userId: UserId,
    connection: ProviderConnection,
  ): Effect.Effect<ConnectionChangeView, ConnectionError, Connections> =>
    Effect.gen(function* () {
      const connections = yield* Connections.use((service) => service.list(userId));
      const teams = yield* Connections.use((service) => service.listTeams(userId));
      const teamsByConnection = groupTeamNamesByConnection(teams);
      const primaryNames = teamNamesFor(teamsByConnection, connection.id);
      return {
        connection: toConnectionView(connection, primaryNames.length, primaryNames),
        connections: EffectArray.map(connections, (candidate) => {
          const names = teamNamesFor(teamsByConnection, candidate.id);
          return toConnectionView(candidate, names.length, names);
        }),
      } satisfies ConnectionChangeView;
    }),
);

function groupTeamNamesByConnection(
  teams: ReadonlyArray<FantasyTeam>,
): ReadonlyMap<string, ReadonlyArray<string>> {
  const grouped = new Map<string, Array<string>>();
  for (const team of teams) {
    const existing = grouped.get(team.connectionId);
    if (existing !== undefined) {
      existing.push(team.name);
    } else {
      grouped.set(team.connectionId, [team.name]);
    }
  }
  for (const names of grouped.values()) {
    names.sort((left, right) => left.localeCompare(right));
  }
  return grouped;
}

function teamNamesFor(
  grouped: ReadonlyMap<string, ReadonlyArray<string>>,
  connectionId: string,
): ReadonlyArray<string> {
  return grouped.get(connectionId) ?? [];
}
