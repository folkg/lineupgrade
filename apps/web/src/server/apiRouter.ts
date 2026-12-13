import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { handleAccountExportRequest } from "#server/account/accountExport.ts";
import {
  cancelHostedLinking,
  confirmTransactionMoves,
  controlTeam,
  decideConsent,
  discardTransactionGroup,
  discardTransactionMove,
  disconnectConnection,
  endOtherSignInSessions,
  endSignInSession,
  eraseAccount,
  fixTransactionMove,
  getAccountExportStatus,
  listConnections,
  listFeedback,
  listSignInSessions,
  listTeamCards,
  listTeams,
  listTransactionMoves,
  readAuthSession,
  readConsentRequest,
  readLineupRun,
  readSignInMethods,
  readTeamOverview,
  readTransactionCounts,
  readTransactionPlan,
  readTransactionTimeline,
  readTransactionTimingPreference,
  refreshTeams,
  retryTransactionMove,
  saveTeamNote,
  saveTransactionMove,
  saveTransactionTimingPreference,
  startHostedLinking,
  submitFeedback,
  verifyConnection,
  warmHostedBrowser,
  type HostedLinkingCookieInstruction,
  type UseCaseCallInput,
} from "#server/appUseCases.ts";
import { handleAuthRequest } from "#server/auth/authServer.ts";
import { handleFakeProvider } from "#server/hostedLinking/fakeProvider.ts";
import { handleLineupWorkerRequest } from "#server/lineupWorker.ts";
import { handleMcpRequest } from "#server/mcp/mcpServer.ts";
import { handleTelemetryRequest } from "#server/telemetry/telemetryServer.ts";
import { verificationRoute } from "#verification-route";

export type ApiRouterHandlers = {
  readonly handleAuthRequest: (request: Request) => Promise<Response>;
  readonly handleMcpRequest: (request: Request) => Promise<Response>;
  readonly handleAccountExportRequest: (request: Request) => Promise<Response>;
  readonly handleTelemetryRequest: (request: Request) => Promise<Response>;
  readonly handleLineupWorkerRequest: (request: Request) => Promise<Response>;
  readonly handleFakeProvider: (request: Request) => Promise<Response>;
  readonly readAuthSession: typeof readAuthSession;
  readonly readSignInMethods: typeof readSignInMethods;
  readonly readConsentRequest: typeof readConsentRequest;
  readonly decideConsent: typeof decideConsent;
  readonly listSignInSessions: typeof listSignInSessions;
  readonly endSignInSession: typeof endSignInSession;
  readonly endOtherSignInSessions: typeof endOtherSignInSessions;
  readonly getAccountExportStatus: typeof getAccountExportStatus;
  readonly eraseAccount: typeof eraseAccount;
  readonly listConnections: typeof listConnections;
  readonly verifyConnection: typeof verifyConnection;
  readonly disconnectConnection: typeof disconnectConnection;
  readonly startHostedLinking: typeof startHostedLinking;
  readonly cancelHostedLinking: typeof cancelHostedLinking;
  readonly warmHostedBrowser: typeof warmHostedBrowser;
  readonly listTeams: typeof listTeams;
  readonly listTeamCards: typeof listTeamCards;
  readonly readTeamOverview: typeof readTeamOverview;
  readonly refreshTeams: typeof refreshTeams;
  readonly controlTeam: typeof controlTeam;
  readonly readLineupRun: typeof readLineupRun;
  readonly saveTeamNote: typeof saveTeamNote;
  readonly readTransactionCounts: typeof readTransactionCounts;
  readonly readTransactionTimingPreference: typeof readTransactionTimingPreference;
  readonly saveTransactionTimingPreference: typeof saveTransactionTimingPreference;
  readonly listTransactionMoves: typeof listTransactionMoves;
  readonly readTransactionTimeline: typeof readTransactionTimeline;
  readonly readTransactionPlan: typeof readTransactionPlan;
  readonly saveTransactionMove: typeof saveTransactionMove;
  readonly discardTransactionMove: typeof discardTransactionMove;
  readonly discardTransactionGroup: typeof discardTransactionGroup;
  readonly fixTransactionMove: typeof fixTransactionMove;
  readonly retryTransactionMove: typeof retryTransactionMove;
  readonly confirmTransactionMoves: typeof confirmTransactionMoves;
  readonly listFeedback: typeof listFeedback;
  readonly submitFeedback: typeof submitFeedback;
};

export type ApiRouterOverrides = {
  readonly [K in keyof ApiRouterHandlers]?: ApiRouterHandlers[K] | undefined;
};

const defaultHandlers: ApiRouterHandlers = {
  handleAuthRequest,
  handleMcpRequest: (request) => handleMcpRequest(request),
  handleAccountExportRequest,
  handleTelemetryRequest,
  handleLineupWorkerRequest,
  handleFakeProvider,
  readAuthSession,
  readSignInMethods,
  readConsentRequest,
  decideConsent,
  listSignInSessions,
  endSignInSession,
  endOtherSignInSessions,
  getAccountExportStatus,
  eraseAccount,
  listConnections,
  verifyConnection,
  disconnectConnection,
  startHostedLinking,
  cancelHostedLinking,
  warmHostedBrowser,
  listTeams,
  listTeamCards,
  readTeamOverview,
  refreshTeams,
  controlTeam,
  readLineupRun,
  saveTeamNote,
  readTransactionCounts,
  readTransactionTimingPreference,
  saveTransactionTimingPreference,
  listTransactionMoves,
  readTransactionTimeline,
  readTransactionPlan,
  saveTransactionMove,
  discardTransactionMove,
  discardTransactionGroup,
  fixTransactionMove,
  retryTransactionMove,
  confirmTransactionMoves,
  listFeedback,
  submitFeedback,
};

export function isApiRouterPath(pathname: string): boolean {
  return (
    pathname === "/healthz" ||
    pathname === "/mcp" ||
    pathname === "/.well-known" ||
    pathname.startsWith("/.well-known/") ||
    pathname === "/api/auth" ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/api/app/") ||
    pathname === "/api/account/export" ||
    pathname === "/api/telemetry" ||
    pathname === "/api/internal/lineup-worker" ||
    pathname === "/api/dev/provider-login"
  );
}

export function makeApiRouterLayer(
  overrides?: ApiRouterOverrides,
): Layer.Layer<never, never, HttpRouter.HttpRouter> {
  const handlers: ApiRouterHandlers = {
    handleAuthRequest: overrides?.handleAuthRequest ?? defaultHandlers.handleAuthRequest,
    handleMcpRequest: overrides?.handleMcpRequest ?? defaultHandlers.handleMcpRequest,
    handleAccountExportRequest:
      overrides?.handleAccountExportRequest ?? defaultHandlers.handleAccountExportRequest,
    handleTelemetryRequest:
      overrides?.handleTelemetryRequest ?? defaultHandlers.handleTelemetryRequest,
    handleLineupWorkerRequest:
      overrides?.handleLineupWorkerRequest ?? defaultHandlers.handleLineupWorkerRequest,
    handleFakeProvider: overrides?.handleFakeProvider ?? defaultHandlers.handleFakeProvider,
    readAuthSession: overrides?.readAuthSession ?? defaultHandlers.readAuthSession,
    readSignInMethods: overrides?.readSignInMethods ?? defaultHandlers.readSignInMethods,
    readConsentRequest: overrides?.readConsentRequest ?? defaultHandlers.readConsentRequest,
    decideConsent: overrides?.decideConsent ?? defaultHandlers.decideConsent,
    listSignInSessions: overrides?.listSignInSessions ?? defaultHandlers.listSignInSessions,
    endSignInSession: overrides?.endSignInSession ?? defaultHandlers.endSignInSession,
    endOtherSignInSessions:
      overrides?.endOtherSignInSessions ?? defaultHandlers.endOtherSignInSessions,
    getAccountExportStatus:
      overrides?.getAccountExportStatus ?? defaultHandlers.getAccountExportStatus,
    eraseAccount: overrides?.eraseAccount ?? defaultHandlers.eraseAccount,
    listConnections: overrides?.listConnections ?? defaultHandlers.listConnections,
    verifyConnection: overrides?.verifyConnection ?? defaultHandlers.verifyConnection,
    disconnectConnection: overrides?.disconnectConnection ?? defaultHandlers.disconnectConnection,
    startHostedLinking: overrides?.startHostedLinking ?? defaultHandlers.startHostedLinking,
    cancelHostedLinking: overrides?.cancelHostedLinking ?? defaultHandlers.cancelHostedLinking,
    warmHostedBrowser: overrides?.warmHostedBrowser ?? defaultHandlers.warmHostedBrowser,
    listTeams: overrides?.listTeams ?? defaultHandlers.listTeams,
    listTeamCards: overrides?.listTeamCards ?? defaultHandlers.listTeamCards,
    readTeamOverview: overrides?.readTeamOverview ?? defaultHandlers.readTeamOverview,
    refreshTeams: overrides?.refreshTeams ?? defaultHandlers.refreshTeams,
    controlTeam: overrides?.controlTeam ?? defaultHandlers.controlTeam,
    readLineupRun: overrides?.readLineupRun ?? defaultHandlers.readLineupRun,
    saveTeamNote: overrides?.saveTeamNote ?? defaultHandlers.saveTeamNote,
    readTransactionCounts:
      overrides?.readTransactionCounts ?? defaultHandlers.readTransactionCounts,
    readTransactionTimingPreference:
      overrides?.readTransactionTimingPreference ?? defaultHandlers.readTransactionTimingPreference,
    saveTransactionTimingPreference:
      overrides?.saveTransactionTimingPreference ?? defaultHandlers.saveTransactionTimingPreference,
    listTransactionMoves: overrides?.listTransactionMoves ?? defaultHandlers.listTransactionMoves,
    readTransactionTimeline:
      overrides?.readTransactionTimeline ?? defaultHandlers.readTransactionTimeline,
    readTransactionPlan: overrides?.readTransactionPlan ?? defaultHandlers.readTransactionPlan,
    saveTransactionMove: overrides?.saveTransactionMove ?? defaultHandlers.saveTransactionMove,
    discardTransactionMove:
      overrides?.discardTransactionMove ?? defaultHandlers.discardTransactionMove,
    discardTransactionGroup:
      overrides?.discardTransactionGroup ?? defaultHandlers.discardTransactionGroup,
    fixTransactionMove: overrides?.fixTransactionMove ?? defaultHandlers.fixTransactionMove,
    retryTransactionMove: overrides?.retryTransactionMove ?? defaultHandlers.retryTransactionMove,
    confirmTransactionMoves:
      overrides?.confirmTransactionMoves ?? defaultHandlers.confirmTransactionMoves,
    listFeedback: overrides?.listFeedback ?? defaultHandlers.listFeedback,
    submitFeedback: overrides?.submitFeedback ?? defaultHandlers.submitFeedback,
  };

  return HttpRouter.use((router) =>
    Effect.gen(function* () {
      yield* router.add("GET", "/api/auth/*", fromWebHandler(handlers.handleAuthRequest));
      yield* router.add("POST", "/api/auth/*", fromWebHandler(handlers.handleAuthRequest));
      yield* router.add("GET", "/.well-known/*", fromWebHandler(handlers.handleAuthRequest));
      yield* router.add("GET", "/mcp", fromWebHandler(handlers.handleMcpRequest));
      yield* router.add("POST", "/mcp", fromWebHandler(handlers.handleMcpRequest));
      yield* router.add("PUT", "/mcp", fromWebHandler(handlers.handleMcpRequest));
      yield* router.add("PATCH", "/mcp", fromWebHandler(handlers.handleMcpRequest));
      yield* router.add("DELETE", "/mcp", fromWebHandler(handlers.handleMcpRequest));
      yield* router.add("OPTIONS", "/mcp", fromWebHandler(handlers.handleMcpRequest));
      yield* router.add(
        "GET",
        "/api/account/export",
        fromWebHandler(handlers.handleAccountExportRequest),
      );
      yield* router.add("POST", "/api/telemetry", fromWebHandler(handlers.handleTelemetryRequest));
      yield* router.add(
        "POST",
        "/api/internal/lineup-worker",
        fromWebHandler(handlers.handleLineupWorkerRequest),
      );
      yield* router.add(
        "GET",
        "/api/dev/provider-login",
        fromWebHandler(handlers.handleFakeProvider),
      );
      yield* router.add(
        "POST",
        "/api/dev/provider-login",
        fromWebHandler(handlers.handleFakeProvider),
      );

      yield* router.add("GET", "/api/app/session", fromGetUseCase(handlers.readAuthSession));
      yield* router.add(
        "GET",
        "/api/app/sign-in-methods",
        fromGetUseCase(handlers.readSignInMethods),
      );
      yield* router.add(
        "POST",
        "/api/app/consent/request",
        fromPostConsentRoute(handlers.readConsentRequest),
      );
      yield* router.add(
        "POST",
        "/api/app/consent/decide",
        fromPostConsentRoute(handlers.decideConsent),
      );
      yield* router.add("GET", "/api/app/sessions", fromGetUseCase(handlers.listSignInSessions));
      yield* router.add(
        "POST",
        "/api/app/sessions/end",
        fromPostUseCase(handlers.endSignInSession),
      );
      yield* router.add(
        "POST",
        "/api/app/sessions/end-others",
        fromGetUseCase(handlers.endOtherSignInSessions),
      );
      yield* router.add(
        "GET",
        "/api/app/account/export-status",
        fromGetUseCase(handlers.getAccountExportStatus),
      );
      yield* router.add("POST", "/api/app/account/erase", fromPostUseCase(handlers.eraseAccount));
      yield* router.add("GET", "/api/app/connections", fromGetUseCase(handlers.listConnections));
      yield* router.add(
        "POST",
        "/api/app/connections/verify",
        fromPostUseCase(handlers.verifyConnection),
      );
      yield* router.add(
        "POST",
        "/api/app/connections/disconnect",
        fromPostUseCase(handlers.disconnectConnection),
      );
      yield* router.add(
        "POST",
        "/api/app/connections/hosted-linking/start",
        fromPostCookieUseCase(handlers.startHostedLinking),
      );
      yield* router.add(
        "POST",
        "/api/app/connections/hosted-linking/cancel",
        fromPostCookieUseCase(handlers.cancelHostedLinking),
      );
      yield* router.add(
        "POST",
        "/api/app/connections/hosted-linking/warm",
        fromGetUseCase(handlers.warmHostedBrowser),
      );
      yield* router.add("GET", "/api/app/teams", fromGetUseCase(handlers.listTeams));
      yield* router.add("GET", "/api/app/teams/cards", fromGetUseCase(handlers.listTeamCards));
      yield* router.add(
        "POST",
        "/api/app/teams/overview",
        fromPostUseCase(handlers.readTeamOverview),
      );
      yield* router.add("POST", "/api/app/teams/refresh", fromGetUseCase(handlers.refreshTeams));
      yield* router.add("POST", "/api/app/teams/control", fromPostUseCase(handlers.controlTeam));
      yield* router.add("POST", "/api/app/teams/note", fromPostUseCase(handlers.saveTeamNote));
      yield* router.add("POST", "/api/app/runs/read", fromPostUseCase(handlers.readLineupRun));
      yield* router.add(
        "GET",
        "/api/app/transactions/counts",
        fromGetUseCase(handlers.readTransactionCounts),
      );
      yield* router.add(
        "GET",
        "/api/app/transactions/timing",
        fromGetUseCase(handlers.readTransactionTimingPreference),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/timing",
        fromPostUseCase(handlers.saveTransactionTimingPreference),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/moves",
        fromPostUseCase(handlers.listTransactionMoves),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/timeline",
        fromPostUseCase(handlers.readTransactionTimeline),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/plan",
        fromPostUseCase(handlers.readTransactionPlan),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/save",
        fromPostUseCase(handlers.saveTransactionMove),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/discard",
        fromPostUseCase(handlers.discardTransactionMove),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/discard-group",
        fromPostUseCase(handlers.discardTransactionGroup),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/fix",
        fromPostUseCase(handlers.fixTransactionMove),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/retry",
        fromPostUseCase(handlers.retryTransactionMove),
      );
      yield* router.add(
        "POST",
        "/api/app/transactions/confirm",
        fromPostUseCase(handlers.confirmTransactionMoves),
      );
      yield* router.add("GET", "/healthz", HttpServerResponse.text("ok", { status: 200 }));
      yield* router.add("GET", "/api/health", HttpServerResponse.text("ok", { status: 200 }));
      yield* router.add("GET", "/api/app/feedback", fromGetUseCase(handlers.listFeedback));
      yield* router.add("POST", "/api/app/feedback", fromPostUseCase(handlers.submitFeedback));
      yield* router.add(
        "*",
        "/__verification/services",
        fromWebHandler((request) =>
          verificationRoute(request).then(
            (response) => response ?? new Response("Not Found", { status: 404 }),
          ),
        ),
      );
    }),
  );
}

export const apiRouterLayer: Layer.Layer<never, never, HttpRouter.HttpRouter> =
  makeApiRouterLayer();

let cachedWebHandler:
  | {
      readonly handler: (request: Request) => Promise<Response>;
      readonly dispose: () => Promise<void>;
    }
  | undefined;

export function handleApiRequest(request: Request): Promise<Response> {
  cachedWebHandler ??= HttpRouter.toWebHandler(apiRouterLayer, { disableLogger: true });
  return cachedWebHandler.handler(request);
}

function toRequestHeaders(request: HttpServerRequest.HttpServerRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    headers.set(key, value);
  }
  return headers;
}

function toAbsoluteUrl(request: HttpServerRequest.HttpServerRequest, headers: Headers): string {
  if (request.url.startsWith("http://") || request.url.startsWith("https://")) {
    return request.url;
  }
  const host = headers.get("host") ?? "127.0.0.1";
  const proto = headers.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}${request.url}`;
}

function toMetadataWebRequest(request: HttpServerRequest.HttpServerRequest): Request {
  const headers = toRequestHeaders(request);
  const url = toAbsoluteUrl(request, headers);
  return new Request(url, { method: "GET", headers });
}

function toFullWebRequest(request: HttpServerRequest.HttpServerRequest): Effect.Effect<Request> {
  return Effect.gen(function* () {
    const headers = toRequestHeaders(request);
    const url = toAbsoluteUrl(request, headers);
    const method = request.method;
    if (method === "GET" || method === "HEAD") {
      return new Request(url, { method, headers });
    }
    const bodyResult = yield* Effect.result(request.arrayBuffer);
    const body = bodyResult._tag === "Success" ? bodyResult.success : new ArrayBuffer(0);
    return new Request(url, { method, headers, body });
  });
}

function fromWebHandler(
  handler: (request: Request) => Promise<Response>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> {
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const webRequest = yield* toFullWebRequest(request);
    const response = yield* Effect.promise(() =>
      handler(webRequest).catch((error: unknown) => {
        if (error instanceof Response) {
          return error;
        }
        throw error;
      }),
    );
    return HttpServerResponse.fromWeb(response);
  });
}

function fromGetUseCase<A>(
  handler: (request: Request) => Promise<A>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> {
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const webRequest = toMetadataWebRequest(request);
    const response = yield* Effect.promise(() =>
      handler(webRequest)
        .then((data) => jsonUseCaseResponse(data))
        .catch((error: unknown) => {
          if (error instanceof Response) {
            return error;
          }
          throw error;
        }),
    );
    return HttpServerResponse.fromWeb(response);
  });
}

function fromPostRequest(
  run: (input: UseCaseCallInput) => Promise<Response>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> {
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const jsonResult = yield* Effect.result(request.json);
    const data = jsonResult._tag === "Success" ? jsonResult.success : undefined;
    const webRequest = toMetadataWebRequest(request);
    const response = yield* Effect.promise(() =>
      run({ request: webRequest, data }).catch((error: unknown) => {
        if (error instanceof Response) {
          return error;
        }
        throw error;
      }),
    );
    return HttpServerResponse.fromWeb(response);
  });
}

function fromPostUseCase<A>(
  handler: (input: UseCaseCallInput) => Promise<A>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> {
  return fromPostRequest((input) => handler(input).then((result) => jsonUseCaseResponse(result)));
}

function fromPostCookieUseCase<A>(
  handler: (input: UseCaseCallInput) => Promise<{
    readonly result: A;
    readonly cookie?: HostedLinkingCookieInstruction | undefined;
  }>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> {
  return fromPostRequest((input) =>
    handler(input).then((outcome) => jsonUseCaseResponse(outcome.result, outcome.cookie)),
  );
}

function fromPostConsentRoute<A>(
  handler: (
    input: UseCaseCallInput,
  ) => Promise<{ readonly _tag: "Ok"; readonly data: A } | { readonly _tag: "Invalid" }>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> {
  return fromPostRequest((input) =>
    handler(input).then((outcome) =>
      outcome._tag === "Invalid"
        ? new Response("Invalid consent request", {
            status: 400,
            headers: { "cache-control": "no-store" },
          })
        : jsonUseCaseResponse(outcome.data),
    ),
  );
}

function jsonUseCaseResponse(data: unknown, cookie?: HostedLinkingCookieInstruction): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  if (cookie !== undefined) {
    headers.append("set-cookie", formatHostedLinkingCookie(cookie));
  }
  return Response.json(data, { status: 200, headers });
}

function formatHostedLinkingCookie(cookie: HostedLinkingCookieInstruction): string {
  if (cookie.kind === "delete") {
    return `${cookie.name}=; Path=${cookie.path}; Max-Age=0; HttpOnly; SameSite=Strict`;
  }
  const base = `${cookie.name}=${Redacted.value(cookie.value)}; Path=${cookie.path}; HttpOnly; SameSite=Strict; Max-Age=${cookie.maxAge}`;
  return cookie.secure ? `${base}; Secure` : base;
}
