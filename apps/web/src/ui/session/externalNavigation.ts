import { Context, Effect, Layer } from "effect";

export interface ExternalNavigationShape {
  readonly assign: (url: string) => Effect.Effect<void>;
}

export class ExternalNavigation extends Context.Service<
  ExternalNavigation,
  ExternalNavigationShape
>()("@lineupgrade/web/ui/session/ExternalNavigation") {
  static readonly layerLive: Layer.Layer<ExternalNavigation> = Layer.succeed(ExternalNavigation, {
    assign: (url) =>
      Effect.sync(() => {
        if (typeof globalThis.location !== "undefined") {
          globalThis.location.assign(url);
        }
      }),
  });

  static readonly layerTest = (
    onAssign: (url: string) => void = () => {},
  ): Layer.Layer<ExternalNavigation> =>
    Layer.succeed(ExternalNavigation, {
      assign: (url) => Effect.sync(() => onAssign(url)),
    });
}
