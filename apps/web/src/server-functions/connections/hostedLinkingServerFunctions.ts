import type { HostedLinkingSessionInput } from "@lineupkeep/backend/connections/HostedLinking";
import { createServerFn } from "@tanstack/solid-start";
import {
  deleteCookie,
  getRequest,
  setCookie,
  setResponseHeader,
} from "@tanstack/solid-start/server";
import { Redacted } from "effect";

import { cancelHostedLinking, startHostedLinking } from "#server/appUseCases.ts";
import type { StartHostedLinkingRequest } from "#server/connections/hostedLinkingPresentation.ts";

export const startHostedLinkingServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof StartHostedLinkingRequest.Encoded) => raw)
  .handler(({ data }) =>
    startHostedLinking({ request: getRequest(), data }).then((outcome) => {
      if (outcome.cookie !== undefined) {
        setResponseHeader("cache-control", "no-store");
        if (outcome.cookie.kind === "set") {
          setCookie(outcome.cookie.name, Redacted.value(outcome.cookie.value), {
            httpOnly: true,
            maxAge: outcome.cookie.maxAge,
            path: outcome.cookie.path,
            sameSite: "strict",
            secure: outcome.cookie.secure,
          });
        }
      }
      return outcome.result;
    }),
  );

export const cancelHostedLinkingServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof HostedLinkingSessionInput.Encoded) => raw)
  .handler(({ data }) =>
    cancelHostedLinking({ request: getRequest(), data }).then((outcome) => {
      if (outcome.cookie !== undefined) {
        setResponseHeader("cache-control", "no-store");
        if (outcome.cookie.kind === "delete") {
          deleteCookie(outcome.cookie.name, { path: outcome.cookie.path });
        }
      }
      return outcome.result;
    }),
  );
