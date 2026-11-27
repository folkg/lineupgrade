import { defineWebSocketHandler } from "h3";

import { prepareHostedLinkingStream } from "./hostedLinkingStream.ts";

export default defineWebSocketHandler((event) => {
  const sessionId = event.context.params?.["sessionId"];
  if (sessionId === undefined) {
    throw new Error("The hosted linking stream requires a session id");
  }
  return prepareHostedLinkingStream(event.req, sessionId).then((prepared) =>
    prepared._tag === "Rejected"
      ? {
          upgrade: (): never => {
            throw new Response(prepared.message, {
              status: prepared.status,
              headers: { "cache-control": "no-store" },
            });
          },
        }
      : {
          open: (peer): void => prepared.open(peer),
          message: (peer, message): void => prepared.message(peer, message.text()),
          close: (): void => prepared.close(),
        },
  );
});
