import { DateTime, Effect, Layer, Array as EffectArray } from "effect";

import type { UserId } from "#contexts/auth/User.ts";
import { Automation, AutomationFailed } from "#contexts/connections/Automation.ts";
import type { AutomationSummary } from "#contexts/connections/Automation.ts";
import { CredentialKeyCensus } from "#contexts/connections/CredentialKeyCensus.ts";
import type { FantasyTeam } from "#contexts/connections/FantasyTeam.ts";
import { LineupDispatcher } from "#contexts/connections/LineupWork.ts";
import { RetentionSweep } from "#contexts/connections/Retention.ts";
import { TransactionPlanService } from "#contexts/connections/TransactionPlans.ts";

import { LineupRunRepository } from "./LineupRunRepository.ts";
import type { NewScheduledLineupRun } from "./LineupRunRepository.ts";
import { TeamRepository } from "./TeamRepository.ts";

export const AutomationLive = Layer.effect(
  Automation,
  Effect.gen(function* () {
    const teams = yield* TeamRepository;
    const runs = yield* LineupRunRepository;
    const dispatcher = yield* LineupDispatcher;
    const plans = yield* TransactionPlanService;
    const retention = yield* RetentionSweep;
    const credentialKeys = yield* CredentialKeyCensus;

    const run = Effect.fn("Automation.run")(function* (limit: number) {
      const now = yield* DateTime.now;
      const failedStages: Array<string> = [];

      const scheduleResult = yield* Effect.result(
        Effect.gen(function* () {
          const pausesExpired = yield* teams.expirePauses(limit, now);
          const eligible = yield* teams.eligible(limit);
          const busy = yield* runs.scheduledTeamIds(
            EffectArray.map(eligible, (entry) => entry.team.id),
          );
          const available = EffectArray.filter(eligible, (entry) => !busy.has(entry.team.id));
          const grouped = groupByOwner(available);
          const scheduled = yield* runs.createScheduledRunsForOwners(
            EffectArray.map(grouped, (entries, index) => ({
              userId: ownerOf(entries, index),
              at: now,
              runs: EffectArray.map(entries, ({ team }): NewScheduledLineupRun => ({
                team: team.id,
                connectionId: team.connectionId,
              })),
            })),
          );
          const scheduledRuns = EffectArray.reduce(
            scheduled,
            0,
            (total, result) => total + result.runs.length,
          );
          return {
            pausesExpired: pausesExpired.length,
            eligibleTeams: eligible.length,
            scheduledRuns,
          };
        }),
      );
      if (scheduleResult._tag === "Failure") {
        failedStages.push("schedule");
        yield* Effect.logError("Automation stage failed", {
          stage: "schedule",
          cause: scheduleResult.failure,
        });
      }
      const schedule =
        scheduleResult._tag === "Success"
          ? scheduleResult.success
          : { pausesExpired: 0, eligibleTeams: 0, scheduledRuns: 0 };

      const repairResult = yield* Effect.result(dispatcher.repair(limit));
      if (repairResult._tag === "Failure") {
        failedStages.push("repair");
        yield* Effect.logError("Automation stage failed", {
          stage: "repair",
          cause: repairResult.failure,
        });
      }
      const repaired =
        repairResult._tag === "Success" ? repairResult.success : { delivered: 0, pending: 0 };

      const dispatchResult = yield* Effect.result(plans.dispatchUpcoming(limit, now));
      if (dispatchResult._tag === "Failure") {
        yield* Effect.logWarning("Failed to dispatch upcoming scheduled transactions", {
          cause: dispatchResult.failure,
        });
      }

      const plansResult = yield* Effect.result(plans.runDue(limit, now));
      if (plansResult._tag === "Failure") {
        failedStages.push("plans");
        yield* Effect.logError("Automation stage failed", {
          stage: "plans",
          cause: plansResult.failure,
        });
      }
      const dueCounts =
        plansResult._tag === "Success"
          ? plansResult.success.counts
          : { executed: 0, pending: 0, failed: 0, skipped: 0, moves: 0, busy: 0 };

      const retentionResult = yield* Effect.result(retention.run(limit, now));
      if (retentionResult._tag === "Failure") {
        failedStages.push("retention");
        yield* Effect.logError("Automation stage failed", {
          stage: "retention",
          cause: retentionResult.failure,
        });
      }
      const retained =
        retentionResult._tag === "Success"
          ? retentionResult.success
          : {
              diagnostics: 0,
              attempts: 0,
              writeIntents: 0,
              runs: 0,
              requests: 0,
              deliveries: 0,
              scheduleObservations: 0,
              hostedLinkingSessions: 0,
              moves: 0,
              plans: 0,
              sessions: 0,
              verifications: 0,
              consents: 0,
              registrations: 0,
            };

      const credentialResult = yield* Effect.result(credentialKeys.report);
      if (credentialResult._tag === "Failure") {
        failedStages.push("credentialKeys");
        yield* Effect.logError("Automation stage failed", {
          stage: "credentialKeys",
          cause: credentialResult.failure,
        });
      }
      const credentialKeyReport =
        credentialResult._tag === "Success"
          ? credentialResult.success
          : {
              currentKeyVersion: 1,
              retainedKeyVersions: [],
              usage: [],
              olderEnvelopes: 0,
              unreadableEnvelopes: 0,
            };

      const summary: AutomationSummary = {
        pausesExpired: schedule.pausesExpired,
        eligibleTeams: schedule.eligibleTeams,
        scheduledRuns: schedule.scheduledRuns,
        delivered: repaired.delivered,
        pending: repaired.pending,
        dueMoves: dueCounts.moves,
        dueIncluded: dueCounts.executed + dueCounts.pending,
        dueRefused: dueCounts.failed + dueCounts.skipped,
        dueInProgress: dueCounts.busy,
        retention: retained,
        credentialKeys: credentialKeyReport,
        ...(failedStages.length === 0 ? {} : { failedStages }),
      };
      yield* Effect.annotateCurrentSpan({
        "automation.eligible_teams": summary.eligibleTeams,
        "automation.scheduled_runs": summary.scheduledRuns,
        "automation.pauses_expired": summary.pausesExpired,
        "automation.due_moves": summary.dueMoves,
        "automation.due_included": summary.dueIncluded,
        "automation.due_refused": summary.dueRefused,
        "automation.due_in_progress": summary.dueInProgress,
        ...(failedStages.length === 0
          ? {}
          : { "automation.failed_stages": EffectArray.join(failedStages, ",") }),
      });
      return summary;
    });

    return Automation.of({
      run: (limit) => run(limit).pipe(Effect.mapError((cause) => AutomationFailed.make({ cause }))),
    });
  }),
);

function groupByOwner(
  entries: ReadonlyArray<{ readonly team: FantasyTeam; readonly userId: UserId }>,
): ReadonlyArray<ReadonlyArray<{ readonly team: FantasyTeam; readonly userId: UserId }>> {
  const groups = new Map<UserId, Array<{ readonly team: FantasyTeam; readonly userId: UserId }>>();
  for (const entry of entries) {
    const group = groups.get(entry.userId) ?? [];
    group.push(entry);
    groups.set(entry.userId, group);
  }
  return [...groups.values()];
}

function ownerOf(
  entries: ReadonlyArray<{ readonly team: FantasyTeam; readonly userId: UserId }>,
  index: number,
): UserId {
  const first = entries[0];
  if (first === undefined) {
    throw new Error(`Automation owner group ${String(index)} is empty`);
  }
  return first.userId;
}
