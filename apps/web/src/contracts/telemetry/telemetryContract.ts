export type TelemetryReportData =
  | {
      readonly kind: "client_error";
      readonly message: string;
      readonly thrownIn?: string | undefined;
      readonly caughtBy?: string | undefined;
      readonly pathname: string;
      readonly clientTraceId?: string | undefined;
    }
  | {
      readonly kind: "slow_interaction";
      readonly name: string;
      readonly target?: string | undefined;
      readonly settledMs: number;
      readonly holds: ReadonlyArray<TelemetryHold>;
    }
  | {
      readonly kind: "slow_call";
      readonly id: string;
      readonly durationMs: number;
      readonly method: "GET" | "POST";
      readonly outcome: "ok" | "error";
      readonly status?: number | undefined;
    };

export type TelemetryHold = {
  readonly blockers: string;
  readonly holdMs: number;
  readonly acknowledged: boolean;
};

export type TelemetryAccepted = {
  readonly ref: string;
};
