import {
  AuthenticationInvalidResponse,
  AuthenticationUnavailable,
} from "@lineupgrade/backend/auth/Auth";
import type { SignInSessionId } from "@lineupgrade/backend/auth/SignInSessions";
import type { UserId } from "@lineupgrade/backend/auth/User";
import type {
  BackendOperation,
  BackendServices,
  WorkerBackendServices,
} from "@lineupgrade/backend/runtime/BackendRuntime";
import type { RequestContext } from "@lineupgrade/backend/runtime/RequestContext";
import { Effect, Schema } from "effect";
import { dual } from "effect/Function";

import { deploymentTarget } from "#deployment-target";

import { withAuthenticatedUser } from "./auth/authenticatedUser.ts";

export const runUseCase: {
  <A, E, R extends BackendServices, Code extends string>(
    operation: BackendOperation,
    useCase: (
      userId: UserId,
      sessionId: SignInSessionId,
    ) => Effect.Effect<A, E, R | RequestContext>,
    mapExpectedError: (error: E) => ExpectedFailure<Code>,
  ): (request: Request) => Promise<
    | import("#contracts/auth/authContract.ts").AuthenticationFailureResult
    | {
        type: "error";
        error: {
          type: Code;
        };
      }
    | {
        type: "success";
        data: A;
      }
  >;
  <A, E, R extends BackendServices, Code extends string>(
    request: Request,
    operation: BackendOperation,
    useCase: (
      userId: UserId,
      sessionId: SignInSessionId,
    ) => Effect.Effect<A, E, R | RequestContext>,
    mapExpectedError: (error: E) => ExpectedFailure<Code>,
  ): Promise<
    | import("#contracts/auth/authContract.ts").AuthenticationFailureResult
    | {
        type: "error";
        error: {
          type: Code;
        };
      }
    | {
        type: "success";
        data: A;
      }
  >;
} = dual(
  4,
  <A, E, R extends BackendServices, Code extends string>(
    request: Request,
    operation: BackendOperation,
    useCase: (
      userId: UserId,
      sessionId: SignInSessionId,
    ) => Effect.Effect<A, E, R | RequestContext>,
    mapExpectedError: (error: E) => ExpectedFailure<Code>,
  ): Promise<
    | import("#contracts/auth/authContract.ts").AuthenticationFailureResult
    | {
        type: "error";
        error: {
          type: Code;
        };
      }
    | {
        type: "success";
        data: A;
      }
  > => {
    const program = authenticatedUseCase(useCase, mapExpectedError).pipe(
      Effect.tapError((error) =>
        Effect.annotateCurrentSpan({
          "app.outcome": "failure",
          "error.type": error._tag,
          "http.response.status_code": 503,
        }),
      ),
    );
    return runBackend(request, operation, program).catch(mapAuthenticationFailure);
  },
);

export const runBackend: {
  <A, E, R extends BackendServices | RequestContext>(
    operation: BackendOperation,
    program: Effect.Effect<A, E, R>,
  ): (request: Request) => Promise<A>;
  <A, E, R extends BackendServices | RequestContext>(
    request: Request,
    operation: BackendOperation,
    program: Effect.Effect<A, E, R>,
  ): Promise<A>;
} = dual(
  3,
  <A, E, R extends BackendServices | RequestContext>(
    request: Request,
    operation: BackendOperation,
    program: Effect.Effect<A, E, R>,
  ): Promise<A> => deploymentTarget.backend.run(program, request, operation),
);

export const runWorkerBackend: {
  <A, E, R extends WorkerBackendServices | RequestContext>(
    request: Request,
    operation: BackendOperation,
  ): (program: Effect.Effect<A, E, R>) => Promise<A>;
  <A, E, R extends WorkerBackendServices | RequestContext>(
    request: Request,
    operation: BackendOperation,
    program: Effect.Effect<A, E, R>,
  ): Promise<A>;
} = dual(
  3,
  <A, E, R extends WorkerBackendServices | RequestContext>(
    request: Request,
    operation: BackendOperation,
    program: Effect.Effect<A, E, R>,
  ): Promise<A> => deploymentTarget.workerBackend.run(program, request, operation),
);

export function mapAuthenticationFailure(error: unknown): never {
  if (
    Schema.is(AuthenticationUnavailable)(error) ||
    Schema.is(AuthenticationInvalidResponse)(error)
  ) {
    throw new Response("Authentication unavailable", { status: 503 });
  }

  throw error;
}

export const authenticatedUseCase: {
  <A, E, R, Code extends string>(
    mapExpectedError: (error: E) => ExpectedFailure<Code>,
  ): (
    useCase: (userId: UserId, sessionId: SignInSessionId) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<
    | import("#contracts/auth/authContract.ts").AuthenticationFailureResult
    | {
        type: "error";
        error: {
          type: Code;
        };
      }
    | {
        type: "success";
        data: A;
      },
    AuthenticationInvalidResponse | AuthenticationUnavailable,
    R | import("@lineupgrade/backend/auth/Auth").AuthService | RequestContext
  >;
  <A, E, R, Code extends string>(
    useCase: (userId: UserId, sessionId: SignInSessionId) => Effect.Effect<A, E, R>,
    mapExpectedError: (error: E) => ExpectedFailure<Code>,
  ): Effect.Effect<
    | import("#contracts/auth/authContract.ts").AuthenticationFailureResult
    | {
        type: "error";
        error: {
          type: Code;
        };
      }
    | {
        type: "success";
        data: A;
      },
    AuthenticationInvalidResponse | AuthenticationUnavailable,
    R | import("@lineupgrade/backend/auth/Auth").AuthService | RequestContext
  >;
} = dual(
  2,
  <A, E, R, Code extends string>(
    useCase: (userId: UserId, sessionId: SignInSessionId) => Effect.Effect<A, E, R>,
    mapExpectedError: (error: E) => ExpectedFailure<Code>,
  ): Effect.Effect<
    | import("#contracts/auth/authContract.ts").AuthenticationFailureResult
    | {
        type: "error";
        error: {
          type: Code;
        };
      }
    | {
        type: "success";
        data: A;
      },
    AuthenticationInvalidResponse | AuthenticationUnavailable,
    R | import("@lineupgrade/backend/auth/Auth").AuthService | RequestContext
  > =>
    withAuthenticatedUser((userId, sessionId) =>
      Effect.matchEffect(useCase(userId, sessionId), {
        onFailure: (error) => {
          const failure = mapExpectedError(error);
          return Effect.annotateCurrentSpan({
            "app.outcome": failure.outcome,
            "error.type": failure.type,
            "http.response.status_code": 200,
          }).pipe(Effect.as({ type: "error" as const, error: { type: failure.type } }));
        },
        onSuccess: (data) =>
          Effect.annotateCurrentSpan({
            "app.outcome": "success",
            "http.response.status_code": 200,
          }).pipe(Effect.as({ type: "success" as const, data })),
      }),
    ),
);

export const correlateResponse: {
  (requestId: string): (response: Response) => Response;
  (response: Response, requestId: string): Response;
} = dual(2, (response: Response, requestId: string): Response => {
  const headers = new Headers(response.headers);
  headers.set("x-request-id", requestId);
  if ((headers.get("content-type") ?? "").includes("text/html")) {
    headers.set("cache-control", "no-store");
  }

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
});

export type ExpectedFailure<Code extends string> = {
  readonly type: Code;
  readonly outcome: "rejected" | "conflict" | "failure";
};
