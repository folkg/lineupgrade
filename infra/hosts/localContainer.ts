import { createServer, isIP } from "node:net";

import * as Docker from "@alchemy.run/docker";
import { EffectString } from "@lineupkeep/collections";
import * as Command from "alchemy/Command";
import * as Output from "alchemy/Output";
import { Stage } from "alchemy/Stage";
import { Effect, Layer, Redacted, Schema } from "effect";
import { Array as EffectArray } from "effect";
import { Option as EffectOption } from "effect";

import { buildHostedBrowserImage } from "#infra/build/hostedBrowser.ts";
import { buildNodeImage } from "#infra/build/node.ts";
import { localDatabaseName } from "#infra/local/Postgres.ts";
import { HostDeployment } from "#infra/services/HostDeployment.ts";
import type { HostEnvironment, LocalHostOptions } from "#infra/services/HostDeployment.ts";

function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

export function localContainerPlatform(arch: string): string {
  return arch === "arm64" ? "linux/arm64" : "linux/amd64";
}

export function localContainerHost(
  environment: HostEnvironment,
  options: LocalHostOptions = {},
): Layer.Layer<
  HostDeployment,
  never,
  | Docker.Docker
  | import("alchemy").Provider<Command.Build>
  | import("alchemy").Provider<Command.Dev>
  | Docker.Providers
  | Stage
> {
  return Layer.effect(HostDeployment)(
    Effect.gen(function* () {
      const docker = yield* Docker.Docker;
      const inspectedBridge = yield* docker.network.inspect("bridge").pipe(Effect.orDie);
      const bridge = yield* Schema.decodeUnknownEffect(BridgeNetwork)(inspectedBridge).pipe(
        Effect.orDie,
      );
      const gateways = EffectArray.flatMap(bridge.IPAM.Config, ({ Gateway }) => {
        const flatMapped1 = Gateway === undefined || Gateway === "" ? [] : [Gateway];
        return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
      });
      const ownedAddresses = yield* Effect.promise(() => bindableAddresses(gateways));
      const relayNetwork = containerRelayNetwork(process.platform, gateways, ownedAddresses);
      const platform = localContainerPlatform(process.arch);
      const image = yield* buildNodeImage(options.programs, platform);
      const containerEnvironment: Record<string, HostEnvironment[string]> = { ...environment };

      for (const name of ["DATABASE_URL", "RESEND_API_BASE_URL", "OTEL_EXPORTER_OTLP_ENDPOINT"]) {
        const value = environment[name];
        if (value === undefined) {
          continue;
        }
        containerEnvironment[name] = yield* relayLoopbackEndpoint(
          `Relay-${name}`,
          value,
          relayNetwork,
        );
      }
      const ownership = options.ownership ?? {
        name: localDatabaseName(yield* Stage),
        lockDirectory: new URL("../.alchemy", import.meta.url).pathname,
      };
      const descriptorKey = environment["HOSTED_BROWSER_DESCRIPTOR_KEY"];
      let hostedBrowserHealthUrl: Output.Output<string> | undefined;
      if (descriptorKey !== undefined && descriptorKey !== "") {
        const hostedBrowserImage = yield* buildHostedBrowserImage(platform);
        const appEnv = environment["APP_ENV"];
        const betterAuthUrl = environment["BETTER_AUTH_URL"];
        const allowFixtureOrigin =
          (appEnv === "test" || appEnv === "development") && betterAuthUrl !== undefined;
        const fixtureOrigin = allowFixtureOrigin
          ? yield* relayLoopbackEndpoint(
              "Relay-HOSTED_BROWSER_FIXTURE_ORIGIN",
              betterAuthUrl,
              relayNetwork,
              { originOnly: true },
            )
          : undefined;
        const hostedBrowser = yield* Docker.Container("HostedBrowser", {
          name: `${ownership.name}-hosted-browser`,
          image: hostedBrowserImage,
          environment: {
            NODE_ENV: "production",
            PORT: "8080",
            HOSTED_BROWSER_DESCRIPTOR_KEY: descriptorKey,
            ...(appEnv === undefined ? {} : { APP_ENV: appEnv }),
            ...(fixtureOrigin === undefined
              ? {}
              : { HOSTED_BROWSER_FIXTURE_ORIGIN: fixtureOrigin }),
          },
          ports: [
            {
              external: "127.0.0.1:",
              internal: 8080,
            },
          ],
          labels: {
            "lineupkeep.disposable": "test-hosted-browser",
            "lineupkeep.lock": ownership.lockDirectory,
          },
          networkMode: "bridge",
          extraHosts: [`host.docker.internal:${relayNetwork.host}`],
          stopTimeout: "15 seconds",
          start: true,
        });
        const hostedBrowserHostUrl = Output.map(hostedBrowser.ports, (ports) => {
          const port = ports["8080/tcp"];
          if (port === undefined) {
            throw new Error("Hosted browser container did not publish its port");
          }
          return `http://127.0.0.1:${port}`;
        });
        const hostedBrowserRelayUrl = yield* relayLoopbackEndpoint(
          "Relay-HOSTED_BROWSER_URL",
          hostedBrowserHostUrl,
          relayNetwork,
          { originOnly: true },
        );
        containerEnvironment["HOSTED_BROWSER_URL"] = hostedBrowserRelayUrl;
        containerEnvironment["HOSTED_BROWSER_DESCRIPTOR_KEY"] = descriptorKey;
        if (fixtureOrigin !== undefined) {
          containerEnvironment["HOSTED_BROWSER_FIXTURE_ORIGIN"] = fixtureOrigin;
        }
        hostedBrowserHealthUrl = Output.map(hostedBrowserHostUrl, (base) => `${base}/healthz`);
      }
      const web = yield* Docker.Container("Web", {
        name: `${ownership.name}-web`,
        image,
        environment: {
          ...containerEnvironment,
          NODE_ENV: "production",
          HOST: "0.0.0.0",
          PORT: "3000",
        },
        ports: [
          {
            external: "127.0.0.1:",
            internal: 3000,
          },
        ],
        labels: { "lineupkeep.disposable": "test-web", "lineupkeep.lock": ownership.lockDirectory },
        networkMode: "bridge",
        extraHosts: [`host.docker.internal:${relayNetwork.host}`],
        stopTimeout: "30 seconds",
        start: true,
      });
      const url = Output.map(web.ports, (ports) => {
        const port = ports["3000/tcp"];
        if (port === undefined) {
          throw new Error("Container did not publish its application port");
        }
        return `http://127.0.0.1:${port}`;
      });
      return {
        url,
        healthUrl: url,
        ...(hostedBrowserHealthUrl === undefined ? {} : { hostedBrowserHealthUrl }),
        artifact: image.imageRef,
      };
    }),
  );
}

function relayLoopbackEndpoint(
  id: string,
  value: HostEnvironment[string],
  relayNetwork: { readonly bind: string; readonly host: string },
  options: { readonly originOnly?: boolean } = {},
): Effect.Effect<
  Output.Output<string | Redacted.Redacted<string>>,
  never,
  import("alchemy").Provider<Command.Dev>
> {
  return Effect.gen(function* () {
    const endpoint = Output.map(Output.asOutput(value), (input) => {
      const url = new URL(Redacted.isRedacted(input) ? Redacted.value(input) : input);
      return {
        value: input,
        url,
        secret: Redacted.isRedacted(input),
        loopback: ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname),
      };
    });
    const relay = yield* Command.Dev(id, {
      cwd: new URL("../../", import.meta.url).pathname,
      command: "node infra/local/loopbackRelay.ts",
      env: {
        RELAY_HOST: Output.map(endpoint, ({ url }) =>
          EffectString.replace(url.hostname, /^\[|\]$/gu, ""),
        ),
        RELAY_BIND: Output.map(endpoint, ({ loopback }) =>
          loopback ? relayNetwork.bind : "127.0.0.1",
        ),
        RELAY_PORT: Output.map(
          endpoint,
          ({ url }) =>
            url.port ||
            (url.protocol === "postgres:" || url.protocol === "postgresql:"
              ? "5432"
              : url.protocol === "https:"
                ? "443"
                : "80"),
        ),
      },
    });
    return Output.map(Output.all(endpoint, relay.url), ([original, address]) => {
      if (address === undefined) {
        throw new Error("Container relay did not report an assigned port");
      }
      if (!original.loopback) {
        return original.value;
      }
      const url = new URL(original.url.href);
      url.hostname = "host.docker.internal";
      url.port = new URL(address).port;
      const formatted = options.originOnly === true ? url.origin : url.href;
      return original.secret ? Redacted.make(formatted) : formatted;
    });
  });
}

export function containerRelayNetwork(
  platform: NodeJS.Platform,
  gateways: ReadonlyArray<string>,
  ownedAddresses: ReadonlyArray<string>,
): { readonly bind: string; readonly host: string } {
  if (platform === "darwin") {
    return { bind: "127.0.0.1", host: "host-gateway" };
  }
  const gateway = EffectOption.getOrUndefined(
    EffectArray.findFirst(
      gateways,
      (address) => isIP(address) === 4 && address !== "0.0.0.0" && ownedAddresses.includes(address),
    ),
  );
  if (platform !== "linux" || gateway === undefined) {
    throw new Error(
      `Cannot determine a safe Docker bridge relay address on this host; inspected bridge gateways: ${describeAddresses(gateways)}; addresses the host could bind: ${describeAddresses(ownedAddresses)}`,
    );
  }
  return { bind: gateway, host: "host-gateway" };
}

async function bindableAddresses(addresses: ReadonlyArray<string>): Promise<ReadonlyArray<string>> {
  const attempts = await Promise.all(
    EffectArray.map(addresses, async (address) =>
      (await canListenOn(address)) ? address : undefined,
    ),
  );
  return EffectArray.filter(attempts, (address): address is string => address !== undefined);
}

function canListenOn(address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer((socket) => socket.destroy());
    server.once("error", () => resolve(false));
    server.listen(0, address, () => {
      server.close(() => resolve(true));
    });
  });
}

function describeAddresses(addresses: ReadonlyArray<string>): string {
  return addresses.length === 0 ? "none" : EffectArray.join(addresses, ", ");
}

const BridgeNetwork = Schema.Struct({
  IPAM: Schema.Struct({
    Config: Schema.Array(Schema.Struct({ Gateway: Schema.optional(Schema.String) })),
  }),
});
