import { Effect, Layer } from "effect";

import type { UseCaseResult } from "#contracts/useCaseContract.ts";
import {
  cancelHostedLinking,
  confirmTransactionMoves,
  controlTeam,
  decideConsent,
  discardTransactionGroup,
  discardTransactionMove,
  disconnectConnection,
  verifyConnection,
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
  warmHostedBrowser,
} from "#server/appUseCases.ts";
import {
  AppApi,
  type AppApiError,
  type AppApiShape,
  AuthenticationRequired,
  TransportFailed,
} from "#ui/api/AppApi.ts";

function isNotAuthRequiredError<A, Code extends string>(
  result:
    | UseCaseResult<A, Code>
    | { readonly type: "error"; readonly error: { readonly type: "auth.required" } },
): result is UseCaseResult<A, Code> {
  return !(result.type === "error" && result.error.type === "auth.required");
}

function callUseCase<A, Code extends string>(
  run: () => Promise<
    | UseCaseResult<A, Code>
    | { readonly type: "error"; readonly error: { readonly type: "auth.required" } }
  >,
): Effect.Effect<UseCaseResult<A, Code>, AppApiError> {
  return Effect.tryPromise({
    try: run,
    catch: () => TransportFailed.make({}),
  }).pipe(Effect.filterOrFail(isNotAuthRequiredError, () => AuthenticationRequired.make({})));
}

function callPlain<A>(run: () => Promise<A>): Effect.Effect<A, AppApiError> {
  return Effect.tryPromise({
    try: run,
    catch: () => TransportFailed.make({}),
  });
}

export function makeSsrAppApiLayer(request: Request): Layer.Layer<AppApi> {
  const shape: AppApiShape = {
    readSession: () => callPlain(() => readAuthSession(request)),
    readSignInMethods: () => callPlain(() => readSignInMethods(request)),
    readConsentRequest: (data) => callPlain(() => readConsentRequest({ request, data })),
    decideConsent: (data) => callPlain(() => decideConsent({ request, data })),
    listSignInSessions: () => callUseCase(() => listSignInSessions(request)),
    endSignInSession: (data) => callUseCase(() => endSignInSession({ request, data })),
    endOtherSignInSessions: () => callUseCase(() => endOtherSignInSessions(request)),
    getAccountExportStatus: () => callUseCase(() => getAccountExportStatus(request)),
    eraseAccount: (data) => callUseCase(() => eraseAccount({ request, data })),
    listConnections: () => callUseCase(() => listConnections(request)),
    verifyConnection: (data) => callUseCase(() => verifyConnection({ request, data })),
    disconnectConnection: (data) => callUseCase(() => disconnectConnection({ request, data })),
    startHostedLinking: (data) =>
      callUseCase(() => startHostedLinking({ request, data }).then((res) => res.result)),
    cancelHostedLinking: (data) =>
      callUseCase(() => cancelHostedLinking({ request, data }).then((res) => res.result)),
    warmHostedBrowser: () => callUseCase(() => warmHostedBrowser(request)).pipe(Effect.asVoid),
    listTeams: () => callUseCase(() => listTeams(request)),
    listTeamCards: () => callUseCase(() => listTeamCards(request)),
    readTeamOverview: (data) => callUseCase(() => readTeamOverview({ request, data })),
    refreshTeams: () => callUseCase(() => refreshTeams(request)),
    controlTeam: (data) => callUseCase(() => controlTeam({ request, data })),
    saveTeamNote: (data) => callUseCase(() => saveTeamNote({ request, data })),
    readLineupRun: (data) => callUseCase(() => readLineupRun({ request, data })),
    readTransactionCounts: () => callUseCase(() => readTransactionCounts(request)),
    readTransactionTimingPreference: () =>
      callUseCase(() => readTransactionTimingPreference(request)),
    saveTransactionTimingPreference: (data) =>
      callUseCase(() => saveTransactionTimingPreference({ request, data })),
    listTransactionMoves: (data) => callUseCase(() => listTransactionMoves({ request, data })),
    readTransactionTimeline: (data) =>
      callUseCase(() => readTransactionTimeline({ request, data })),
    readTransactionPlan: (data) => callUseCase(() => readTransactionPlan({ request, data })),
    saveTransactionMove: (data) => callUseCase(() => saveTransactionMove({ request, data })),
    discardTransactionMove: (data) => callUseCase(() => discardTransactionMove({ request, data })),
    discardTransactionGroup: (data) =>
      callUseCase(() => discardTransactionGroup({ request, data })),
    fixTransactionMove: (data) => callUseCase(() => fixTransactionMove({ request, data })),
    retryTransactionMove: (data) => callUseCase(() => retryTransactionMove({ request, data })),
    confirmTransactionMoves: (data) =>
      callUseCase(() => confirmTransactionMoves({ request, data })),
    listFeedback: () => callUseCase(() => listFeedback(request)),
    submitFeedback: (data) => callUseCase(() => submitFeedback({ request, data })),
    reportTelemetry: () => Effect.void,
  };
  return Layer.succeed(AppApi, shape);
}
