import { Query } from "@effect/ui";
import { Effect } from "effect";

import type { FeedbackListData } from "#contracts/feedback/feedbackContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { FeedbackTag, SessionTag } from "#ui/queries/tags.ts";

export class FeedbackListQuery extends Query.Service<FeedbackListQuery>()(
  "feedback/FeedbackListQuery",
  {
    success: jsonView<FeedbackListData>(),
    error: AppQueryError,
    staleTime: "30 seconds",
    tags: [FeedbackTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.listFeedback())),
  );
}
