import { engineContext } from "../engine/context.js";
import type { GwenEngine } from "../engine/engine-types.js";

/** Makes `engine` the active engine, so `useEngine()` returns it. Replaces a current engine. */
export function setActiveEngine(engine: GwenEngine): void {
  engineContext.set(engine, true);
}

/** Empties the active engine slot. No error when it is already empty. */
export function clearActiveEngine(): void {
  engineContext.unset();
}
