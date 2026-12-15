/**
 * @file Seam between `defineScene`, `useSystem` and the dev layer (scene hot swap).
 *
 * Holds the key `createSystemHandle` stores on its wrapper and the reader of the factory a
 * `defineSystem` plugin was built from. The scene layer calls {@link sceneDev} from
 * `if (__GWEN_DEV__)` branches only. The default does nothing. The dev layer fills the slot with
 * `fillSceneDev` when `installDev` runs.
 *
 * @module
 */

import type { GwenScope } from "../../context/scope.js";
import type { ScopeEngine } from "../../context/scope.js";
import type { GwenPlugin } from "../../engine/engine-types.js";
import { HOT_FACTORY } from "../../system/runtime/dev-seam.js";
import type { DiscoverablePlugin } from "../../system/runtime/define-system.js";

/** Key of the `SystemHandle` on the wrapper `createSystemHandle` built. */
export const HOT_HANDLE: unique symbol = Symbol("gwen.hot.handle");

/** A `defineSystem` factory, as a scene diff stores it. */
export type SceneSystemFactory = (...args: unknown[]) => DiscoverablePlugin;

function isSceneSystemFactory(value: unknown): value is SceneSystemFactory {
  return typeof value === "function";
}

/** A plugin that may carry the factory it was built from under {@link HOT_FACTORY}. */
interface MaybeHotFactory {
  readonly [HOT_FACTORY]?: unknown;
}

/** Factory a `defineSystem` plugin was built from. Undefined for any other plugin. */
export function factoryOf(plugin: GwenPlugin & MaybeHotFactory): SceneSystemFactory | undefined {
  const value = plugin[HOT_FACTORY];
  return isSceneSystemFactory(value) ? value : undefined;
}

/** What the scene layer asks of the dev side. */
export interface SceneDev {
  /** Remember the scope `_withSceneContext` opened for `factory`. */
  rememberScope(factory: object, scope: GwenScope): void;
  /** Remember that `engine` ran `factory`. One disposable drops the engine at `stop()`. */
  rememberEngine(factory: object, engine: ScopeEngine): void;
}

const idle: SceneDev = {
  rememberScope: () => {},
  rememberEngine: () => {},
};

let current: SceneDev = idle;

/** The dev side now in place. */
export function sceneDev(): SceneDev {
  return current;
}

/** Put the dev side in place. `installDev` calls it. */
export function fillSceneDev(next: SceneDev): void {
  current = next;
}
