import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";

import type { SessionView, SignInMethodsView } from "#contracts/auth/authContract.ts";
import { readAuthSession, readSignInMethods } from "#server/appUseCases.ts";

export const getAuthSessionServerFn = createServerFn({ method: "GET" }).handler(
  (): Promise<SessionView> => readAuthSession(getRequest()),
);

export const getSignInMethodsServerFn = createServerFn({ method: "GET" }).handler(
  (): Promise<SignInMethodsView> => readSignInMethods(getRequest()),
);
