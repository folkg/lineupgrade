import { Array, DateTime, Duration, Effect, Layer, Schema, Array as EffectArray } from "effect";
import { SecureRandom } from "effect/crypto";

import type { UserId } from "#contexts/auth/User.ts";
import {
  ConnectionLinkExpired,
  ConnectionLinkRejected,
  ConnectionNotFound,
  ConnectionPersistenceFailed,
  ConnectionProviderRejected,
  ConnectionProviderUnavailable,
  StartLinkingInput as StartLinkingInputSchema,
} from "#contexts/connections/Connection.ts";
import type { ConnectionStatus } from "#contexts/connections/Connection.ts";
import type {
  CompleteLinkingInput,
  CompleteReconnectInput,
  ConnectionError,
  ConnectionId,
  ConnectionIdInput,
  LinkInput,
  ProviderConnection,
  StartLinkingInput,
} from "#contexts/connections/Connection.ts";
import { Connections } from "#contexts/connections/Connections.ts";
import type { TeamCardRead } from "#contexts/connections/Connections.ts";
import type { FantasyTeam } from "#contexts/connections/FantasyTeam.ts";
import type {
  ProviderAuthPort,
  ProviderFailure,
  ProviderTeamCard,
} from "#contexts/connections/Provider.ts";
import { sessionEvidenceOf } from "#contexts/connections/Provider.ts";
import type { ProviderKey } from "#contexts/connections/ProviderKey.ts";
import { ProviderRegistry } from "#contexts/connections/ProviderRegistry.ts";

import { ConnectionCredentialEncryption } from "./ConnectionCredentialEncryption.ts";
import type { ConnectionLifecycleState } from "./ConnectionLifecycleWorkflow.ts";
import { ConnectionRepository } from "./ConnectionRepository.ts";
import type {
  CompleteLinkingCommand,
  ReadyCredential,
  ReconnectCommand,
  TeamDiscovery,
} from "./ConnectionRepository.ts";

export const ConnectionsLive = Layer.effect(
  Connections,
  Effect.gen(function* () {
    const repository = yield* ConnectionRepository;
    const registry = yield* ProviderRegistry;
    const encryption = yield* ConnectionCredentialEncryption;
    const random = yield* SecureRandom.SecureRandom;

    const list = (
      userId: UserId,
    ): Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError> =>
      repository
        .listConnections(userId)
        .pipe(
          Effect.tap((connections) =>
            Effect.annotateCurrentSpan("connections.result_count", connections.length),
          ),
        );

    const startLinking = (
      userId: UserId,
      inputs: ReadonlyArray<StartLinkingInput>,
    ): Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError> =>
      repository.startLinking(userId, inputs).pipe(Effect.tap(annotateOneConnection));

    const disconnect = (
      userId: UserId,
      inputs: ReadonlyArray<ConnectionIdInput>,
    ): Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError> =>
      repository.disconnect(userId, inputs).pipe(Effect.tap(annotateOneConnection));

    const validateSession = (
      id: ConnectionId,
      input: {
        readonly provider: ProviderKey;
        readonly session: Parameters<typeof encryption.encrypt>[0]["plaintext"];
      },
    ): Effect.Effect<void, ConnectionError> =>
      registry.requireProvider(input.provider).pipe(
        Effect.mapError(() => ConnectionProviderRejected.make({ id })),
        Effect.flatMap((provider: ProviderAuthPort) =>
          provider
            .validateSession({ provider: input.provider, session: input.session })
            .pipe(Effect.mapError((error) => connectionProviderError(id, error))),
        ),
      );

    const encryptCredential = (
      userId: UserId,
      id: ConnectionId,
      input: {
        readonly provider: ProviderKey;
        readonly session: Parameters<typeof encryption.encrypt>[0]["plaintext"];
      },
    ): Effect.Effect<string, ConnectionError> =>
      encryption
        .encrypt({
          userId,
          connectionId: id,
          provider: input.provider,
          plaintext: input.session,
        })
        .pipe(Effect.mapError(() => credentialPersistenceFailure()));

    const completeLinking = (
      userId: UserId,
      inputs: ReadonlyArray<CompleteLinkingInput>,
    ): Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError> =>
      Effect.gen(function* () {
        const owned = yield* repository.loadOwned(
          userId,
          EffectArray.map(inputs, (input) => input.id),
        );
        const byId = new Map(EffectArray.map(owned, (record) => [record.id, record]));
        const now = yield* DateTime.now;
        for (const input of inputs) {
          const record = byId.get(input.id);
          if (record !== undefined) {
            const rejection = completionRejection(record, now);
            if (rejection !== undefined) {
              return yield* rejection;
            }
          }
        }

        yield* Effect.forEach(inputs, (input) => validateSession(input.id, input), {
          concurrency: 1,
        });

        const encrypted = yield* Effect.forEach(
          inputs,
          (input) => encryptCredential(userId, input.id, input),
          { concurrency: 1 },
        );

        const commands: ReadonlyArray<CompleteLinkingCommand> = EffectArray.map(
          inputs,
          (input, index) => ({
            id: input.id,
            provider: input.provider,
            envelope: Array.getUnsafe(encrypted, index),
          }),
        );
        return yield* repository
          .completeLinking(userId, commands)
          .pipe(Effect.tap(annotateOneConnection));
      });

    const link = (
      userId: UserId,
      inputs: ReadonlyArray<LinkInput>,
    ): Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError> =>
      Effect.gen(function* () {
        if (inputs.length === 0) {
          return [];
        }
        const starts = yield* Effect.forEach(
          inputs,
          (input) =>
            random.ulid.pipe(
              Effect.flatMap((requestId) =>
                Schema.decodeEffect(StartLinkingInputSchema)({
                  requestId,
                  provider: input.provider,
                }).pipe(Effect.mapError((cause) => ConnectionPersistenceFailed.make({ cause }))),
              ),
            ),
          { concurrency: 1 },
        );
        const started = yield* startLinking(userId, starts);
        const startedIds = EffectArray.map(started, (connection) => connection.id);
        return yield* completeLinking(
          userId,
          EffectArray.map(inputs, (input, index) => ({
            id: Array.getUnsafe(started, index).id,
            provider: input.provider,
            session: input.session,
          })),
        ).pipe(
          Effect.onError(() => repository.discardLinking(userId, startedIds).pipe(Effect.ignore)),
        );
      });

    const completeReconnect = (
      userId: UserId,
      inputs: ReadonlyArray<CompleteReconnectInput>,
    ): Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError> =>
      Effect.gen(function* () {
        const owned = yield* repository.loadOwned(
          userId,
          EffectArray.map(inputs, (input) => input.id),
        );
        const byId = new Map(EffectArray.map(owned, (record) => [record.id, record]));
        for (const input of inputs) {
          const record = byId.get(input.id);
          if (record === undefined) {
            return yield* ConnectionNotFound.make({ id: input.id });
          }
          if (record.state._tag !== "Ready" && record.state._tag !== "ReconnectRequired") {
            return yield* ConnectionLinkRejected.make({
              id: input.id,
              status: statusOf(record),
            });
          }
        }

        yield* Effect.forEach(inputs, (input) => validateSession(input.id, input), {
          concurrency: 1,
        });
        const encrypted = yield* Effect.forEach(
          inputs,
          (input) => encryptCredential(userId, input.id, input),
          { concurrency: 1 },
        );
        const commands: ReadonlyArray<ReconnectCommand> = EffectArray.map(
          inputs,
          (input, index) => {
            const record = byId.get(input.id);
            if (record?.state._tag !== "Ready" && record?.state._tag !== "ReconnectRequired") {
              throw new Error("A reconnect target lost its generation before it was persisted");
            }
            return {
              id: input.id,
              provider: input.provider,
              envelope: Array.getUnsafe(encrypted, index),
              expectedGeneration: record.state.credentialGeneration,
            };
          },
        );
        return yield* repository
          .reconnect(userId, commands)
          .pipe(Effect.tap(annotateOneConnection));
      });

    const verifyStoredCredential = (
      userId: UserId,
      credential: ReadyCredential,
    ): Effect.Effect<
      | { readonly _tag: "valid"; readonly credential: ReadyCredential }
      | {
          readonly _tag: "rejected";
          readonly credential: ReadyCredential;
          readonly evidence: ReturnType<typeof sessionEvidenceOf>;
        },
      ConnectionError
    > =>
      Effect.gen(function* () {
        const session = yield* encryption
          .open({
            userId,
            connectionId: credential.connectionId,
            provider: credential.provider,
            envelope: credential.envelope,
          })
          .pipe(Effect.mapError(() => credentialPersistenceFailure()));
        const provider = yield* registry
          .requireProvider(credential.provider)
          .pipe(
            Effect.mapError(() => ConnectionProviderRejected.make({ id: credential.connectionId })),
          );
        const check = yield* Effect.result(
          provider.validateSession({ provider: credential.provider, session }),
        );
        if (check._tag === "Success") {
          return { _tag: "valid" as const, credential };
        }
        const error = check.failure;
        if (error._tag !== "provider.session_rejected") {
          return yield* connectionProviderError(credential.connectionId, error);
        }
        return { _tag: "rejected" as const, credential, evidence: sessionEvidenceOf(error) };
      });

    const verify = (
      userId: UserId,
      inputs: ReadonlyArray<ConnectionIdInput>,
    ): Effect.Effect<ReadonlyArray<ProviderConnection>, ConnectionError> =>
      Effect.gen(function* () {
        const ids = [...new Set(EffectArray.map(inputs, (input) => input.id))];
        if (ids.length === 0) {
          return [];
        }
        const owned = yield* repository.loadOwned(userId, ids);
        const byId = new Map(EffectArray.map(owned, (record) => [record.id, record]));
        for (const id of ids) {
          const record = byId.get(id);
          if (record === undefined) {
            return yield* ConnectionNotFound.make({ id });
          }
          if (record.state._tag !== "Ready" && record.state._tag !== "ReconnectRequired") {
            return yield* ConnectionLinkRejected.make({
              id,
              status: statusOf(record),
            });
          }
        }
        const credentials = yield* repository.loadStoredCredentials(userId, ids);
        const credentialById = new Map(
          EffectArray.map(credentials, (credential) => [credential.connectionId, credential]),
        );
        const orderedCredentials: Array<ReadyCredential> = [];
        for (const id of ids) {
          const record = byId.get(id);
          const credential = credentialById.get(id);
          if (
            credential === undefined ||
            (record?.state._tag !== "Ready" && record?.state._tag !== "ReconnectRequired") ||
            record.state.credentialGeneration !== credential.generation
          ) {
            return yield* credentialPersistenceFailure();
          }
          orderedCredentials.push(credential);
        }

        const checks = yield* Effect.forEach(
          orderedCredentials,
          (credential) => verifyStoredCredential(userId, credential),
          { concurrency: 1 },
        );
        const rejected: Array<{
          readonly id: ConnectionId;
          readonly expectedGeneration: ReadyCredential["generation"];
          readonly evidence: ReturnType<typeof sessionEvidenceOf>;
        }> = [];
        let firstRejection: ConnectionError | undefined;
        for (const check of checks) {
          if (check._tag === "rejected") {
            const record = byId.get(check.credential.connectionId);
            if (record?.state._tag === "Ready") {
              rejected.push({
                id: check.credential.connectionId,
                expectedGeneration: check.credential.generation,
                evidence: check.evidence,
              });
            }
            firstRejection ??= ConnectionProviderRejected.make({
              id: check.credential.connectionId,
            });
          }
        }
        if (rejected.length > 0) {
          const marked = yield* Effect.result(repository.markReconnectRequired(userId, rejected));
          if (
            marked._tag === "Failure" &&
            marked.failure._tag !== "connection.credential_generation_stale"
          ) {
            return yield* marked.failure;
          }
        }
        if (firstRejection !== undefined) {
          return yield* firstRejection;
        }

        const restoreCommands: Array<ReconnectCommand> = [];
        const provenEntries: Array<{
          readonly connectionId: ConnectionId;
          readonly generation: ReadyCredential["generation"];
        }> = [];
        for (const credential of orderedCredentials) {
          const record = byId.get(credential.connectionId);
          if (record?.state._tag === "ReconnectRequired") {
            restoreCommands.push({
              id: credential.connectionId,
              provider: credential.provider,
              envelope: credential.envelope,
              expectedGeneration: credential.generation,
            });
          } else {
            provenEntries.push({
              connectionId: credential.connectionId,
              generation: credential.generation,
            });
          }
        }
        if (restoreCommands.length > 0) {
          yield* repository.reconnect(userId, restoreCommands);
        }
        if (provenEntries.length > 0) {
          const at = yield* DateTime.now;
          yield* repository.recordSessionsProven(userId, provenEntries, at);
        }
        const refreshed = yield* repository.listConnections(userId);
        const refreshedById = new Map(
          EffectArray.map(refreshed, (connection) => [connection.id, connection]),
        );
        const results = EffectArray.flatMap(ids, (id) => {
          const found = refreshedById.get(id);
          return found === undefined ? [] : [found];
        });
        yield* annotateOneConnection(results);
        return results;
      });

    const listTeams = (
      userId: UserId,
    ): Effect.Effect<ReadonlyArray<FantasyTeam>, ConnectionError> =>
      repository
        .listTeams(userId)
        .pipe(
          Effect.tap((teams) => Effect.annotateCurrentSpan("connections.team_count", teams.length)),
        );

    const readTeamCards = (userId: UserId): Effect.Effect<TeamCardRead, ConnectionError> =>
      Effect.gen(function* () {
        const connections = yield* list(userId);
        const ready = EffectArray.filter(
          connections,
          (connection) => connection.status === "ready",
        );
        const credentials = yield* repository.loadCredentials(
          userId,
          EffectArray.map(ready, (connection) => connection.id),
        );
        const byId = new Map(EffectArray.map(ready, (connection) => [connection.id, connection]));
        const usable = EffectArray.filter(
          credentials,
          (credential) =>
            byId.get(credential.connectionId)?.credentialGeneration === credential.generation,
        );
        const usableIds = new Set(EffectArray.map(usable, (credential) => credential.connectionId));
        const results = yield* Effect.forEach(
          usable,
          (credential) => Effect.result(readConnectionCards(userId, credential)),
          { concurrency: 1 },
        );
        return {
          cards: EffectArray.flatMap(results, (result) =>
            result._tag === "Success"
              ? EffectArray.map(result.success.cards, (card) => ({
                  ...card,
                  connectionId: result.success.connectionId,
                }))
              : [],
          ),
          failures: [
            ...EffectArray.flatMap(results, (result) =>
              result._tag === "Failure" ? [result.failure] : [],
            ),
            ...EffectArray.map(
              EffectArray.filter(ready, (connection) => !usableIds.has(connection.id)),
              (connection) => ({
                connectionId: connection.id,
                reason: "Season facts are unavailable right now.",
              }),
            ),
          ],
        };
      });

    const readConnectionCards = (
      userId: UserId,
      credential: ReadyCredential,
    ): Effect.Effect<
      { readonly connectionId: ConnectionId; readonly cards: ReadonlyArray<ProviderTeamCard> },
      { readonly connectionId: ConnectionId; readonly reason: string }
    > =>
      Effect.gen(function* () {
        const session = yield* encryption.open({
          userId,
          connectionId: credential.connectionId,
          provider: credential.provider,
          envelope: credential.envelope,
        });
        const provider = yield* registry.requireProvider(credential.provider);
        const cards = yield* provider
          .readTeamCards({ provider: credential.provider, session })
          .pipe(Effect.timeout(Duration.seconds(8)));
        return { connectionId: credential.connectionId, cards };
      }).pipe(
        Effect.mapError(() => ({
          connectionId: credential.connectionId,
          reason: "Season facts are unavailable right now.",
        })),
      );

    const discoverTeams = (
      userId: UserId,
      inputs: ReadonlyArray<ConnectionIdInput>,
    ): Effect.Effect<ReadonlyArray<FantasyTeam>, ConnectionError> =>
      Effect.gen(function* () {
        const ids = [...new Set(EffectArray.map(inputs, (input) => input.id))];
        if (ids.length === 0) {
          return [];
        }
        const owned = yield* repository.loadOwned(userId, ids);
        const byId = new Map(EffectArray.map(owned, (record) => [record.id, record]));
        for (const id of ids) {
          const record = byId.get(id);
          if (record === undefined) {
            return yield* ConnectionNotFound.make({ id });
          }
          if (record.state._tag !== "Ready") {
            return yield* ConnectionLinkRejected.make({
              id,
              status: statusOf(record),
            });
          }
        }
        const credentials = yield* repository.loadCredentials(userId, ids);
        for (const credential of credentials) {
          const record = byId.get(credential.connectionId);
          if (
            record?.state._tag !== "Ready" ||
            record.state.credentialGeneration !== credential.generation
          ) {
            return yield* credentialPersistenceFailure();
          }
        }
        const at = yield* DateTime.now;
        const [active, existing] = yield* Effect.all(
          [repository.listConnections(userId), repository.listTeams(userId)],
          { concurrency: "unbounded" },
        );
        const activeIds = new Set<ConnectionId>();
        for (const connection of active) {
          if (
            connection.status === "ready" ||
            connection.status === "reconnect-required" ||
            connection.status === "linking"
          ) {
            activeIds.add(connection.id);
          }
        }
        const teamOwners = new Map<string, ConnectionId>();
        for (const team of existing) {
          if (activeIds.has(team.connectionId)) {
            teamOwners.set(team.providerTeamKey, team.connectionId);
          }
        }
        const discoveries = yield* Effect.forEach(
          credentials,
          (credential) => discoverConnection(userId, credential, at, teamOwners),
          { concurrency: 1 },
        );
        yield* repository.recordDiscoveries(userId, discoveries, at);
        const teams = yield* repository.listTeamsForConnections(userId, ids);
        yield* Effect.annotateCurrentSpan("connections.team_count", teams.length);
        return teams;
      });

    const discoverConnection = (
      userId: UserId,
      credential: ReadyCredential,
      at: DateTime.Utc,
      teamOwners: ReadonlyMap<string, ConnectionId>,
    ): Effect.Effect<TeamDiscovery, ConnectionError> =>
      Effect.gen(function* () {
        const session = yield* encryption
          .open({
            userId,
            connectionId: credential.connectionId,
            provider: credential.provider,
            envelope: credential.envelope,
          })
          .pipe(Effect.mapError(() => credentialPersistenceFailure()));
        const provider = yield* registry
          .requireProvider(credential.provider)
          .pipe(Effect.mapError(() => credentialPersistenceFailure()));
        const teams = yield* provider
          .discoverTeams({ provider: credential.provider, session })
          .pipe(
            Effect.catch((error) => {
              if (error._tag !== "provider.session_rejected") {
                return Effect.fail(connectionProviderError(credential.connectionId, error));
              }
              return Effect.gen(function* () {
                const marked = yield* Effect.result(
                  repository.markReconnectRequired(userId, [
                    {
                      id: credential.connectionId,
                      expectedGeneration: credential.generation,
                      evidence: sessionEvidenceOf(error),
                    },
                  ]),
                );
                if (marked._tag === "Failure") {
                  if (marked.failure._tag !== "connection.credential_generation_stale") {
                    return yield* marked.failure;
                  }
                  return yield* ConnectionProviderRejected.make({
                    id: credential.connectionId,
                  });
                }
                yield* repository.recordDiscoveries(
                  userId,
                  [{ connectionId: credential.connectionId, teams: [] }],
                  at,
                );
                return yield* ConnectionProviderRejected.make({ id: credential.connectionId });
              });
            }),
          );
        yield* repository.recordSessionProven(
          userId,
          credential.connectionId,
          credential.generation,
          at,
        );
        return {
          connectionId: credential.connectionId,
          teams: EffectArray.filter(teams, (team) => {
            const owner = teamOwners.get(team.providerTeamKey);
            return owner === undefined || owner === credential.connectionId;
          }),
        };
      });

    return Connections.of({
      list,
      link,
      completeReconnect,
      verify,
      disconnect,
      discoverTeams,
      listTeams,
      readTeamCards,
    });
  }),
);

type OwnedConnection = {
  readonly id: ConnectionId;
  readonly state: ConnectionLifecycleState;
};

function completionRejection(
  record: OwnedConnection,
  now: DateTime.Utc,
): ConnectionError | undefined {
  if (record.state._tag !== "Linking") {
    return ConnectionLinkRejected.make({ id: record.id, status: statusOf(record) });
  }
  if (DateTime.toEpochMillis(record.state.expiresAt) <= DateTime.toEpochMillis(now)) {
    return ConnectionLinkExpired.make({ id: record.id });
  }
  return undefined;
}

function statusOf(record: OwnedConnection): ConnectionStatus {
  switch (record.state._tag) {
    case "Linking":
      return "linking" as const;
    case "Ready":
      return "ready" as const;
    case "ReconnectRequired":
      return "reconnect-required" as const;
    case "Disconnected":
      return "disconnected" as const;
  }
}

function connectionProviderError(id: ConnectionId, error: ProviderFailure): ConnectionError {
  switch (error._tag) {
    case "provider.session_rejected":
      return ConnectionProviderRejected.make({ id });
    case "provider.request_failed":
      return ConnectionProviderUnavailable.make({ id, reason: "unavailable" });
    case "provider.response_invalid":
      return ConnectionProviderUnavailable.make({ id, reason: "invalid_response" });
  }
}

function credentialPersistenceFailure(): ConnectionPersistenceFailed {
  return ConnectionPersistenceFailed.make({
    cause: new Error("Provider credential could not be encrypted"),
  });
}

function annotateOneConnection(
  connections: ReadonlyArray<ProviderConnection>,
): Effect.Effect<void> {
  return connections.length === 1
    ? Effect.annotateCurrentSpan("connection.id", Array.getUnsafe(connections, 0).id)
    : Effect.void;
}
