/** The simulation hold: the dispatch of its three hooks and the dt of a pass. */
import { clamp } from "@gwenjs/math";
import { isThenable } from "../context/error-isolation.js";
import { popEngine, pushEngine } from "./engine-local";

declare const __GWEN_SIM_HOLD__: boolean | undefined;
/** False in a build with no hold. When the flag is not defined (tests, plain Node) it counts as on. */
export const SIM_HOLD = typeof __GWEN_SIM_HOLD__ !== "undefined" ? __GWEN_SIM_HOLD__ : true;

/** True when `holds` live holds stop the simulation. Always false in a build with no hold. */
export function isHeld(holds: number | undefined): boolean {
  return SIM_HOLD && holds !== undefined && holds > 0;
}

/** The real time of a frame: finite, never negative, at most `maxSeconds`. */
export function realSeconds(rawSeconds: number, maxSeconds: number): number {
  if (!Number.isFinite(rawSeconds) || rawSeconds < 0) return 0;
  return Math.min(rawSeconds, maxSeconds);
}

/** The dt of a pass: 0 while held, else the real time scaled. */
export function passDt(real: number, timeScale: number, held: boolean): number {
  return held ? 0 : real * clamp(timeScale, 0, 100);
}

/** The hooks a hold or a time scale change emits. */
export type SimHoldHook = "engine:pause" | "engine:resume" | "engine:timescale";

type HoldListener = (...args: unknown[]) => unknown;

/** The engine handed to the listeners as the current one. */
type HoldEngine = Parameters<typeof pushEngine>[0];

/**
 * The caller of `hooks.callHookWith` for a hold hook: it runs every listener of `name` with
 * `engine` as current. A listener that throws or rejects is reported. It does not stop the
 * other listeners and it never reaches the code that took or released the hold.
 */
export function isolateListeners(
  engine: HoldEngine,
  report: (error: unknown, hook: SimHoldHook) => void,
  name: SimHoldHook,
): (listeners: readonly HoldListener[], args: readonly unknown[]) => void {
  return (listeners, args) => {
    for (const listener of listeners) {
      const previous = pushEngine(engine);
      try {
        const result: unknown = listener(...args);
        if (isThenable(result)) {
          Promise.resolve(result).catch((error: unknown) => {
            report(error, name);
          });
        }
      } catch (error) {
        report(error, name);
      } finally {
        popEngine(engine, previous);
      }
    }
  };
}
