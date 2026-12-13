import type { ConsentRequest } from "@lineupgrade/backend/auth/Auth";
import type { HostedLinkingSessionInput } from "@lineupgrade/backend/connections/HostedLinking";
import { Context, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import type {
  AccountErasureErrorType,
  AccountErasureSummaryView,
  AccountExportStatusErrorType,
  AccountExportStatusView,
} from "#contracts/account/accountContract.ts";
import type {
  SessionView,
  SignInMethodsView,
  SignInSessionErrorType,
  SignInSessionListData,
} from "#contracts/auth/authContract.ts";
import type {
  CancelHostedLinkingView,
  ConnectionChangeView,
  ConnectionIdData,
  ConnectionMutationError,
  ConnectionView,
  HostedLinkingMutationError,
  StartHostedLinkingData,
  StartHostedLinkingView,
} from "#contracts/connections/connectionContract.ts";
import type {
  LineupRunData,
  LineupRunError,
  TeamCardView,
  TeamChangeView,
  TeamControlData,
  TeamMutationError,
  TeamNoteData,
  TeamNoteError,
  TeamNoteSaveResult,
  TeamOverviewView,
  TeamRefreshView,
  TeamSummaryView,
} from "#contracts/connections/teamContract.ts";
import type {
  TransactionConfirmRequest,
  TransactionDiscardGroupRequest,
  TransactionDiscardMoveRequest,
  TransactionError,
  TransactionFixMoveRequest,
  TransactionListRequest,
  TransactionMoveActionData,
  TransactionMoveConfirmationData,
  TransactionMoveCountsData,
  TransactionMoveListData,
  TransactionMoveRetryData,
  TransactionPlanData,
  TransactionPlanRequest,
  TransactionRetryMoveRequest,
  TransactionSaveMoveRequest,
  TransactionTimelineRequest,
  TransactionTimingPreferenceData,
} from "#contracts/connections/transactionContract.ts";
import type {
  FeedbackDraftData,
  FeedbackErrorType,
  FeedbackListData,
  FeedbackSubmissionData,
} from "#contracts/feedback/feedbackContract.ts";
import type { TelemetryReportData } from "#contracts/telemetry/telemetryContract.ts";
import type { UseCaseResult } from "#contracts/useCaseContract.ts";

export class AuthenticationRequired extends Schema.TaggedError<
  AuthenticationRequired,
  { readonly brand: unique symbol }
>()("AuthenticationRequired", {}) {}

export class ServiceUnavailable extends Schema.TaggedError<
  ServiceUnavailable,
  { readonly brand: unique symbol }
>()("ServiceUnavailable", {}) {}

export class TransportFailed extends Schema.TaggedError<
  TransportFailed,
  { readonly brand: unique symbol }
>()("TransportFailed", {
  status: Schema.optional(Schema.Number),
}) {}

export const AppApiError = Schema.Union([
  AuthenticationRequired,
  ServiceUnavailable,
  TransportFailed,
]);
export type AppApiError = typeof AppApiError.Type;

export type ConsentRequestOutcome =
  | { readonly _tag: "Ok"; readonly data: ConsentRequest }
  | { readonly _tag: "Invalid" };

export type ConsentDecisionOutcome =
  | { readonly _tag: "Ok"; readonly data: string }
  | { readonly _tag: "Invalid" };

export interface AppApiShape {
  readonly readSession: () => Effect.Effect<SessionView, AppApiError>;
  readonly readSignInMethods: () => Effect.Effect<SignInMethodsView, AppApiError>;
  readonly readConsentRequest: (query: string) => Effect.Effect<ConsentRequestOutcome, AppApiError>;
  readonly decideConsent: (input: {
    readonly query: string;
    readonly accept: boolean;
  }) => Effect.Effect<ConsentDecisionOutcome, AppApiError>;
  readonly listSignInSessions: () => Effect.Effect<
    UseCaseResult<SignInSessionListData, SignInSessionErrorType>,
    AppApiError
  >;
  readonly endSignInSession: (
    session: string,
  ) => Effect.Effect<UseCaseResult<SignInSessionListData, SignInSessionErrorType>, AppApiError>;
  readonly endOtherSignInSessions: () => Effect.Effect<
    UseCaseResult<SignInSessionListData, SignInSessionErrorType>,
    AppApiError
  >;
  readonly getAccountExportStatus: () => Effect.Effect<
    UseCaseResult<AccountExportStatusView, AccountExportStatusErrorType>,
    AppApiError
  >;
  readonly eraseAccount: (
    confirmation: string,
  ) => Effect.Effect<
    UseCaseResult<AccountErasureSummaryView, AccountErasureErrorType>,
    AppApiError
  >;
  readonly listConnections: () => Effect.Effect<
    UseCaseResult<ReadonlyArray<ConnectionView>, ConnectionMutationError["type"]>,
    AppApiError
  >;
  readonly verifyConnection: (
    input: ConnectionIdData,
  ) => Effect.Effect<
    UseCaseResult<ConnectionChangeView, ConnectionMutationError["type"]>,
    AppApiError
  >;
  readonly disconnectConnection: (
    input: ConnectionIdData,
  ) => Effect.Effect<
    UseCaseResult<ConnectionChangeView, ConnectionMutationError["type"]>,
    AppApiError
  >;
  readonly startHostedLinking: (
    input: StartHostedLinkingData,
  ) => Effect.Effect<
    UseCaseResult<StartHostedLinkingView, HostedLinkingMutationError["type"]>,
    AppApiError
  >;
  readonly cancelHostedLinking: (
    input: typeof HostedLinkingSessionInput.Encoded,
  ) => Effect.Effect<
    UseCaseResult<CancelHostedLinkingView, HostedLinkingMutationError["type"]>,
    AppApiError
  >;
  readonly warmHostedBrowser: () => Effect.Effect<void, AppApiError>;
  readonly listTeams: () => Effect.Effect<
    UseCaseResult<ReadonlyArray<TeamSummaryView>, TeamMutationError["type"]>,
    AppApiError
  >;
  readonly listTeamCards: () => Effect.Effect<
    UseCaseResult<ReadonlyArray<TeamCardView>, TeamMutationError["type"]>,
    AppApiError
  >;
  readonly readTeamOverview: (
    team: string,
  ) => Effect.Effect<UseCaseResult<TeamOverviewView, TeamMutationError["type"]>, AppApiError>;
  readonly refreshTeams: () => Effect.Effect<
    UseCaseResult<TeamRefreshView, TeamMutationError["type"]>,
    AppApiError
  >;
  readonly controlTeam: (
    input: TeamControlData,
  ) => Effect.Effect<UseCaseResult<TeamChangeView, TeamMutationError["type"]>, AppApiError>;
  readonly saveTeamNote: (
    input: TeamNoteData,
  ) => Effect.Effect<UseCaseResult<TeamNoteSaveResult, TeamNoteError["type"]>, AppApiError>;
  readonly readLineupRun: (input: {
    readonly run: string;
  }) => Effect.Effect<UseCaseResult<LineupRunData, LineupRunError["type"]>, AppApiError>;
  readonly readTransactionCounts: () => Effect.Effect<
    UseCaseResult<TransactionMoveCountsData, TransactionError["type"]>,
    AppApiError
  >;
  readonly readTransactionTimingPreference: () => Effect.Effect<
    UseCaseResult<TransactionTimingPreferenceData, TransactionError["type"]>,
    AppApiError
  >;
  readonly saveTransactionTimingPreference: (
    input: TransactionTimingPreferenceData,
  ) => Effect.Effect<
    UseCaseResult<TransactionTimingPreferenceData, TransactionError["type"]>,
    AppApiError
  >;
  readonly listTransactionMoves: (
    input: TransactionListRequest,
  ) => Effect.Effect<UseCaseResult<TransactionMoveListData, TransactionError["type"]>, AppApiError>;
  readonly readTransactionTimeline: (
    input: TransactionTimelineRequest,
  ) => Effect.Effect<UseCaseResult<TransactionMoveListData, TransactionError["type"]>, AppApiError>;
  readonly readTransactionPlan: (
    input: TransactionPlanRequest,
  ) => Effect.Effect<UseCaseResult<TransactionPlanData, TransactionError["type"]>, AppApiError>;
  readonly saveTransactionMove: (
    input: TransactionSaveMoveRequest,
  ) => Effect.Effect<
    UseCaseResult<TransactionMoveActionData, TransactionError["type"]>,
    AppApiError
  >;
  readonly discardTransactionMove: (
    input: TransactionDiscardMoveRequest,
  ) => Effect.Effect<
    UseCaseResult<TransactionMoveActionData, TransactionError["type"]>,
    AppApiError
  >;
  readonly discardTransactionGroup: (
    input: TransactionDiscardGroupRequest,
  ) => Effect.Effect<
    UseCaseResult<TransactionMoveActionData, TransactionError["type"]>,
    AppApiError
  >;
  readonly fixTransactionMove: (
    input: TransactionFixMoveRequest,
  ) => Effect.Effect<
    UseCaseResult<TransactionMoveActionData, TransactionError["type"]>,
    AppApiError
  >;
  readonly retryTransactionMove: (
    input: TransactionRetryMoveRequest,
  ) => Effect.Effect<
    UseCaseResult<TransactionMoveRetryData, TransactionError["type"]>,
    AppApiError
  >;
  readonly confirmTransactionMoves: (
    input: TransactionConfirmRequest,
  ) => Effect.Effect<
    UseCaseResult<TransactionMoveConfirmationData, TransactionError["type"]>,
    AppApiError
  >;
  readonly listFeedback: () => Effect.Effect<
    UseCaseResult<FeedbackListData, FeedbackErrorType>,
    AppApiError
  >;
  readonly submitFeedback: (
    input: FeedbackDraftData,
  ) => Effect.Effect<UseCaseResult<FeedbackSubmissionData, FeedbackErrorType>, AppApiError>;
  readonly reportTelemetry: (data: TelemetryReportData) => Effect.Effect<void>;
}

const AuthErrorEnvelope = Schema.Struct({
  type: Schema.Literal("error"),
  error: Schema.Struct({ type: Schema.Literal("auth.required") }),
});

const UseCaseEnvelope = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("success"),
    data: Schema.Unknown,
  }),
  Schema.Struct({
    type: Schema.Literal("error"),
    error: Schema.Struct({
      type: Schema.String,
    }),
  }),
]);

function executeJson(
  client: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<unknown, AppApiError> {
  return Effect.gen(function* () {
    const response = yield* client
      .execute(request)
      .pipe(Effect.mapError(() => new TransportFailed({})));
    if (response.status === 503) {
      return yield* Effect.fail(new ServiceUnavailable({}));
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* Effect.fail(new TransportFailed({ status: response.status }));
    }
    return yield* response.json.pipe(
      Effect.mapError(() => new TransportFailed({ status: response.status })),
    );
  });
}

function executeUseCase<A, Code extends string>(
  client: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<UseCaseResult<A, Code>, AppApiError> {
  return Effect.gen(function* () {
    const body = yield* executeJson(client, request);
    if (Schema.decodeUnknownOption(AuthErrorEnvelope)(body)._tag === "Some") {
      return yield* Effect.fail(new AuthenticationRequired({}));
    }
    const envelope = Schema.decodeUnknownOption(UseCaseEnvelope)(body);
    if (envelope._tag === "None") {
      return yield* Effect.fail(new TransportFailed({}));
    }
    const typedResult: UseCaseResult<A, Code> = Schema.decodeUnknownSync(
      Schema.declare((_value: unknown): _value is UseCaseResult<A, Code> => true),
    )(envelope.value);
    return typedResult;
  });
}

function executeJsonAs<A>(
  client: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<A, AppApiError> {
  return executeJson(client, request).pipe(
    Effect.map((body) =>
      Schema.decodeUnknownSync(Schema.declare((_value: unknown): _value is A => true))(body),
    ),
  );
}

function executeConsent<A>(
  client: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<
  { readonly _tag: "Ok"; readonly data: A } | { readonly _tag: "Invalid" },
  AppApiError
> {
  return Effect.gen(function* () {
    const response = yield* client
      .execute(request)
      .pipe(Effect.mapError(() => new TransportFailed({})));
    if (response.status === 400) {
      return { _tag: "Invalid" as const };
    }
    if (response.status === 503) {
      return yield* Effect.fail(new ServiceUnavailable({}));
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* Effect.fail(new TransportFailed({ status: response.status }));
    }
    const body = yield* response.json.pipe(
      Effect.mapError(() => new TransportFailed({ status: response.status })),
    );
    return {
      _tag: "Ok" as const,
      data: Schema.decodeUnknownSync(Schema.declare((_value: unknown): _value is A => true))(body),
    };
  });
}

const makeHttpAppApi = (client: HttpClient.HttpClient): AppApiShape => ({
  readSession: () => executeJsonAs(client, HttpClientRequest.get("/api/app/session")),
  readSignInMethods: () => executeJsonAs(client, HttpClientRequest.get("/api/app/sign-in-methods")),
  readConsentRequest: (query) =>
    executeConsent(
      client,
      HttpClientRequest.post("/api/app/consent/request").pipe(
        HttpClientRequest.bodyJsonUnsafe({ query }),
      ),
    ),
  decideConsent: (input) =>
    executeConsent(
      client,
      HttpClientRequest.post("/api/app/consent/decide").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  listSignInSessions: () => executeUseCase(client, HttpClientRequest.get("/api/app/sessions")),
  endSignInSession: (session) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/sessions/end").pipe(
        HttpClientRequest.bodyJsonUnsafe({ session }),
      ),
    ),
  endOtherSignInSessions: () =>
    executeUseCase(client, HttpClientRequest.post("/api/app/sessions/end-others")),
  getAccountExportStatus: () =>
    executeUseCase(client, HttpClientRequest.get("/api/app/account/export-status")),
  eraseAccount: (confirmation) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/account/erase").pipe(
        HttpClientRequest.bodyJsonUnsafe({ confirmation }),
      ),
    ),
  listConnections: () => executeUseCase(client, HttpClientRequest.get("/api/app/connections")),
  verifyConnection: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/connections/verify").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  disconnectConnection: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/connections/disconnect").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  startHostedLinking: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/connections/hosted-linking/start").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  cancelHostedLinking: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/connections/hosted-linking/cancel").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  warmHostedBrowser: () =>
    executeUseCase<{ readonly warmed: true }, never>(
      client,
      HttpClientRequest.post("/api/app/connections/hosted-linking/warm"),
    ).pipe(Effect.asVoid),
  listTeams: () => executeUseCase(client, HttpClientRequest.get("/api/app/teams")),
  listTeamCards: () => executeUseCase(client, HttpClientRequest.get("/api/app/teams/cards")),
  readTeamOverview: (team) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/teams/overview").pipe(
        HttpClientRequest.bodyJsonUnsafe({ team }),
      ),
    ),
  refreshTeams: () => executeUseCase(client, HttpClientRequest.post("/api/app/teams/refresh")),
  controlTeam: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/teams/control").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  saveTeamNote: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/teams/note").pipe(HttpClientRequest.bodyJsonUnsafe(input)),
    ),
  readLineupRun: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/runs/read").pipe(HttpClientRequest.bodyJsonUnsafe(input)),
    ),
  readTransactionCounts: () =>
    executeUseCase(client, HttpClientRequest.get("/api/app/transactions/counts")),
  readTransactionTimingPreference: () =>
    executeUseCase(client, HttpClientRequest.get("/api/app/transactions/timing")),
  saveTransactionTimingPreference: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/timing").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  listTransactionMoves: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/moves").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  readTransactionTimeline: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/timeline").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  readTransactionPlan: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/plan").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  saveTransactionMove: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/save").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  discardTransactionMove: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/discard").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  discardTransactionGroup: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/discard-group").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  fixTransactionMove: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/fix").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  retryTransactionMove: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/retry").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  confirmTransactionMoves: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/transactions/confirm").pipe(
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    ),
  listFeedback: () => executeUseCase(client, HttpClientRequest.get("/api/app/feedback")),
  submitFeedback: (input) =>
    executeUseCase(
      client,
      HttpClientRequest.post("/api/app/feedback").pipe(HttpClientRequest.bodyJsonUnsafe(input)),
    ),
  reportTelemetry: (data) =>
    client
      .execute(
        HttpClientRequest.post("/api/telemetry").pipe(HttpClientRequest.bodyJsonUnsafe(data)),
      )
      .pipe(Effect.ignore),
});

const makeDefaultTestAppApi = (): AppApiShape => ({
  readSession: () => Effect.succeed({ status: "anonymous" }),
  readSignInMethods: () => Effect.succeed({ google: false }),
  readConsentRequest: () => Effect.succeed({ _tag: "Invalid" }),
  decideConsent: () => Effect.succeed({ _tag: "Invalid" }),
  listSignInSessions: () => Effect.succeed({ type: "success", data: { sessions: [] } }),
  endSignInSession: () => Effect.succeed({ type: "success", data: { sessions: [] } }),
  endOtherSignInSessions: () => Effect.succeed({ type: "success", data: { sessions: [] } }),
  getAccountExportStatus: () =>
    Effect.succeed({
      type: "success",
      data: { latest: undefined, usable: false, freshForMinutes: 30 },
    }),
  eraseAccount: () => Effect.succeed({ type: "success", data: { removed: [] } }),
  listConnections: () => Effect.succeed({ type: "success", data: [] }),
  verifyConnection: () =>
    Effect.succeed({ type: "error", error: { type: "connection.not_found" } }),
  disconnectConnection: () =>
    Effect.succeed({ type: "error", error: { type: "connection.not_found" } }),
  startHostedLinking: () =>
    Effect.succeed({ type: "error", error: { type: "hosted_linking.not_found" } }),
  cancelHostedLinking: () =>
    Effect.succeed({ type: "error", error: { type: "hosted_linking.not_found" } }),
  warmHostedBrowser: () => Effect.void,
  listTeams: () => Effect.succeed({ type: "success", data: [] }),
  listTeamCards: () => Effect.succeed({ type: "success", data: [] }),
  readTeamOverview: () => Effect.succeed({ type: "success", data: { reason: "none" } }),
  refreshTeams: () => Effect.succeed({ type: "success", data: { teams: [] } }),
  controlTeam: () => Effect.succeed({ type: "error", error: { type: "team.not_found" } }),
  saveTeamNote: () => Effect.succeed({ type: "error", error: { type: "team.not_found" } }),
  readLineupRun: () => Effect.succeed({ type: "error", error: { type: "lineup.run_not_found" } }),
  readTransactionCounts: () =>
    Effect.succeed({ type: "success", data: { open: 0, today: 0, saved: 0, ended: 0 } }),
  readTransactionTimingPreference: () =>
    Effect.succeed({
      type: "success",
      data: { enabled: false, windowStartHour: 5, timeZone: "America/New_York" },
    }),
  saveTransactionTimingPreference: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  listTransactionMoves: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  readTransactionTimeline: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  readTransactionPlan: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  saveTransactionMove: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  discardTransactionMove: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  discardTransactionGroup: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  fixTransactionMove: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  retryTransactionMove: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  confirmTransactionMoves: () =>
    Effect.succeed({ type: "error", error: { type: "transactions.unavailable" } }),
  listFeedback: () => Effect.succeed({ type: "success", data: { reports: [] } }),
  submitFeedback: () =>
    Effect.succeed({ type: "error", error: { type: "feedback.input_invalid" } }),
  reportTelemetry: () => Effect.void,
});

export class AppApi extends Context.Service<AppApi, AppApiShape>()(
  "@lineupgrade/web/ui/api/AppApi",
) {
  static readonly layerHttp: Layer.Layer<AppApi, never, HttpClient.HttpClient> = Layer.effect(
    AppApi,
    Effect.map(HttpClient.HttpClient, makeHttpAppApi),
  );

  static readonly layerTest = (overrides: Partial<AppApiShape> = {}): Layer.Layer<AppApi> =>
    Layer.succeed(AppApi, {
      ...makeDefaultTestAppApi(),
      ...overrides,
    });
}
