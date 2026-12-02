import { and, asc, eq, gt } from "drizzle-orm";
import { Context, DateTime, Effect, Layer, Option, Stream } from "effect";
import { Array as EffectArray } from "effect";

import type { UserId } from "#contexts/auth/User.ts";
import type { ConnectionId } from "#contexts/connections/Connection.ts";
import { ConnectionPersistenceFailed } from "#contexts/connections/Connection.ts";

import { ConnectionsDatabase } from "./ConnectionsDatabase.ts";
import { providerCredentials } from "./ConnectionTables.ts";

const credentialPageSize = 500;

type RewrapCredentialCommand = {
  readonly userId: UserId;
  readonly connectionId: ConnectionId;
  readonly previousEnvelope: string;
  readonly rewrappedEnvelope: string;
};

export class ConnectionCredentialRepository extends Context.Service<ConnectionCredentialRepository>()(
  "@lineupkeep/backend/contexts/connections/internal/ConnectionCredentialRepository",
  {
    make: Effect.gen(function* () {
      const database = yield* ConnectionsDatabase;

      const envelopes: Stream.Stream<string, ConnectionPersistenceFailed> = Stream.paginate(
        Option.none<string>(),
        (cursor) =>
          Effect.gen(function* () {
            const base = database
              .select({
                connectionId: providerCredentials.connectionId,
                envelope: providerCredentials.envelope,
              })
              .from(providerCredentials);
            const rows = yield* (
              Option.isSome(cursor)
                ? base.where(gt(providerCredentials.connectionId, cursor.value))
                : base
            )
              .orderBy(asc(providerCredentials.connectionId))
              .limit(credentialPageSize)
              .pipe(Effect.mapError((cause) => ConnectionPersistenceFailed.make({ cause })));
            const last = rows[rows.length - 1];
            const nextCursor =
              rows.length < credentialPageSize || last === undefined
                ? Option.none<Option.Option<string>>()
                : Option.some(Option.some(last.connectionId));
            return [EffectArray.map(rows, (row) => row.envelope), nextCursor] as const;
          }),
      );

      const rewrap = Effect.fn("ConnectionCredentialRepository.rewrap")(function* (
        command: RewrapCredentialCommand,
      ) {
        const now = yield* DateTime.now;
        const replaced = yield* database
          .update(providerCredentials)
          .set({
            envelope: command.rewrappedEnvelope,
            updatedAt: DateTime.toDateUtc(now),
          })
          .where(
            and(
              eq(providerCredentials.connectionId, command.connectionId),
              eq(providerCredentials.userId, command.userId),
              eq(providerCredentials.envelope, command.previousEnvelope),
            ),
          )
          .returning({ connectionId: providerCredentials.connectionId })
          .pipe(Effect.mapError((cause) => ConnectionPersistenceFailed.make({ cause })));
        return replaced.length > 0;
      });

      return { envelopes, rewrap };
    }),
  },
) {
  static readonly layer = Layer.effect(this)(this.make);
}
