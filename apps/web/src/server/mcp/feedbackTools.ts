import { fantasyQueryScopes } from "@lineupgrade/backend/connections/QueryScopes";
import {
  Feedback,
  FeedbackContentInvalid,
  FeedbackFilter,
  FeedbackId,
  FeedbackRateLimited,
  FeedbackReport,
  FeedbackSubmission,
} from "@lineupgrade/backend/feedback/Feedback";
import type { FeedbackPersistenceFailed } from "@lineupgrade/backend/feedback/Feedback";
import { Effect, Schema } from "effect";
import type { Layer } from "effect";
import { Tool, Toolkit } from "effect/ai";

import { RequiredScope, requireMcpAgent } from "./toolAuthorization";

const ToolFailure = Schema.Struct({ code: Schema.String, message: Schema.String });

const SubmitFeedbackResult = Schema.Struct({
  feedback: FeedbackReport,
  detail: Schema.NonEmptyString,
});
type SubmitFeedbackResult = typeof SubmitFeedbackResult.Type;

const ListFeedbackInput = Schema.Struct({
  statuses: FeedbackFilter.fields.statuses,
  kinds: FeedbackFilter.fields.kinds,
  since: FeedbackFilter.fields.since,
  limit: FeedbackFilter.fields.limit,
  before: FeedbackFilter.fields.before,
});

const ListFeedbackResult = Schema.Struct({
  feedback: Schema.Array(FeedbackReport),
  page: Schema.Struct({
    returned: Schema.Int,
    limit: Schema.Int,
    next: Schema.optional(FeedbackId),
  }),
});
type ListFeedbackResult = typeof ListFeedbackResult.Type;

export const feedbackTools = Toolkit.make(
  Tool.make("submit_feedback", {
    description:
      "File a bug, data problem, friction, or wishlist item for this account; returns the report id and status. Never include passwords, cookies, account identifiers, or raw league-site responses: reports are stored as plain text.",
    parameters: FeedbackSubmission,
    success: Schema.toCodecJson(SubmitFeedbackResult),
    failure: ToolFailure,
    dependencies: [Feedback],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.read)
    .annotate(Tool.Title, "Submit feedback")
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, false)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_feedback", {
    description:
      "Your reports, newest first, with status and body. Pass `page.next` as `before` to continue.",
    parameters: ListFeedbackInput,
    success: Schema.toCodecJson(ListFeedbackResult),
    failure: ToolFailure,
    dependencies: [Feedback],
    toModelOutput: () => [],
  })
    .annotate(RequiredScope, fantasyQueryScopes.read)
    .annotate(Tool.Title, "List feedback")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
);

const feedbackSubmitter = { kind: "agent", reference: "mcp" } as const;
const listFeedbackByteBudget = 24 * 1024;
const utf8Encoder = new TextEncoder();

function fitFeedbackPage(
  reports: ReadonlyArray<FeedbackReport>,
  limit: number,
): ListFeedbackResult {
  const kept: Array<FeedbackReport> = [];
  let bytes = 0;
  for (const report of reports) {
    const reportBytes = utf8Encoder.encode(JSON.stringify(report)).byteLength;
    if (kept.length > 0 && bytes + reportBytes > listFeedbackByteBudget) {
      break;
    }
    kept.push(report);
    bytes += reportBytes;
  }
  const truncated = kept.length < reports.length;
  const last = kept.at(-1);
  return {
    feedback: kept,
    page: {
      returned: kept.length,
      limit,
      ...((truncated || reports.length === limit) && last !== undefined ? { next: last.id } : {}),
    },
  };
}

export const feedbackToolHandlers: Layer.Layer<
  Tool.HandlersFor<Toolkit.Tools<typeof feedbackTools>>
> = feedbackTools.toLayer({
  submit_feedback: (submission) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const feedback = yield* Feedback;
      return yield* feedback.submit(agent.userId, feedbackSubmitter, [submission]).pipe(
        Effect.map((reports): SubmitFeedbackResult => {
          const [report] = reports;
          if (report === undefined) {
            throw new Error("A submitted feedback report was not returned");
          }
          return {
            feedback: report,
            detail: `Recorded as ${report.id} with status ${report.status}.`,
          };
        }),
        mapFailure,
      );
    }),
  list_feedback: (filter) =>
    Effect.gen(function* () {
      const agent = yield* requireMcpAgent;
      const feedback = yield* Feedback;
      const limit = filter.limit ?? 20;
      return yield* feedback.list(agent.userId, { ...filter, limit }).pipe(
        Effect.map((reports): ListFeedbackResult => fitFeedbackPage(reports, limit)),
        mapFailure,
      );
    }),
});

function mapFailure<A>(
  program: Effect.Effect<
    A,
    FeedbackContentInvalid | FeedbackRateLimited | FeedbackPersistenceFailed
  >,
): Effect.Effect<A, { code: string; message: string }, never> {
  return program.pipe(
    Effect.catchTags({
      "feedback.content_invalid": (error) =>
        Effect.annotateCurrentSpan({
          "app.outcome": "rejected",
          "error.type": error._tag,
        }).pipe(Effect.andThen(Effect.fail({ code: "content_invalid", message: error.detail }))),
      "feedback.rate_limited": (error) =>
        Effect.annotateCurrentSpan({
          "app.outcome": "rejected",
          "error.type": error._tag,
        }).pipe(
          Effect.andThen(
            Effect.fail({
              code: "rate_limited",
              message: `Too many reports in this hour. Try again in ${error.retryAfterSeconds} seconds.`,
            }),
          ),
        ),
      "feedback.persistence_failed": (error) =>
        Effect.annotateCurrentSpan({
          "app.outcome": "failure",
          "error.type": error._tag,
        }).pipe(
          Effect.andThen(
            Effect.die(new Error("Feedback could not be recorded or read. Try again.")),
          ),
        ),
    }),
  );
}
