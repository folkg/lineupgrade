import { MessageLog, Renderer } from "@effect/ui";
import { Layer } from "effect";

type SlowPhaseRecord = {
  readonly phase: Renderer.SlowPhase["phase"];
  readonly durationMs: number;
  readonly component?: string;
  readonly messageTag?: string;
};

type VerifyUiDevtoolsSnapshot = {
  readonly entries: ReadonlyArray<unknown>;
  readonly slowPhases: ReadonlyArray<SlowPhaseRecord>;
};

type VerifyUiDevtoolsHandle = {
  readonly read: () => VerifyUiDevtoolsSnapshot;
};

type VerifyWindow = Window & {
  __LINEUPGRADE_VERIFY_UI_LOG__?: boolean;
  __LINEUPGRADE_VERIFY_UI_DEVTOOLS__?: VerifyUiDevtoolsHandle;
};

function messageTagOf(message: unknown): string | undefined {
  if (typeof message !== "object" || message === null || !("_tag" in message)) {
    return undefined;
  }
  const tag = (message as { readonly _tag?: unknown })._tag;
  return typeof tag === "string" ? tag : undefined;
}

function toSlowPhaseRecord(slow: Renderer.SlowPhase): SlowPhaseRecord {
  if (slow.phase === "flush") {
    return {
      phase: slow.phase,
      durationMs: Math.round(slow.duration * 100) / 100,
    };
  }
  if (slow.phase === "update") {
    const tag = messageTagOf(slow.message);
    return {
      phase: slow.phase,
      durationMs: Math.round(slow.duration * 100) / 100,
      component: slow.component,
      ...(tag === undefined ? {} : { messageTag: tag }),
    };
  }
  return {
    phase: slow.phase,
    durationMs: Math.round(slow.duration * 100) / 100,
    component: slow.component,
  };
}

export function verifyDevtoolsLayer(): Layer.Layer<never> {
  if (typeof window === "undefined") {
    return Layer.empty;
  }
  const verifyWindow = window as VerifyWindow;
  if (verifyWindow.__LINEUPGRADE_VERIFY_UI_LOG__ !== true) {
    return Layer.empty;
  }
  const log = MessageLog.makeMemory({ size: 2_000 });
  const encoder = MessageLog.makeEncoder();
  const slowPhases: Array<SlowPhaseRecord> = [];

  verifyWindow.__LINEUPGRADE_VERIFY_UI_DEVTOOLS__ = {
    read: () => ({
      entries: log.entries().map((entry) => encoder.encode(entry)),
      slowPhases: slowPhases.slice(),
    }),
  };

  return Layer.mergeAll(
    Layer.succeed(MessageLog.MessageLog, log),
    Renderer.slowPhases({
      update: "8 millis",
      view: "16 millis",
      flush: "16 millis",
      onSlow: (slow) => {
        if (slowPhases.length < 200) {
          slowPhases.push(toSlowPhaseRecord(slow));
        }
      },
    }),
  );
}
