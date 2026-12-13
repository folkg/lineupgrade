import type { ConsentRequest } from "@lineupgrade/backend/auth/Auth";
import { AuthService } from "@lineupgrade/backend/auth/Auth";
import { SignInSessionId, SignInSessions } from "@lineupgrade/backend/auth/SignInSessions";
import { ConnectionIdInput } from "@lineupgrade/backend/connections/Connection";
import { Connections } from "@lineupgrade/backend/connections/Connections";
import { FantasyQueries } from "@lineupgrade/backend/connections/FantasyQueries";
import { TeamId } from "@lineupgrade/backend/connections/FantasyTeam";
import {
  HostedLinking,
  HostedLinkingSessionInput,
} from "@lineupgrade/backend/connections/HostedLinking";
import { LineupRunId } from "@lineupgrade/backend/connections/LineupRun";
import { LineupRuns } from "@lineupgrade/backend/connections/LineupRuns";
import {
  TeamControlInput,
  TeamControlRejected,
  TeamNotFound,
  TeamNoteInput,
  Teams,
} from "@lineupgrade/backend/connections/Teams";
import {
  ConfirmTransactionMovesInput,
  DiscardTransactionMoveInput,
  ListTransactionMovesInput,
  SaveTransactionMoveInput,
  TransactionMoveCursor,
  TransactionMoveId,
  TransactionMovePageLimit,
  TransactionPlanInput,
  TransactionPlanService,
  TransactionTimingPreference,
} from "@lineupgrade/backend/connections/TransactionPlans";
import { Feedback, FeedbackSubmission } from "@lineupgrade/backend/feedback/Feedback";
import {
  AccountErasure,
  type AccountErasureExportRequired,
  type AccountErasurePersistenceFailed,
} from "@lineupgrade/backend/privacy/AccountErasure";
import { AccountExport } from "@lineupgrade/backend/privacy/AccountExport";
import { Array as EffectArray, DateTime, Effect, Redacted, Schema } from "effect";

import type {
  AccountErasureErrorType,
  AccountErasureRequestResult,
  AccountErasureSummaryView,
  AccountExportStatusErrorType,
  AccountExportStatusRequestResult,
  AccountExportStatusView,
} from "#contracts/account/accountContract.ts";
import { isErasureConfirmation } from "#contracts/account/accountContract.ts";
import type {
  AuthenticationFailureResult,
  SessionView,
  SignInMethodsView,
  SignInSessionListData,
  SignInSessionRequestResult,
} from "#contracts/auth/authContract.ts";
import type {
  CancelHostedLinkingView,
  ConnectionChangeView,
  ConnectionRequestResult,
  ConnectionView,
  HostedLinkingMutationError,
  StartHostedLinkingView,
} from "#contracts/connections/connectionContract.ts";
import { hostedBrowserLoginUrl } from "#contracts/connections/hostedBrowserProtocol.ts";
import type {
  LineupRunData,
  LineupRunRequestResult,
  TeamCardView,
  TeamChangeView,
  TeamNoteRequestResult,
  TeamNoteSaveResult,
  TeamOverviewView,
  TeamRefreshView,
  TeamRequestResult,
  TeamSummaryView,
} from "#contracts/connections/teamContract.ts";
import type {
  TransactionMoveActionData,
  TransactionMoveConfirmationData,
  TransactionMoveCountsData,
  TransactionMoveListData,
  TransactionMoveRetryData,
  TransactionPlanData,
  TransactionRequestResult,
  TransactionTimingPreferenceData,
} from "#contracts/connections/transactionContract.ts";
import type {
  FeedbackListData,
  FeedbackRequestResult,
  FeedbackSubmissionData,
} from "#contracts/feedback/feedbackContract.ts";
import type { UseCaseResult } from "#contracts/useCaseContract.ts";
import { deploymentTarget } from "#deployment-target";
import { accountExportStatusView } from "#server/account/accountStatus.ts";
import {
  ConsentDecisionInput,
  ConsentRequestInput,
  getAuthSession,
  getSignInMethods,
} from "#server/auth/authServer.ts";
import {
  SignInSessionInputInvalid,
  mapSignInSessionError,
  toSignInSessionView,
} from "#server/auth/signInSessionPresentation.ts";
import { runBackend, runUseCase, type ExpectedFailure } from "#server/backendEntry.ts";
import {
  loadConnectionChange,
  loadConnectionViews,
} from "#server/connections/connectionOverview.ts";
import {
  ConnectionInputInvalid,
  mapConnectionError,
} from "#server/connections/connectionPresentation.ts";
import {
  HostedBrowserUnsupported,
  HostedLinkingInputInvalid,
  StartHostedLinkingRequest,
  mapHostedLinkingError,
  toHostedLinkingSessionView,
} from "#server/connections/hostedLinkingPresentation.ts";
import {
  seasonFactsUnavailableReason,
  toTeamOverviewView,
} from "#server/connections/teamOverviewPresentation.ts";
import {
  LineupRunInputInvalid,
  TeamInputInvalid,
  mapLineupError,
  mapTeamError,
  mapTeamNoteError,
  mapTeamRefreshError,
  toLineupRunView,
  toTeamCardViews,
  toTeamNoteSaveResult,
  toTeamSummaryView,
} from "#server/connections/teamPresentation.ts";
import {
  TransactionInputInvalid,
  actionOf,
  confirmationOf,
  mapTransactionError,
  retryOf,
  toTransactionMoveListView,
  toTransactionPlanData,
} from "#server/connections/transactionPresentation.ts";
import {
  FeedbackInputInvalid,
  mapFeedbackError,
  toFeedbackReportView,
} from "#server/feedback/feedbackPresentation.ts";

export type UseCaseCallInput = {
  readonly request: Request;
  readonly data: unknown;
};

export const hostedLinkingCookieName = "lineupkeep_hosted_link";

export type HostedLinkingCookieInstruction =
  | {
      readonly kind: "set";
      readonly name: typeof hostedLinkingCookieName;
      readonly value: Redacted.Redacted<string>;
      readonly maxAge: number;
      readonly path: string;
      readonly secure: boolean;
    }
  | {
      readonly kind: "delete";
      readonly name: typeof hostedLinkingCookieName;
      readonly path: string;
    };

export type ConsentRequestOutcome =
  | {
      readonly _tag: "Ok";
      readonly data: ConsentRequest;
    }
  | { readonly _tag: "Invalid" };

export type ConsentDecisionOutcome =
  | { readonly _tag: "Ok"; readonly data: string }
  | { readonly _tag: "Invalid" };

export function readAuthSession(request: Request): Promise<SessionView> {
  return getAuthSession(request).then((session) =>
    session.status === "authenticated"
      ? { status: session.status, userId: session.user.id }
      : { status: session.status },
  );
}

export function readSignInMethods(request: Request): Promise<SignInMethodsView> {
  return getSignInMethods(request).then((methods) => ({ google: methods.google }));
}

export function readConsentRequest({
  request,
  data,
}: UseCaseCallInput): Promise<ConsentRequestOutcome> {
  const decoded = Schema.decodeUnknownResult(ConsentRequestInput)(data);
  if (decoded._tag === "Failure") {
    return Promise.resolve({ _tag: "Invalid" });
  }
  const program = AuthService.use((auth) =>
    auth.getConsentRequest(request.headers, decoded.success.query),
  ).pipe(
    Effect.tap((result) =>
      result.status === "invalid"
        ? Effect.annotateCurrentSpan("app.outcome", "rejected")
        : Effect.void,
    ),
  );
  return runBackend(request, "auth.consent_request", program).then((result) => ({
    _tag: "Ok",
    data: result,
  }));
}

export function decideConsent({
  request,
  data,
}: UseCaseCallInput): Promise<ConsentDecisionOutcome> {
  const decoded = Schema.decodeUnknownResult(ConsentDecisionInput)(data);
  if (decoded._tag === "Failure") {
    return Promise.resolve({ _tag: "Invalid" });
  }
  return runBackend(
    request,
    "auth.consent",
    AuthService.use((auth) =>
      auth.consent(request.headers, decoded.success.query, decoded.success.accept),
    ),
  ).then((result) => ({ _tag: "Ok", data: result }));
}

export function listSignInSessions(
  request: Request,
): Promise<SignInSessionRequestResult<SignInSessionListData>> {
  return runUseCase(
    request,
    "sessions.list",
    (userId, currentSessionId) =>
      SignInSessions.use((sessions) => sessions.list(userId)).pipe(
        Effect.map((listed): SignInSessionListData => ({
          sessions: EffectArray.map(listed, (session) =>
            toSignInSessionView(session, currentSessionId),
          ),
        })),
      ),
    mapSignInSessionError,
  );
}

export function endSignInSession({
  request,
  data,
}: UseCaseCallInput): Promise<SignInSessionRequestResult<SignInSessionListData>> {
  const decoded = Schema.decodeUnknownResult(Schema.Struct({ session: SignInSessionId }))(data);
  return runUseCase(
    request,
    "sessions.end",
    (userId, currentSessionId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => SignInSessionInputInvalid.make({})),
        );
        yield* SignInSessions.use((sessions) => sessions.end(userId, [input.session]));
        const listed = yield* SignInSessions.use((sessions) => sessions.list(userId));
        return {
          sessions: EffectArray.map(listed, (session) =>
            toSignInSessionView(session, currentSessionId),
          ),
        } satisfies SignInSessionListData;
      }),
    mapSignInSessionError,
  );
}

export function endOtherSignInSessions(
  request: Request,
): Promise<SignInSessionRequestResult<SignInSessionListData>> {
  return runUseCase(
    request,
    "sessions.end_others",
    (userId, currentSessionId) =>
      Effect.gen(function* () {
        yield* SignInSessions.use((sessions) => sessions.endOthers(userId, currentSessionId));
        const listed = yield* SignInSessions.use((sessions) => sessions.list(userId));
        return {
          sessions: EffectArray.map(listed, (session) =>
            toSignInSessionView(session, currentSessionId),
          ),
        } satisfies SignInSessionListData;
      }),
    mapSignInSessionError,
  );
}

export function getAccountExportStatus(
  request: Request,
): Promise<AccountExportStatusRequestResult<AccountExportStatusView>> {
  return runUseCase(
    request,
    "account.export_status",
    (userId) =>
      AccountExport.use((exporter) => exporter.status(userId)).pipe(
        Effect.map(accountExportStatusView),
      ),
    mapAccountExportError,
  );
}

export function eraseAccount({
  request,
  data,
}: UseCaseCallInput): Promise<AccountErasureRequestResult<AccountErasureSummaryView>> {
  const decoded = Schema.decodeUnknownResult(
    Schema.Struct({
      confirmation: Schema.String.pipe(Schema.check(Schema.isMaxLength(200))),
    }),
  )(data);
  return runUseCase(
    request,
    "account.erase",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => confirmationMismatch),
        );
        if (!isErasureConfirmation(input.confirmation)) {
          return yield* Effect.fail(confirmationMismatch);
        }
        const summary = yield* AccountErasure.use((erasure) => erasure.erase(userId));
        yield* Effect.annotateCurrentSpan({
          "account_erasure.classes": summary.removed.length,
          "account_erasure.rows": EffectArray.reduce(
            summary.removed,
            0,
            (total, entry) => total + entry.count,
          ),
        });
        return summary;
      }),
    mapAccountErasureError,
  );
}

export function listConnections(
  request: Request,
): Promise<ConnectionRequestResult<ReadonlyArray<ConnectionView>>> {
  return runUseCase(
    request,
    "connections.list",
    (userId) => loadConnectionViews(userId),
    mapConnectionError,
  );
}

export function verifyConnection({
  request,
  data,
}: UseCaseCallInput): Promise<ConnectionRequestResult<ConnectionChangeView>> {
  const decoded = Schema.decodeUnknownResult(ConnectionIdInput)(data);
  return runUseCase(
    request,
    "connections.verify",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => ConnectionInputInvalid.make({})),
        );
        const verified = yield* Connections.use((service) => service.verify(userId, [input]));
        return yield* loadConnectionChange(userId, EffectArray.getUnsafe(verified, 0));
      }),
    mapConnectionError,
  );
}

export function disconnectConnection({
  request,
  data,
}: UseCaseCallInput): Promise<ConnectionRequestResult<ConnectionChangeView>> {
  const decoded = Schema.decodeUnknownResult(ConnectionIdInput)(data);
  return runUseCase(
    request,
    "connections.disconnect",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => ConnectionInputInvalid.make({})),
        );
        const disconnected = yield* Connections.use((service) =>
          service.disconnect(userId, [input]),
        );
        return yield* loadConnectionChange(userId, EffectArray.getUnsafe(disconnected, 0));
      }),
    mapConnectionError,
  );
}

export function startHostedLinking({ request, data }: UseCaseCallInput): Promise<{
  readonly result:
    | UseCaseResult<StartHostedLinkingView, HostedLinkingMutationError["type"]>
    | AuthenticationFailureResult;
  readonly cookie?: HostedLinkingCookieInstruction | undefined;
}> {
  const decoded = Schema.decodeUnknownResult(StartHostedLinkingRequest)(data);
  let cookie: HostedLinkingCookieInstruction | undefined;
  return runUseCase(
    request,
    "hosted_linking.start",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => HostedLinkingInputInvalid.make({})),
        );
        if (deploymentTarget.hostedBrowser === undefined) {
          return yield* HostedBrowserUnsupported.make({});
        }
        if (
          input.entry !== undefined &&
          hostedBrowserLoginUrl(input.provider, input.entry) === undefined
        ) {
          return yield* HostedLinkingInputInvalid.make({});
        }
        const started = yield* HostedLinking.use((service) =>
          service.start(userId, {
            provider: input.provider,
            ...(input.connectionId === undefined ? {} : { connectionId: input.connectionId }),
          }),
        );
        const session = toHostedLinkingSessionView(started.session);
        const streamPath = `/api/linking/session/${session.id}/stream`;
        const secure =
          request.url.startsWith("https://") ||
          request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https";
        const yielded1 = yield* DateTime.now;
        const now = DateTime.toEpochMillis(yielded1);
        cookie = {
          kind: "set",
          name: hostedLinkingCookieName,
          value: started.ticket,
          maxAge: Math.max(
            1,
            Math.ceil((DateTime.toEpochMillis(started.session.expiresAt) - now) / 1_000),
          ),
          path: streamPath,
          secure,
        };
        const query = new URLSearchParams({ viewport: input.viewport });
        if (input.entry !== undefined) {
          query.set("entry", input.entry);
        }
        return {
          session,
          streamPath: `${streamPath}?${query.toString()}`,
          viewport: input.viewport,
        } satisfies StartHostedLinkingView;
      }),
    mapHostedLinkingError,
  ).then((result) => ({ result, ...(cookie === undefined ? {} : { cookie }) }));
}

export function warmHostedBrowser(
  request: Request,
): Promise<
  | UseCaseResult<{ readonly warmed: true }, HostedLinkingMutationError["type"]>
  | AuthenticationFailureResult
> {
  return runUseCase(
    request,
    "hosted_linking.start",
    () =>
      Effect.sync(() => {
        void deploymentTarget.hostedBrowser?.warm?.().catch(() => undefined);
        return { warmed: true as const };
      }),
    mapHostedLinkingError,
  );
}

export function cancelHostedLinking({ request, data }: UseCaseCallInput): Promise<{
  readonly result:
    | UseCaseResult<CancelHostedLinkingView, HostedLinkingMutationError["type"]>
    | AuthenticationFailureResult;
  readonly cookie?: HostedLinkingCookieInstruction | undefined;
}> {
  const decoded = Schema.decodeUnknownResult(HostedLinkingSessionInput)(data);
  let cookie: HostedLinkingCookieInstruction | undefined;
  return runUseCase(
    request,
    "hosted_linking.cancel",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => HostedLinkingInputInvalid.make({})),
        );
        const sessions = yield* HostedLinking.use((service) =>
          service.cancel(userId, [{ id: input.id }]),
        );
        cookie = {
          kind: "delete",
          name: hostedLinkingCookieName,
          path: `/api/linking/session/${input.id}/stream`,
        };
        return {
          session: toHostedLinkingSessionView(EffectArray.getUnsafe(sessions, 0)),
        } satisfies CancelHostedLinkingView;
      }),
    mapHostedLinkingError,
  ).then((result) => ({ result, ...(cookie === undefined ? {} : { cookie }) }));
}

export function listTeams(
  request: Request,
): Promise<TeamRequestResult<ReadonlyArray<TeamSummaryView>>> {
  return runUseCase(
    request,
    "teams.list",
    (userId) =>
      Teams.use((teams) => teams.list(userId)).pipe(
        Effect.map((rows) => EffectArray.map(rows, toTeamSummaryView)),
      ),
    mapTeamError,
  );
}

export function listTeamCards(
  request: Request,
): Promise<TeamRequestResult<ReadonlyArray<TeamCardView>>> {
  return runUseCase(
    request,
    "teams.card_facts",
    (userId) =>
      Effect.gen(function* () {
        const teams = yield* Teams.use((service) => service.list(userId));
        const read = yield* Connections.use((service) => service.readTeamCards(userId));
        return toTeamCardViews(read)(teams);
      }),
    mapTeamRefreshError,
  );
}

export function readTeamOverview({
  request,
  data,
}: UseCaseCallInput): Promise<TeamRequestResult<TeamOverviewView>> {
  const decoded = Schema.decodeUnknownResult(Schema.Struct({ team: TeamId }))(data);
  return runUseCase(
    request,
    "teams.overview",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TeamInputInvalid.make({})),
        );
        const teams = yield* Teams.use((service) => service.list(userId));
        const matchedTeam = teams.find((entry) => entry.team.id === input.team);
        const scoringFormat = matchedTeam?.team.scoringFormat;
        const needsRoster =
          scoringFormat === undefined ||
          scoringFormat === "unknown" ||
          scoringFormat === "head_to_head_points" ||
          scoringFormat === "points";
        return yield* FantasyQueries.use((queries) =>
          queries.getTeamSummary(userId, {
            team: input.team,
            groups: needsRoster
              ? ["league", "standings", "categories", "matchup", "roster"]
              : ["league", "standings", "categories", "matchup"],
          }),
        ).pipe(
          Effect.map(toTeamOverviewView),
          Effect.catchTag("query.connection_not_ready", (error) =>
            Effect.succeed({
              reason: seasonFactsUnavailableReason(error.status),
            } satisfies TeamOverviewView),
          ),
        );
      }),
    () => ({ type: "team.refresh_failed" as const, outcome: "failure" as const }),
  );
}

export function refreshTeams(request: Request): Promise<TeamRequestResult<TeamRefreshView>> {
  return runUseCase(
    request,
    "teams.refresh",
    (userId) =>
      Effect.gen(function* () {
        const connections = yield* Connections;
        const yielded1 = yield* connections.list(userId);
        const ready = EffectArray.filter(yielded1, (connection) => connection.status === "ready");
        if (ready.length > 0) {
          yield* connections.discoverTeams(
            userId,
            EffectArray.map(ready, (connection) => ({ id: connection.id })),
          );
        }
        const all = yield* Teams.use((teams) => teams.list(userId));
        return { teams: EffectArray.map(all, toTeamSummaryView) } satisfies TeamRefreshView;
      }),
    mapTeamRefreshError,
  );
}

export function controlTeam({
  request,
  data,
}: UseCaseCallInput): Promise<TeamRequestResult<TeamChangeView>> {
  const decoded = Schema.decodeUnknownResult(TeamControlInput)(data);
  return runUseCase(
    request,
    "teams.control",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TeamInputInvalid.make({})),
        );
        yield* Effect.annotateCurrentSpan({ "automation.action": input.action });
        const yielded2 = yield* Teams.use((teams) => teams.control(userId, [input]));
        const result = EffectArray.getUnsafe(yielded2, 0);
        switch (result.outcome) {
          case "not_found":
            return yield* TeamNotFound.make({ team: input.team });
          case "rejected":
            return yield* TeamControlRejected.make({
              team: input.team,
              status: result.automation.status,
            });
          case "changed":
          case "unchanged":
            break;
        }
        const all = yield* Teams.use((teams) => teams.list(userId));
        return {
          changed:
            result.outcome === "changed"
              ? EffectArray.map(
                  EffectArray.filter(all, (team) => team.team.id === input.team),
                  toTeamSummaryView,
                )
              : [],
          teams: EffectArray.map(all, toTeamSummaryView),
        } satisfies TeamChangeView;
      }),
    (error) =>
      error._tag === "TeamInputInvalid"
        ? { type: "team.input_invalid", outcome: "rejected" }
        : mapTeamError(error),
  );
}

export function readLineupRun({
  request,
  data,
}: UseCaseCallInput): Promise<LineupRunRequestResult<LineupRunData>> {
  const decoded = Schema.decodeUnknownResult(Schema.Struct({ run: LineupRunId }))(data);
  return runUseCase(
    request,
    "lineups.read_run",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => LineupRunInputInvalid.make({})),
        );
        const runs = yield* LineupRuns;
        const result = yield* runs.get(userId, { runs: [input.run] });
        const run = result.runs[0];
        if (run === undefined) {
          return yield* LineupRunInputInvalid.make({});
        }
        return { run: toLineupRunView(run) };
      }),
    (error) =>
      error._tag === "LineupRunInputInvalid"
        ? { type: "lineup.input_invalid", outcome: "rejected" }
        : mapLineupError(error),
  );
}

export function saveTeamNote({
  request,
  data,
}: UseCaseCallInput): Promise<TeamNoteRequestResult<TeamNoteSaveResult>> {
  const decoded = Schema.decodeUnknownResult(TeamNoteInput)(data);
  return runUseCase(
    request,
    "teams.save_note",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TeamInputInvalid.make({})),
        );
        const saved = yield* Teams.use((teams) => teams.saveNote(userId, input)).pipe(
          Effect.map((note) => ({ _tag: "Saved" as const, note })),
          Effect.catchTag("team.note_rejected", (rejection) =>
            Effect.succeed({ _tag: "Rejected" as const, rejection }),
          ),
        );
        return (
          saved._tag === "Saved"
            ? toTeamNoteSaveResult(saved.note)
            : {
                outcome: "rejected",
                reason: saved.rejection.reason,
                message: saved.rejection.message,
              }
        ) satisfies TeamNoteSaveResult;
      }),
    (error) =>
      error._tag === "TeamInputInvalid"
        ? { type: "team.input_invalid", outcome: "rejected" }
        : mapTeamNoteError(error),
  );
}

export function readTransactionCounts(
  request: Request,
): Promise<TransactionRequestResult<TransactionMoveCountsData>> {
  return runUseCase(
    request,
    "transactions.counts",
    (userId) =>
      Effect.gen(function* () {
        const plans = yield* TransactionPlanService;
        const counts = yield* plans.counts(userId, {});
        return counts.totals satisfies TransactionMoveCountsData;
      }),
    mapTransactionError,
  );
}

export function readTransactionTimingPreference(
  request: Request,
): Promise<TransactionRequestResult<TransactionTimingPreferenceData>> {
  return runUseCase(
    request,
    "transactions.timing_read",
    (userId) =>
      Effect.gen(function* () {
        const plans = yield* TransactionPlanService;
        return (yield* plans.readTimingPreference(
          userId,
        )) satisfies TransactionTimingPreferenceData;
      }),
    mapTransactionError,
  );
}

export function saveTransactionTimingPreference({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionTimingPreferenceData>> {
  const decoded = Schema.decodeUnknownResult(TransactionTimingPreference)(data);
  return runUseCase(
    request,
    "transactions.timing_save",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        return (yield* plans.saveTimingPreference(
          userId,
          input,
        )) satisfies TransactionTimingPreferenceData;
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function listTransactionMoves({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionMoveListData>> {
  const decoded = Schema.decodeUnknownResult(ListTransactionMovesInput)(data);
  return runUseCase(
    request,
    "transactions.list",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const list = yield* plans.list(userId, {
          ...(input.team === undefined ? {} : { team: input.team }),
          ...(input.state === undefined ? {} : { state: input.state }),
          ...(input.after === undefined ? {} : { after: input.after }),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
        });
        return toTransactionMoveListView(list) satisfies TransactionMoveListData;
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function readTransactionTimeline({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionMoveListData>> {
  const decoded = Schema.decodeUnknownResult(
    Schema.Struct({
      after: Schema.optional(TransactionMoveCursor),
      limit: Schema.optional(TransactionMovePageLimit),
    }),
  )(data);
  return runUseCase(
    request,
    "transactions.timeline",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const list = yield* plans.timeline(userId, {
          ...(input.after === undefined ? {} : { after: input.after }),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
        });
        return toTransactionMoveListView(list) satisfies TransactionMoveListData;
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function readTransactionPlan({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionPlanData>> {
  const decoded = Schema.decodeUnknownResult(TransactionPlanInput)(data);
  return runUseCase(
    request,
    "transactions.plan",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const plan = yield* plans.plan(userId, input);
        return toTransactionPlanData(plan) satisfies TransactionPlanData;
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function saveTransactionMove({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionMoveActionData>> {
  const decoded = Schema.decodeUnknownResult(SaveTransactionMoveInput)(data);
  return runUseCase(
    request,
    "transactions.save",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const result = yield* plans.save(userId, {
          ...input,
          decision: { decidedBy: "owner", surface: "transactions.save" },
        });
        return actionOf(input.move, "saved", result.refused, result.confirmationCleared);
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function discardTransactionMove({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionMoveActionData>> {
  const decoded = Schema.decodeUnknownResult(DiscardTransactionMoveInput)(data);
  return runUseCase(
    request,
    "transactions.discard",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const result = yield* plans.discard(userId, {
          ...input,
          decision: { decidedBy: "owner", surface: "transactions.discard" },
        });
        return actionOf(input.move, "discarded", result.refused);
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function discardTransactionGroup({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionMoveActionData>> {
  const decoded = Schema.decodeUnknownResult(
    Schema.Struct({ team: TeamId, move: TransactionMoveId }),
  )(data);
  return runUseCase(
    request,
    "transactions.discard_group",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const result = yield* plans.discardGroup(userId, {
          ...input,
          decision: { decidedBy: "owner", surface: "transactions.discard_group" },
        });
        return actionOf(
          input.move,
          "discarded",
          result.refused,
        ) satisfies TransactionMoveActionData;
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function fixTransactionMove({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionMoveActionData>> {
  const decoded = Schema.decodeUnknownResult(
    Schema.Struct({ team: TeamId, move: TransactionMoveId }),
  )(data);
  return runUseCase(
    request,
    "transactions.fix",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const result = yield* plans.fix(userId, {
          ...input,
          decision: { decidedBy: "owner", surface: "transactions.fix" },
        });
        return actionOf(input.move, "fixed", result.refused) satisfies TransactionMoveActionData;
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function retryTransactionMove({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionMoveRetryData>> {
  const decoded = Schema.decodeUnknownResult(
    Schema.Struct({
      team: TeamId,
      move: TransactionMoveId,
      key: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(80))),
    }),
  )(data);
  return runUseCase(
    request,
    "transactions.retry",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const result = yield* plans.retry(userId, {
          ...input,
          decision: { decidedBy: "owner", surface: "transactions.retry" },
        });
        return retryOf(result) satisfies TransactionMoveRetryData;
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function confirmTransactionMoves({
  request,
  data,
}: UseCaseCallInput): Promise<TransactionRequestResult<TransactionMoveConfirmationData>> {
  const decoded = Schema.decodeUnknownResult(ConfirmTransactionMovesInput)(data);
  return runUseCase(
    request,
    "transactions.confirm",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => TransactionInputInvalid.make({})),
        );
        const plans = yield* TransactionPlanService;
        const result = yield* plans.confirm(userId, {
          ...input,
          decision: { decidedBy: "owner", surface: "transactions.confirm" },
        });
        return confirmationOf({
          confirmed: result.confirmed,
          counts: result.counts,
          refusals: result.refusals,
        }) satisfies TransactionMoveConfirmationData;
      }),
    (error) =>
      error._tag === "TransactionInputInvalid"
        ? { type: "transactions.input_invalid", outcome: "rejected" }
        : mapTransactionError(error),
  );
}

export function listFeedback(request: Request): Promise<FeedbackRequestResult<FeedbackListData>> {
  return runUseCase(
    request,
    "feedback.list",
    (userId) =>
      Feedback.use((feedback) => feedback.list(userId, { limit: 50 })).pipe(
        Effect.map((reports): FeedbackListData => ({
          reports: EffectArray.map(reports, toFeedbackReportView),
        })),
      ),
    mapFeedbackError,
  );
}

export function submitFeedback({
  request,
  data,
}: UseCaseCallInput): Promise<FeedbackRequestResult<FeedbackSubmissionData>> {
  const decoded = Schema.decodeUnknownResult(FeedbackSubmission)(data);
  return runUseCase(
    request,
    "feedback.submit",
    (userId) =>
      Effect.gen(function* () {
        const input = yield* Effect.fromResult(decoded).pipe(
          Effect.mapError(() => FeedbackInputInvalid.make({})),
        );
        yield* Effect.annotateCurrentSpan({ "feedback.kind": input.kind });
        const reports = yield* Feedback.use((feedback) =>
          feedback.submit(userId, { kind: "user", reference: "web" }, [input]),
        );
        const report = reports[0];
        if (report === undefined) {
          return yield* FeedbackInputInvalid.make({});
        }
        const all = yield* Feedback.use((feedback) => feedback.list(userId, { limit: 50 }));
        return {
          report: toFeedbackReportView(report),
          reports: EffectArray.map(all, toFeedbackReportView),
        } satisfies FeedbackSubmissionData;
      }),
    (error) =>
      error._tag === "FeedbackInputInvalid"
        ? { type: "feedback.input_invalid", outcome: "rejected" }
        : mapFeedbackError(error),
  );
}

const confirmationMismatch = { _tag: "ErasureConfirmationMismatch" } as const;

function mapAccountErasureError(
  error:
    | typeof confirmationMismatch
    | AccountErasurePersistenceFailed
    | AccountErasureExportRequired,
): ExpectedFailure<AccountErasureErrorType> {
  switch (error._tag) {
    case "ErasureConfirmationMismatch":
      return { type: "account.confirmation_mismatch", outcome: "rejected" };
    case "account_erasure.export_required":
      return { type: "account.export_required", outcome: "rejected" };
    case "account_erasure.persistence_failed":
      return { type: "account.persistence_failed", outcome: "failure" };
  }
}

function mapAccountExportError(): ExpectedFailure<AccountExportStatusErrorType> {
  return { type: "account.persistence_failed", outcome: "failure" };
}
