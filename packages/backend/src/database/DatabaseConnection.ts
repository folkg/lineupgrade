import {
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  String as EffectString,
} from "effect";

import { databaseUrlConfig, decodeDatabaseUrl } from "#config/DatabaseUrl.ts";

export class DatabaseConnection extends Context.Service<
  DatabaseConnection,
  DatabaseConnectionSettings
>()("@lineupgrade/backend/database/DatabaseConnection") {
  static fromConfig(options: {
    readonly idleTimeout: Duration.Input;
  }): Layer.Layer<DatabaseConnection, Config.ConfigError> {
    return Layer.effect(DatabaseConnection)(
      Effect.gen(function* () {
        const url = yield* databaseUrlConfig;
        const prepareOverride = yield* Config.option(Config.Boolean("DATABASE_PREPARE_STATEMENTS"));
        const inferred = inferDatabasePooling(Redacted.value(url));
        return {
          url,
          pooled: inferred.pooled,
          prepareStatements: Option.getOrElse(prepareOverride, () => inferred.prepareStatements),
          idleTimeout: Duration.fromInputUnsafe(options.idleTimeout),
          maxConnections: 10,
          authMaxConnections: 4,
        };
      }),
    );
  }

  static fromConnectionString(options: {
    readonly connectionString: () => string;
    readonly prepareStatements: boolean;
  }): Layer.Layer<DatabaseConnection, Config.ConfigError> {
    return Layer.effect(DatabaseConnection)(
      Effect.suspend(() => decodeDatabaseUrl(options.connectionString())).pipe(
        Effect.map((url) => {
          const inferred = inferDatabasePooling(Redacted.value(url));
          return {
            url,
            pooled: inferred.pooled,
            prepareStatements: options.prepareStatements,
            idleTimeout: Duration.seconds(10),
            maxConnections: 10,
            authMaxConnections: 4,
          };
        }),
      ),
    );
  }
}

function inferDatabasePooling(rawUrl: string): {
  readonly pooled: boolean;
  readonly prepareStatements: boolean;
} {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { pooled: false, prepareStatements: true };
  }
  const poolerParam = url.searchParams.get("pooler");
  const pgbouncerParam = url.searchParams.get("pgbouncer");
  const prepareParam = url.searchParams.get("prepare");
  const pooledDisabled = poolerParam === "false" || poolerParam === "0";
  const pooled =
    !pooledDisabled &&
    (poolerParam === "true" ||
      poolerParam === "1" ||
      pgbouncerParam === "true" ||
      pgbouncerParam === "1" ||
      EffectString.includes("-pooler.")(EffectString.toLowerCase(url.hostname)) ||
      url.port === "6432" ||
      url.port === "6543");
  const prepareStatements =
    prepareParam === "false" || prepareParam === "0"
      ? false
      : prepareParam === "true" || prepareParam === "1"
        ? true
        : !pooled;
  return { pooled, prepareStatements };
}

export type DatabaseConnectionSettings = {
  readonly url: Redacted.Redacted<string>;
  readonly pooled: boolean;
  readonly prepareStatements: boolean;
  readonly idleTimeout: Duration.Duration;
  readonly maxConnections: number;
  readonly authMaxConnections: number;
};
