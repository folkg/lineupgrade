import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";

import { eraseAccount, getAccountExportStatus } from "#server/appUseCases.ts";

export const eraseAccountServerFn = createServerFn({ method: "POST" })
  .validator((raw: { readonly confirmation: string }) => raw)
  .handler(({ data }) => eraseAccount({ request: getRequest(), data }));

export const getAccountExportStatusServerFn = createServerFn({ method: "GET" }).handler(() =>
  getAccountExportStatus(getRequest()),
);
