import { Query } from "@effect/ui";
import { Effect } from "effect";

import type { ConnectionView } from "#contracts/connections/connectionContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { ConnectionsTag, SessionTag } from "#ui/queries/tags.ts";

export class ConnectionsQuery extends Query.Service<ConnectionsQuery>()(
  "connections/ConnectionsQuery",
  {
    success: jsonView<ReadonlyArray<ConnectionView>>(),
    error: AppQueryError,
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    tags: [ConnectionsTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.listConnections())),
  );
}
