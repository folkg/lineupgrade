import { defineRelations } from "drizzle-orm";
import type { PgEffectDatabase } from "drizzle-orm/pg-core/effect/db";
import * as PgDrizzle from "drizzle-orm/postgres/effect";
import type {
  EffectPostgresQueryEffectHKT,
  EffectPostgresQueryResultHKT,
} from "drizzle-orm/postgres/effect";
import { Context, Layer } from "effect";

import { providerConnections } from "./ConnectionTables.ts";
import { connectionIncidents, notifications } from "./IncidentTables.ts";
import {
  lineupDeliveries,
  lineupRequests,
  lineupRunAttempts,
  lineupRunDiagnostics,
  lineupRuns,
  lineupTeamLeases,
  lineupWriteIntents,
} from "./LineupRunTables.ts";
import { scheduleObservations } from "./ScheduleObservationTables.ts";

export const connectionsRelations = defineRelations({
  providerConnections,
  connectionIncidents,
  notifications,
  lineupRequests,
  lineupRuns,
  lineupDeliveries,
  lineupTeamLeases,
  lineupRunAttempts,
  lineupRunDiagnostics,
  lineupWriteIntents,
  scheduleObservations,
});

export class ConnectionsDatabase extends Context.Service<
  ConnectionsDatabase,
  PgEffectDatabase<
    EffectPostgresQueryEffectHKT,
    EffectPostgresQueryResultHKT,
    typeof connectionsRelations
  >
>()("@lineupgrade/backend/contexts/connections/internal/ConnectionsDatabase") {
  static readonly layer = Layer.effect(
    this,
    PgDrizzle.makeWithDefaults({ relations: connectionsRelations }),
  );
}
