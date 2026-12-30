/**
 * @file Swap a scene on every engine started with `startScenes`.
 *
 * Dev only. The swap goes through the scene runtime of each engine. A production build applies
 * with count 0 because no engine holds a scene.
 *
 * @module
 */

import type { ActorDefinition } from "../actor/runtime/types.js";
import type { GwenPlugin } from "../engine/engine-types.js";
import { actorOwnerOf } from "./actor-installs.js";
import { fileClaim, hotReplaceActor, sameActor } from "./hot-replace-actor.js";
import { destroyPoolOf } from "../actor/runtime/pool/pool-engines.js";
import { emitHookFailure } from "../hooks/report-rejected-hook.js";
import { settle } from "./frame.js";
import { planCascade } from "./plugin-cascade.js";
import { pluginHostOf } from "./plugin-host.js";
import { askAgain } from "./pool-names.js";
import {
  sceneEnginesHolding,
  sceneEnginesStopping,
  sceneInstancesOf,
  sceneRuntimeOf,
} from "../scene/runtime/scene-hot.js";
import type { SceneFactory } from "../scene/runtime/define-scene.js";
import type { Navigation } from "../scene/runtime/scene-navigator.js";
import type { SceneInstance } from "../scene/runtime/scene-instances.js";
import type { GwenHotReport } from "./types.js";

/** An engine the scene runtime holds. */
type HeldEngine = Navigation["engine"];

function applied(name: string, count: number, failed: number): GwenHotReport {
  return { status: "applied", kind: "scene", name, count, ...(failed > 0 ? { failed } : {}) };
}

function reload(
  name: string,
  reason: "engine-not-running" | "scene-set-changed" | "plugin-in-use",
  detail?: string,
): GwenHotReport {
  if (detail === undefined) return { status: "reload", kind: "scene", name, reason };
  return { status: "reload", kind: "scene", name, reason, detail };
}

/** The actor definitions behind `plugins`, by actor name. */
function actorsOf(plugins: readonly GwenPlugin[]): Map<string, ActorDefinition<unknown, unknown>> {
  const found = new Map<string, ActorDefinition<unknown, unknown>>();
  for (const plugin of plugins) {
    const definition = actorOwnerOf(plugin);
    if (definition !== undefined) found.set(definition.__actorName__, definition);
  }
  return found;
}

/**
 * A pool the new code defines again installs under the name the old one holds: the old one is
 * destroyed with its actors and removed, and the new scene installs its own.
 */
async function dropPools(
  engine: HeldEngine,
  old: readonly GwenPlugin[],
  built: SceneInstance,
): Promise<void> {
  const held = new Map(old.map((plugin) => [plugin.name, plugin]));
  for (const plugin of built.actorPlugins) {
    const before = held.get(plugin.name);
    if (before === undefined || before === plugin || actorOwnerOf(plugin) !== undefined) continue;
    // Only the old one. Another live scene saved with it may have put the new pool already.
    if (pluginHostOf(engine)?.named(plugin.name) !== before) continue;
    try {
      // Another live scene that holds it kept its actors through the leave: nothing else frees them.
      destroyPoolOf(before, engine);
    } catch (error) {
      emitHookFailure(engine, plugin.name, "hot-replace", error);
    }
    await engine.unuse(plugin.name);
  }
}

/**
 * An actor the new code defines under an installed name takes over the instances of the old one.
 * Runs once the new factory ran and before the new scene enters: `onEnter` can spawn it then.
 * @returns true when an instance failed to respawn.
 */
async function swapActors(old: readonly GwenPlugin[], built: SceneInstance): Promise<boolean> {
  const before = actorsOf(old);
  let broken = false;
  // An actor the new factory still uses is not taken.
  const used = new Set((built.actors ?? []).map(actorOwnerOf));
  const paired = new Set<string>();
  for (const plugin of built.actorPlugins) {
    const definition = actorOwnerOf(plugin);
    if (definition === undefined || paired.has(definition.__actorName__)) continue;
    const previous = before.get(definition.__actorName__);
    // Linked: swapped already, and `definition` may hold older code than the engine runs.
    if (previous === undefined || sameActor(previous, definition) || used.has(previous)) continue;
    // A second actor is not taken over: the `use()` of it is refused.
    if (fileClaim(previous, definition) === "second") continue;
    paired.add(definition.__actorName__);
    const report = await hotReplaceActor(previous, definition);
    if (report.status === "applied" && report.failed !== undefined) broken = true;
  }
  return broken;
}

/**
 * The plugin a swap of scene `name` would fail to unuse: an installed plugin of its live instances
 * that a plugin outside them still requires. Found before anything is left. Undefined when none.
 */
function blockerOf(engine: HeldEngine, name: string): string | undefined {
  const host = pluginHostOf(engine);
  if (host === undefined) return undefined;
  const owned = new Set<string>();
  for (const instance of sceneInstancesOf(engine, name)) {
    for (const installed of instance.installed) owned.add(installed);
  }
  for (const installed of [...owned].reverse()) {
    const plan = planCascade(engine, host, installed);
    const dependents = [...plan.members.map((member) => member.name), ...plan.blockers];
    if (dependents.some((dependent) => !owned.has(dependent))) return installed;
  }
  return undefined;
}

/**
 * Swap `next` on each engine started with `startScenes`, through its scene runtime.
 * An engine whose instances hold a plugin another plugin requires is not touched: the first one
 * reports `plugin-in-use`. A rejection (a throwing `next`), or an inline actor that failed to
 * respawn, counts as failed: it is already on the error bus and the other engines are still swapped.
 * @returns the engines that now run `next` and those that failed, or the reload that stops the swap.
 */
async function swapInRuntime(
  engines: readonly HeldEngine[],
  next: SceneFactory,
): Promise<{ readonly count: number; readonly failed: number; readonly report?: GwenHotReport }> {
  const name = next.sceneName;
  let count = 0;
  let failed = 0;
  for (const engine of engines) {
    const blocker = blockerOf(engine, name);
    if (blocker !== undefined) {
      return { count, failed, report: reload(name, "plugin-in-use", blocker) };
    }
    const old = sceneInstancesOf(engine, name).flatMap((each) => each.actorPlugins);
    let actorFailed = false;
    try {
      const rebuilt = await sceneRuntimeOf(engine).hotReplace(next, async (built) => {
        actorFailed = await swapActors(old, built);
        await dropPools(engine, old, built);
      });
      if (actorFailed) failed += 1;
      else if (rebuilt > 0) count += 1;
    } catch {
      // Reported once by the scene runtime. The engine keeps no instance until the next save.
      failed += 1;
    }
    // A plugin refused while this scene held the old code gets its own now.
    if (__GWEN_DEV__) {
      if (await settle(engine)) await askAgain(engine);
    }
  }
  return { count, failed };
}

/**
 * Replace `prev` with `next` on every engine started with `startScenes` that holds `prev`.
 *
 * Each engine leaves and destroys the old instance, builds the new one and enters it fresh. An
 * actor the new factory reaches by `useActor`, a pool or `deps`, under an installed name, is
 * swapped through `hotReplaceActor`. A pool it defines again replaces the installed one and destroys
 * its actors: another live scene on the old pool cannot acquire until it is swapped too. `count` is
 * the number of engines swapped, `failed` the number where the new code threw.
 *
 * A renamed scene reloads with `scene-set-changed`. A throwing `next` rejects, is reported once
 * on `scene:error`, and the next good save recovers. An `onCleanup` of the old scope that throws
 * does not stop the swap. A scene no engine holds, a scene run by hand, and a production build
 * apply with count 0.
 *
 * @param prev - The factory `defineScene` returned before the edit.
 * @param next - The factory `defineScene` returned after the edit.
 * @returns `applied` with the engines now running `next` and those that failed, or `reload`.
 * @internal
 */
export async function hotReplaceScene(
  prev: SceneFactory,
  next: SceneFactory,
): Promise<GwenHotReport> {
  const name = prev.sceneName;
  if (next.sceneName !== name) return reload(name, "scene-set-changed", next.sceneName);
  if (sceneEnginesStopping(name).length > 0) return reload(name, "engine-not-running");
  const swapped = await swapInRuntime(sceneEnginesHolding(name), next);
  return swapped.report ?? applied(name, swapped.count, swapped.failed);
}
