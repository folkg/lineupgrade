import { Effect, Layer, Stream } from "effect";
import { Array as EffectArray } from "effect";

import { ConnectionPersistenceFailed } from "#contexts/connections/Connection.ts";
import {
  CredentialKeyCensus,
  type CredentialKeyReport,
  type CredentialKeyUsage,
} from "#contexts/connections/CredentialKeyCensus.ts";

import { ConnectionCredentialEncryption } from "./ConnectionCredentialEncryption.ts";
import { ConnectionCredentialRepository } from "./ConnectionCredentialRepository.ts";
import { decodeCredentialEnvelope } from "./CredentialEnvelope.ts";

export const CredentialKeyCensusLive = Layer.effect(
  CredentialKeyCensus,
  Effect.gen(function* () {
    const encryption = yield* ConnectionCredentialEncryption;
    const credentials = yield* ConnectionCredentialRepository;

    const report = Effect.fn("CredentialKeyCensus.report")(function* () {
      const counts = yield* Stream.runFoldEffect(
        credentials.envelopes,
        () => new Map<number, number>(),
        (acc, envelope) =>
          decodeCredentialEnvelope(envelope).pipe(
            Effect.mapBoth({
              onFailure: (cause) => ConnectionPersistenceFailed.make({ cause }),
              onSuccess: (decoded) => {
                acc.set(decoded.keyVersion, (acc.get(decoded.keyVersion) ?? 0) + 1);
                return acc;
              },
            }),
          ),
      );
      const usage = toSortedUsage(counts);
      const currentKeyVersion = encryption.currentKeyVersion;
      const readable = new Set([currentKeyVersion, ...encryption.retainedKeyVersions]);
      const summary: CredentialKeyReport = {
        currentKeyVersion,
        retainedKeyVersions: encryption.retainedKeyVersions,
        usage,
        olderEnvelopes: totalMatching(usage, (entry) => entry.keyVersion !== currentKeyVersion),
        unreadableEnvelopes: totalMatching(usage, (entry) => !readable.has(entry.keyVersion)),
      };
      yield* Effect.annotateCurrentSpan({
        "connection.credential_current_key_version": summary.currentKeyVersion,
        "connection.credential_older_envelopes": summary.olderEnvelopes,
        "connection.credential_unreadable_envelopes": summary.unreadableEnvelopes,
        "connection.credential_key_versions": EffectArray.map(
          summary.usage,
          (entry) => `${String(entry.keyVersion)}:${String(entry.envelopes)}`,
        ),
      });
      return summary;
    });

    return CredentialKeyCensus.of({ report: report() });
  }),
);

function toSortedUsage(counts: ReadonlyMap<number, number>): ReadonlyArray<CredentialKeyUsage> {
  return EffectArray.map(
    [...counts].sort(([left], [right]) => left - right),
    ([keyVersion, envelopes]) => ({ keyVersion, envelopes }),
  );
}

function totalMatching(
  usage: ReadonlyArray<CredentialKeyUsage>,
  matches: (entry: CredentialKeyUsage) => boolean,
): number {
  return EffectArray.reduce(
    EffectArray.filter(usage, matches),
    0,
    (total, entry) => total + entry.envelopes,
  );
}
