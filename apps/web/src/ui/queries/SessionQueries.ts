import { Query } from "@effect/ui";
import { Effect } from "effect";

import type {
  SessionView,
  SignInMethodsView,
  SignInSessionListData,
} from "#contracts/auth/authContract.ts";
import { AppApi, AppApiError } from "#ui/api/AppApi.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { SessionTag, SignInSessionsTag } from "#ui/queries/tags.ts";

export class SessionQuery extends Query.Service<SessionQuery>()("session/SessionQuery", {
  success: jsonView<SessionView>(),
  error: AppApiError,
  staleTime: Number.POSITIVE_INFINITY,
  tags: [SessionTag],
}) {
  static readonly layer = this.toLayer(Effect.map(AppApi, (api) => () => api.readSession()));
}

export class SignInMethodsQuery extends Query.Service<SignInMethodsQuery>()(
  "session/SignInMethodsQuery",
  {
    success: jsonView<SignInMethodsView>(),
    error: AppApiError,
    staleTime: Number.POSITIVE_INFINITY,
  },
) {
  static readonly layer = this.toLayer(Effect.map(AppApi, (api) => () => api.readSignInMethods()));
}

export class SignInSessionsQuery extends Query.Service<SignInSessionsQuery>()(
  "session/SignInSessionsQuery",
  {
    success: jsonView<SignInSessionListData>(),
    error: AppQueryError,
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    tags: [SignInSessionsTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.listSignInSessions())),
  );
}
