import type { GwenEngineTime } from "@gwenjs/schema";
import type { GwenEngineHooksFacet } from "./types/engine.js";

/** The facets of the engine that {@link holdWhenHidden} uses. */
export interface HiddenHoldEngine extends Pick<GwenEngineHooksFacet, "hooks"> {
  readonly time: GwenEngineTime;
}

/**
 * What {@link holdWhenHidden} reads: the `document` of a browser, or any object of the same
 * shape. Core reads no DOM global, so the caller hands the source over.
 */
export interface VisibilitySource {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/**
 * Hold the simulation with the reason `hidden` while `source` is hidden. The hold ends after the
 * first frame back, so that frame has dt 0 and a long gap never reaches the simulation. Does
 * nothing while `engine.time.pauseWhenHidden` is `false`. Stops with the engine.
 *
 * @returns A function that stops watching and releases the hold. Safe to call twice.
 */
export function holdWhenHidden(engine: HiddenHoldEngine, source: VisibilitySource): () => void {
  let release: (() => void) | null = null;
  let releaseAfterTick = false;
  let watching = true;

  const sync = (): void => {
    if (source.visibilityState === "hidden") {
      if (!engine.time.pauseWhenHidden) return;
      releaseAfterTick = false;
      release ??= engine.time.holdSimulation("hidden");
    } else if (release !== null) {
      releaseAfterTick = true;
    }
  };
  const unhookTick = engine.hooks.hook("engine:afterTick", () => {
    if (!releaseAfterTick) return;
    releaseAfterTick = false;
    const done = release;
    release = null;
    done?.();
  });
  const unhookStop = engine.hooks.hook("engine:stop", () => {
    stop();
  });
  function stop(): void {
    if (!watching) return;
    watching = false;
    source.removeEventListener("visibilitychange", sync);
    unhookTick();
    unhookStop();
    releaseAfterTick = false;
    const done = release;
    release = null;
    done?.();
  }

  source.addEventListener("visibilitychange", sync);
  sync();
  return stop;
}
