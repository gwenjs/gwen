/**
 * @file Frame boundary shared by every `hotReplace*` function. Dev only.
 *
 * @module
 */

import type { ScopeEngine } from "../context/scope.js";
import { readInFrame, whenFrameIdle } from "../engine/engine-internals.js";

/** True while the engine takes a swap: `idle` or `running`. */
export function isLive(engine: ScopeEngine): boolean {
  return engine.state === "idle" || engine.state === "running";
}

/** Resolves when the frame in flight has ended, or when the engine changes state (a stop). */
function frameEnd(engine: ScopeEngine): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      off();
      resolve();
    };
    const off = engine.hooks.hook("engine:state-change", done);
    void whenFrameIdle(engine).then(done);
  });
}

/**
 * Wait until no frame is in flight. A display frame is every step and its render pass.
 * @returns false when the engine stopped meanwhile: the swap has to reload.
 */
export async function settle(engine: ScopeEngine): Promise<boolean> {
  while (readInFrame(engine) && isLive(engine)) await frameEnd(engine);
  return isLive(engine);
}
