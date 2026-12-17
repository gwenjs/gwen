import type { EngineLoopDeps } from "./engine-loop.js";
import { isHeld, passDt, realSeconds } from "./sim-hold.js";

/**
 * Open one variable-step pass. `rawSeconds` is the wall-frame time.
 * It writes the real time and the dt of the pass on the stats, and tells whether a hold stops it.
 * `timeScale` is read, never written.
 */
export function beginVariablePass(deps: EngineLoopDeps, rawSeconds: number): boolean {
  const held = isHeld(deps.config.simulationHolds);
  const real = realSeconds(rawSeconds, deps.config.maxDeltaSeconds);
  deps.stats.setRealDeltaTime(real);
  deps.stats.setDeltaTime(passDt(real, deps.config.timeScale, held));
  return held;
}
