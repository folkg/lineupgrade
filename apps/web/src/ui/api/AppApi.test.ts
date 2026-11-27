import { Query } from "@effect/ui";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "vitest";

import type { TransactionMoveView } from "#contracts/connections/transactionContract.ts";
import { AppApi, type AppApiError } from "#ui/api/AppApi.ts";
import { unwrapUseCase } from "#ui/queries/schema.ts";
import { SessionQuery } from "#ui/queries/SessionQueries.ts";
import { TransactionMovesQuery } from "#ui/queries/TransactionQueries.ts";

function fakeHttpClient(
  handler: (request: HttpClientRequest.HttpClientRequest, url: URL) => Response,
): Layer.Layer<HttpClient.HttpClient> {
  return Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, handler(request, url))),
    ).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://lineupgrade.test"))),
  );
}

function makeMove(moveId: string, position: number): TransactionMoveView {
  return {
    move: moveId,
    team: {
      id: "team-1",
      name: "Sluggers",
      league: "mlb",
      sport: "baseball",
      season: 2026,
    },
    kind: "free_agent_add",
    position,
    decision: "undecided",
    status: "open_undecided",
    attempts: [],
    reason: "Roster upgrade",
    adds: [],
    fallbacks: [],
    drops: [],
    picks: [],
    validation: { status: "current", reasons: [] },
    check: { status: "checked" },
  };
}

describe("AppApi", () => {
  it("decodes session and use-case responses over HTTP", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const api = yield* AppApi;
        const session = yield* api.readSession();
        expect(session).toEqual({ status: "authenticated", userId: "user-1" });

        const teams = yield* api.listTeams();
        expect(teams).toEqual({ type: "success", data: [] });

        const rejected = yield* Effect.flip(
          unwrapUseCase(api.controlTeam({ team: "t1", action: "pause-today" })),
        );
        expect(rejected._tag).toBe("UseCaseRejected");
        if (rejected._tag === "UseCaseRejected") {
          expect(rejected.code).toBe("team.not_found");
        }
      }).pipe(
        Effect.provide(
          AppApi.layerHttp.pipe(
            Layer.provide(
              fakeHttpClient((_req, url) => {
                if (url.pathname === "/api/app/session") {
                  return Response.json({ status: "authenticated", userId: "user-1" });
                }
                if (url.pathname === "/api/app/teams") {
                  return Response.json({ type: "success", data: [] });
                }
                return Response.json({ type: "error", error: { type: "team.not_found" } });
              }),
            ),
          ),
        ),
      ),
    );
  });

  it("maps auth.required, 503, 500, and consent 400 outcomes", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const api = yield* AppApi;

        const authErr: AppApiError = yield* Effect.flip(api.listConnections());
        expect(authErr._tag).toBe("AuthenticationRequired");

        const unavailableErr: AppApiError = yield* Effect.flip(api.readSignInMethods());
        expect(unavailableErr._tag).toBe("ServiceUnavailable");

        const transportErr: AppApiError = yield* Effect.flip(api.listFeedback());
        expect(transportErr._tag).toBe("TransportFailed");
        if (transportErr._tag === "TransportFailed") {
          expect(transportErr.status).toBe(500);
        }

        const invalidConsent = yield* api.readConsentRequest("bad");
        expect(invalidConsent).toEqual({ _tag: "Invalid" });

        const okConsent = yield* api.readConsentRequest("valid");
        expect(okConsent).toEqual({ _tag: "Ok", data: { status: "invalid" } });
      }).pipe(
        Effect.provide(
          AppApi.layerHttp.pipe(
            Layer.provide(
              fakeHttpClient((request, url) => {
                if (url.pathname === "/api/app/connections") {
                  return Response.json({ type: "error", error: { type: "auth.required" } });
                }
                if (url.pathname === "/api/app/sign-in-methods") {
                  return new Response("down", { status: 503 });
                }
                if (url.pathname === "/api/app/feedback") {
                  return new Response("boom", { status: 500 });
                }
                if (url.pathname === "/api/app/consent/request") {
                  const bodyText =
                    request.body._tag === "Uint8Array"
                      ? new TextDecoder().decode(request.body.body)
                      : "";
                  return bodyText.includes('"valid"')
                    ? Response.json({ status: "invalid" })
                    : new Response(null, { status: 400 });
                }
                return new Response(null, { status: 404 });
              }),
            ),
          ),
        ),
      ),
    );
  });

  it("supports Query and InfiniteService pagination", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const session = yield* SessionQuery.get({});
        expect(session).toEqual({ status: "authenticated", userId: "u-99" });

        const first = yield* TransactionMovesQuery.get({ state: "today" });
        expect(TransactionMovesQuery.items(first).length).toBe(1);

        const second = yield* TransactionMovesQuery.loadMore({ state: "today" });
        expect(TransactionMovesQuery.items(second.pages).length).toBe(2);
        expect(second.hasMore).toBe(false);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(SessionQuery.layer, TransactionMovesQuery.layer, Query.layer()).pipe(
            Layer.provide(
              AppApi.layerTest({
                readSession: () => Effect.succeed({ status: "authenticated", userId: "u-99" }),
                listTransactionMoves: (input) =>
                  Effect.succeed({
                    type: "success",
                    data: {
                      status: "ok",
                      nextCheckAt: "2026-11-27T12:00:00.000Z",
                      moves:
                        input.after === undefined ? [makeMove("m-1", 1)] : [makeMove("m-2", 2)],
                      days: [],
                      teamFacts: [],
                      counts: { open: 2, today: 2, saved: 0, ended: 0 },
                      teamCount: 1,
                      groups: [],
                      page:
                        input.after === undefined
                          ? {
                              returned: 1,
                              complete: false,
                              next: {
                                runDay: "2026-11-27",
                                team: "team-1",
                                position: 1,
                                move: "m-1",
                              },
                            }
                          : { returned: 1, complete: true },
                    },
                  }),
              }),
            ),
          ),
        ),
      ),
    );
  });
});
