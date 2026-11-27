import { createIsomorphicFn, createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";
import { Schema } from "effect";

import { consentQuery } from "#browser/consent/consentLocation.ts";
import { decideConsent, readConsentRequest } from "#server/appUseCases.ts";
import { ConsentDecisionInput, ConsentRequestInput } from "#server/auth/authServer.ts";

export const currentConsentQuery = createIsomorphicFn()
  .server(() => new URL(getRequest().url).search.slice(1))
  .client(consentQuery);

export const consentRequestServerFn = createServerFn({ method: "GET" })
  .validator(Schema.toStandardSchemaV1(ConsentRequestInput))
  .handler(({ data }) =>
    readConsentRequest({ request: getRequest(), data }).then((outcome) => {
      if (outcome._tag === "Invalid") {
        throw new Response("Invalid consent request", { status: 400 });
      }
      return outcome.data;
    }),
  );

export const decideConsentServerFn = createServerFn({ method: "POST" })
  .validator(Schema.toStandardSchemaV1(ConsentDecisionInput))
  .handler(({ data }) =>
    decideConsent({ request: getRequest(), data }).then((outcome) => {
      if (outcome._tag === "Invalid") {
        throw new Response("Invalid consent request", { status: 400 });
      }
      return outcome.data;
    }),
  );
