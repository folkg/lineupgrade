import type { TeamControlInput, TeamNoteInput } from "@lineupkeep/backend/connections/Teams";
import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";

import {
  controlTeam,
  listTeamCards,
  listTeams,
  readLineupRun,
  readTeamOverview,
  refreshTeams,
  saveTeamNote,
} from "#server/appUseCases.ts";

export const listTeamsServerFn = createServerFn({ method: "GET" }).handler(() =>
  listTeams(getRequest()),
);

export const listTeamCardsServerFn = createServerFn({ method: "GET" }).handler(() =>
  listTeamCards(getRequest()),
);

export const readTeamOverviewServerFn = createServerFn({ method: "POST" })
  .validator((raw: { readonly team: string }) => raw)
  .handler(({ data }) => readTeamOverview({ request: getRequest(), data }));

export const refreshTeamsServerFn = createServerFn({ method: "POST" }).handler(() =>
  refreshTeams(getRequest()),
);

export const controlTeamServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof TeamControlInput.Encoded) => raw)
  .handler(({ data }) => controlTeam({ request: getRequest(), data }));

export const readLineupRunServerFn = createServerFn({ method: "POST" })
  .validator((raw: { readonly run: string }) => raw)
  .handler(({ data }) => readLineupRun({ request: getRequest(), data }));

export const saveTeamNoteServerFn = createServerFn({ method: "POST" })
  .validator((raw: typeof TeamNoteInput.Encoded) => raw)
  .handler(({ data }) => saveTeamNote({ request: getRequest(), data }));
