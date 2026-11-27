import { expect, it } from "@effect/vitest";
import { ConfigProvider, Duration, Effect, Layer } from "effect";
import type { Config } from "effect";

import layerTools from "#runtime/ProvideLayer.ts";

import { DatabaseConnection } from "./DatabaseConnection.ts";
import type { DatabaseConnectionSettings } from "./DatabaseConnection.ts";

function resolveFromConfig(
  env: Readonly<Record<string, string>>,
): Effect.Effect<DatabaseConnectionSettings, Config.ConfigError> {
  return DatabaseConnection.use(Effect.succeed).pipe(
    layerTools.provide(
      DatabaseConnection.fromConfig({ idleTimeout: Duration.seconds(10) }).pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
      ),
    ),
  );
}

it.effect("enables prepared statements and disables pooler mode for direct local URLs", () =>
  Effect.gen(function* () {
    const settings = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@localhost:5432/lineupkeep_app",
    });

    expect(settings.pooled).toBe(false);
    expect(settings.prepareStatements).toBe(true);
    expect(settings.maxConnections).toBe(10);
    expect(settings.authMaxConnections).toBe(4);
  }),
);

it.effect("infers pooler mode and disables prepared statements for Neon -pooler hosts", () =>
  Effect.gen(function* () {
    const settings = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@ep-amber-pooler.us-east-2.aws.neon.tech/neondb",
    });

    expect(settings.pooled).toBe(true);
    expect(settings.prepareStatements).toBe(false);
  }),
);

it.effect("infers pooler mode on standard transaction pooler ports 6432 and 6543", () =>
  Effect.gen(function* () {
    const port6432 = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@db.example.com:6432/app",
    });
    const port6543 = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@db.example.com:6543/app",
    });

    expect(port6432.pooled).toBe(true);
    expect(port6432.prepareStatements).toBe(false);
    expect(port6543.pooled).toBe(true);
    expect(port6543.prepareStatements).toBe(false);
  }),
);

it.effect("respects URL pooler and prepare query parameters", () =>
  Effect.gen(function* () {
    const pgbouncer = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@db.example.com:5432/app?pgbouncer=true",
    });
    const poolerParam = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@db.example.com:5432/app?pooler=true",
    });
    const disabledPrepare = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@db.example.com:5432/app?prepare=false",
    });
    const enabledPrepare = yield* resolveFromConfig({
      DATABASE_URL:
        "postgres://user:password@ep-amber-pooler.us-east-2.aws.neon.tech/neondb?prepare=true",
    });

    expect(pgbouncer.pooled).toBe(true);
    expect(pgbouncer.prepareStatements).toBe(false);
    expect(poolerParam.pooled).toBe(true);
    expect(poolerParam.prepareStatements).toBe(false);
    expect(disabledPrepare.pooled).toBe(false);
    expect(disabledPrepare.prepareStatements).toBe(false);
    expect(enabledPrepare.pooled).toBe(true);
    expect(enabledPrepare.prepareStatements).toBe(true);
  }),
);

it.effect("honors DATABASE_PREPARE_STATEMENTS env override over URL inference", () =>
  Effect.gen(function* () {
    const enabled = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@ep-amber-pooler.us-east-2.aws.neon.tech/neondb",
      DATABASE_PREPARE_STATEMENTS: "true",
    });
    const disabled = yield* resolveFromConfig({
      DATABASE_URL: "postgres://user:password@localhost:5432/lineupkeep_app",
      DATABASE_PREPARE_STATEMENTS: "false",
    });

    expect(enabled.pooled).toBe(true);
    expect(enabled.prepareStatements).toBe(true);
    expect(disabled.pooled).toBe(false);
    expect(disabled.prepareStatements).toBe(false);
  }),
);
