import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";

import {
  endOtherSignInSessions,
  endSignInSession,
  listSignInSessions,
} from "#server/appUseCases.ts";

export const listSignInSessionsServerFn = createServerFn({ method: "GET" }).handler(() =>
  listSignInSessions(getRequest()),
);

export const endSignInSessionServerFn = createServerFn({ method: "POST" })
  .validator((raw: { readonly session: string }) => raw)
  .handler(({ data }) => endSignInSession({ request: getRequest(), data }));

export const endOtherSignInSessionsServerFn = createServerFn({ method: "POST" }).handler(() =>
  endOtherSignInSessions(getRequest()),
);
