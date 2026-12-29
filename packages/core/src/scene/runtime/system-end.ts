/**
 * @file Ends the system of one handle by its instance, not by its name. A name already in use is
 * never installed, yet that system is live: `useSystem` ran its setup.
 */

import { createDisposable } from "../../disposable.js";
import { holdsPlugin, reportTeardown } from "../../engine/engine-internals.js";
import { popEngine, pushEngine } from "../../engine/engine-local.js";
import type { requireEngine } from "../../engine/context";
import type { GwenPlugin } from "../../engine/engine-types";
import type { DiscoverablePlugin } from "../../system/runtime/define-system";

type SceneEngine = ReturnType<typeof requireEngine>;

/**
 * End `system` for good: none of its handlers runs after this call, its `onCleanup` runs once. A
 * cleanup that throws is told once, as the teardown of a plugin is, and is not rethrown.
 */
export function endSystem(engine: SceneEngine, system: DiscoverablePlugin): void {
  const previous = pushEngine(engine);
  try {
    // First: a dispatch already under way skips the handlers of a paused scope.
    system._pause();
    void system.teardown?.();
  } catch (error) {
    reportTeardown(engine, system, error);
  } finally {
    popEngine(engine, previous);
  }
}

/**
 * The end of `system` at `engine.stop()`, which destroys its scene before `engine:stop`: the system
 * still hears it. A `plugin` the engine holds ends with its own teardown. Any other ends once
 * `engine:stop` ran, or with the engine when a listener of that hook threw first.
 */
export function endAfterStop(
  engine: SceneEngine,
  system: DiscoverablePlugin,
  plugin: GwenPlugin,
): void {
  if (holdsPlugin(engine, plugin)) return;
  const end = (): void => endSystem(engine, system);
  engine.hooks.hook("engine:stop", end);
  engine.disposables.add("scene-system", createDisposable(end));
}
