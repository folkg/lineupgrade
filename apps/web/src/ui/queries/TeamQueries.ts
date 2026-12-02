import { Query } from "@effect/ui";
import { Effect, Schema } from "effect";

import type {
  LineupRunData,
  TeamCardView,
  TeamOverviewView,
  TeamSummaryView,
} from "#contracts/connections/teamContract.ts";
import { AppApi } from "#ui/api/AppApi.ts";
import { AppQueryError, jsonView, unwrapUseCase } from "#ui/queries/schema.ts";
import { SessionTag, TeamsTag } from "#ui/queries/tags.ts";

export class TeamsQuery extends Query.Service<TeamsQuery>()("teams/TeamsQuery", {
  success: jsonView<ReadonlyArray<TeamSummaryView>>(),
  error: AppQueryError,
  staleTime: "30 seconds",
  idleTimeToLive: "1 day",
  tags: [TeamsTag, SessionTag],
}) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.listTeams())),
  );
}

export class TeamCardsQuery extends Query.Service<TeamCardsQuery>()("teams/TeamCardsQuery", {
  success: jsonView<ReadonlyArray<TeamCardView>>(),
  error: AppQueryError,
  staleTime: "30 seconds",
  idleTimeToLive: "1 day",
  tags: [TeamsTag, SessionTag],
}) {
  static readonly layer = this.toLayer(
    Effect.map(AppApi, (api) => () => unwrapUseCase(api.listTeamCards())),
  );
}

export class TeamOverviewQuery extends Query.Service<TeamOverviewQuery>()(
  "teams/TeamOverviewQuery",
  {
    args: {
      team: Schema.String,
    },
    success: jsonView<TeamOverviewView>(),
    error: AppQueryError,
    staleTime: "30 seconds",
    idleTimeToLive: "1 day",
    tags: [TeamsTag, SessionTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ team }) =>
          unwrapUseCase(api.readTeamOverview(team)),
    ),
  );
}

export class LineupRunQuery extends Query.Service<LineupRunQuery>()("teams/LineupRunQuery", {
  args: {
    run: Schema.String,
  },
  success: jsonView<LineupRunData>(),
  error: AppQueryError,
  staleTime: "30 seconds",
  idleTimeToLive: "1 day",
  tags: [TeamsTag, SessionTag],
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppApi,
      (api) =>
        ({ run }) =>
          unwrapUseCase(api.readLineupRun({ run })),
    ),
  );
}
