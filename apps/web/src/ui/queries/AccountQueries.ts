import { Query } from "@effect/ui";
import { Effect } from "effect";

import type { AccountExportStatusView } from "#contracts/account/accountContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { AccountExportTag, SessionTag } from "#ui/queries/tags.ts";

export class AccountExportStatusQuery extends Query.Service<AccountExportStatusQuery>()(
  "account/AccountExportStatusQuery",
  {
    success: jsonView<AccountExportStatusView>(),
    error: AppQueryError,
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    refetchInterval: (result) =>
      result._tag === "Success" && result.value.usable ? undefined : "5 seconds",
    tags: [AccountExportTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.getAccountExportStatus())),
  );
}
