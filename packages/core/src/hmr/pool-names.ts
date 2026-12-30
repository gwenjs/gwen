/**
 * @file Dev only: which builds hold a pool name on an engine. Another definition of the name
 * replaces the held pool once a save replaced every build that asked for it, as for actor names.
 * The actors of the old pool are destroyed.
 *
 * @module
 */

import { destroyPoolOf, type PoolPlugin } from "../actor/runtime/pool/pool-engines.js";
import {
  type Build,
  buildOf,
  type Builds,
  hasUnsaved,
  inBuild,
  recordBuild,
} from "../engine/builds.js";
import type { NameClaim } from "../engine/dev-seam.js";
import { unwrapEngine } from "../engine/engine-local.js";
import type {
  GwenEngineHooksFacet,
  GwenEnginePluginsFacet,
  GwenEngineStatsFacet,
} from "../engine/types/engine.js";
import { emitHookFailure } from "../hooks/report-rejected-hook.js";

/** The engine a `use()` asks: what a swap of a held pool calls on it. */
export type ClaimingEngine = Pick<GwenEnginePluginsFacet, "use" | "unuse"> &
  Pick<GwenEngineHooksFacet, "errors"> &
  Pick<GwenEngineStatsFacet, "frameCount">;

/** By engine, then pool name: the builds that asked for the held pool. */
const holds = new WeakMap<object, Map<string, Builds>>();

/** Destroy the actors of `held`, remove it, then `use()` `plugin` in the build that asked. */
function replace(
  engine: ClaimingEngine,
  held: PoolPlugin,
  plugin: PoolPlugin,
  { keys, uses, replaced }: Build,
): Promise<void> {
  try {
    destroyPoolOf(held, engine);
  } catch (error) {
    emitHookFailure(engine, held.name, "hot-replace", error);
  }
  return unwrapEngine(engine)
    .unuse(held.name)
    .then(() => inBuild(keys, () => engine.use(plugin), uses, replaced));
}

/**
 * Record the build that asks for the pool of `plugin`. `held` is the installed plugin of that name.
 * A held pool stays while one of its builds is not saved, or the factory that runs asks for it too.
 *
 * @returns The install that replaces `held`, or `same` when a scene has nothing to install nor to
 *   say. Else `other`: a first install, a plugin that is no pool, and a `use()` outside a scene.
 */
export function claimPool(
  engine: ClaimingEngine,
  held: PoolPlugin | undefined,
  plugin: PoolPlugin,
): NameClaim {
  if (plugin._destroyActors === undefined) return "other";
  const real = unwrapEngine(engine);
  const names = holds.get(real) ?? new Map<string, Builds>();
  holds.set(real, names);
  // A name nothing holds starts over: an `unuse` or a failed install left builds behind.
  const builds: Builds = (held === undefined ? undefined : names.get(plugin.name)) ?? new Map();
  names.set(plugin.name, builds);
  const build = buildOf(engine);
  if (held !== undefined && held !== plugin) {
    if (held._destroyActors === undefined) return "other";
    const kept = hasUnsaved(engine, builds) || build.uses?.includes(held) === true;
    if (!kept) return replace(engine, held, plugin, build);
    return build.uses === undefined ? "other" : "same";
  }
  recordBuild(engine, builds, build.keys);
  return held === undefined ? "other" : "same";
}
