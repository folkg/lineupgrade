import { Query } from "@effect/ui";
import { Effect, Schema } from "effect";

import { AppApi, AppApiError, type ConsentRequestOutcome } from "#ui/api/AppApi.ts";
import { jsonView } from "#ui/queries/schema.ts";

export class ConsentRequestQuery extends Query.Service<ConsentRequestQuery>()(
  "consent/ConsentRequestQuery",
  {
    args: {
      query: Schema.String,
    },
    success: jsonView<ConsentRequestOutcome>(),
    error: AppApiError,
    staleTime: "10 seconds",
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => ({ query }) => {
      const params = new URLSearchParams(query);
      const clientId = params.get("client_id");
      const signature = params.get("sig");
      return clientId !== null && clientId !== "" && signature !== null && signature !== ""
        ? api.readConsentRequest(query)
        : Effect.succeed({ _tag: "Invalid" } as const);
    }),
  );
}
