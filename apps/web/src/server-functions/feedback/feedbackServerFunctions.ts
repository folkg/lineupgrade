import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";

import type { FeedbackDraftData } from "#contracts/feedback/feedbackContract.ts";
import { listFeedback, submitFeedback } from "#server/appUseCases.ts";

export const listFeedbackServerFn = createServerFn({ method: "GET" }).handler(() =>
  listFeedback(getRequest()),
);

export const submitFeedbackServerFn = createServerFn({ method: "POST" })
  .validator((raw: FeedbackDraftData) => raw)
  .handler(({ data }) => submitFeedback({ request: getRequest(), data }));
