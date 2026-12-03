import { Context, Effect, Layer, Queue, Stream } from "effect";

import {
  encodeHostedBrowserInput,
  type HostedBrowserInput,
  type HostedBrowserMessage,
  parseHostedBrowserMessage,
} from "#contracts/connections/hostedBrowserProtocol.ts";

export type HostedBrowserStreamEvent =
  | { readonly _tag: "Message"; readonly message: HostedBrowserMessage }
  | { readonly _tag: "Frame"; readonly url: string }
  | { readonly _tag: "Disconnected" }
  | { readonly _tag: "ConnectionError" };

export interface HostedBrowserClientShape {
  readonly connect: (
    sessionId: string,
    streamPath: string,
  ) => Stream.Stream<HostedBrowserStreamEvent>;
  readonly send: (sessionId: string, input: HostedBrowserInput) => Effect.Effect<void>;
}

const makeLiveHostedBrowserClient = (): HostedBrowserClientShape => {
  const sockets = new Map<string, WebSocket>();

  return {
    connect: (sessionId, streamPath) =>
      Stream.callback<HostedBrowserStreamEvent>(
        Effect.fnUntraced(function* (queue) {
          if (typeof window === "undefined" || typeof WebSocket === "undefined") {
            return;
          }
          const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
          const socketUrl = `${protocol}//${window.location.host}${streamPath}`;
          const socket = new WebSocket(socketUrl);
          socket.binaryType = "arraybuffer";
          sockets.set(sessionId, socket);
          let currentFrameUrl: string | undefined;

          socket.onmessage = (event) => {
            if (sockets.get(sessionId) !== socket) {
              return;
            }
            if (typeof event.data === "string") {
              const parsed = parseHostedBrowserMessage(event.data);
              if (parsed !== undefined) {
                Queue.offerUnsafe(queue, { _tag: "Message", message: parsed });
              }
              return;
            }
            if (event.data instanceof ArrayBuffer) {
              const next = URL.createObjectURL(new Blob([event.data], { type: "image/jpeg" }));
              if (currentFrameUrl !== undefined) {
                URL.revokeObjectURL(currentFrameUrl);
              }
              currentFrameUrl = next;
              Queue.offerUnsafe(queue, { _tag: "Frame", url: next });
            }
          };

          socket.onclose = () => {
            if (sockets.get(sessionId) === socket) {
              sockets.delete(sessionId);
              Queue.offerUnsafe(queue, { _tag: "Disconnected" });
            }
          };

          socket.onerror = () => {
            if (sockets.get(sessionId) === socket) {
              Queue.offerUnsafe(queue, { _tag: "ConnectionError" });
            }
          };

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              if (sockets.get(sessionId) === socket) {
                sockets.delete(sessionId);
              }
              socket.close();
              if (currentFrameUrl !== undefined) {
                URL.revokeObjectURL(currentFrameUrl);
                currentFrameUrl = undefined;
              }
            }),
          );
        }),
      ),
    send: (sessionId, input) =>
      Effect.sync(() => {
        const socket = sockets.get(sessionId);
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(encodeHostedBrowserInput(input));
        }
      }),
  };
};

export class HostedBrowserClient extends Context.Service<
  HostedBrowserClient,
  HostedBrowserClientShape
>()("@lineupgrade/web/ui/pages/HostedBrowserClient") {
  static readonly layerLive: Layer.Layer<HostedBrowserClient> = Layer.sync(
    HostedBrowserClient,
    makeLiveHostedBrowserClient,
  );

  static readonly layerTest = (
    overrides: Partial<HostedBrowserClientShape> = {},
  ): Layer.Layer<HostedBrowserClient> =>
    Layer.succeed(HostedBrowserClient, {
      connect: () => Stream.empty,
      send: () => Effect.void,
      ...overrides,
    });
}
