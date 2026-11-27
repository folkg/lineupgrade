import type { ConnectionIdInput } from "@lineupkeep/backend/connections/Connection";
import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";

import { disconnectConnection, listConnections } from "#server/appUseCases.ts";

export const listConnectionsServerFn = createServerFn({ method: "GET" }).handler(() =>
  listConnections(getRequest()),
);

export const disconnectServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof ConnectionIdInput.Encoded) => raw)
  .handler(({ data }) => disconnectConnection({ request: getRequest(), data }));
