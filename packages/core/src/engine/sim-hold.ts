/**
 * The simulation hold: its build flag and the dispatch of its three hooks.
 * `gwen:features` defines the flag. When it is not defined (tests, plain Node) it counts as on.
 */
import { isThenable } from "../context/error-isolation.js";
import { popEngine, pushEngine } from "./engine-local";

declare const __GWEN_SIM_HOLD__: boolean | undefined;
/** False in a build with no hold. This change only declares it: nothing reads it yet. */
export const SIM_HOLD = typeof __GWEN_SIM_HOLD__ !== "undefined" ? __GWEN_SIM_HOLD__ : true;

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
