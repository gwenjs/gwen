/**
 * @file Swap a scene in place on every engine that installed it.
 *
 * Dev only. A production build applies with count 0 because no scene records an install.
 * A scene that declares systems or actors is single-engine: the factory runs once, on the
 * first engine, and the scope and plugin objects belong to that run.
 *
 * @module
 */

import { linkSceneHeir } from "../actor/runtime/actor-context.js";
import type { ActorDefinition } from "../actor/runtime/types.js";
import type { GwenScope } from "../context/scope.js";
import { CoreErrorCodes } from "../errors.generated.js";
import { GwenPluginDependencyError } from "../core/error-classes/plugin.js";
import type { GwenPlugin } from "../engine/engine-types.js";
import { unwrapEngine } from "../engine/engine-local.js";
import { emitHookFailure } from "../hooks/report-rejected-hook.js";
import { hotReplaceActor } from "./hot-replace-actor.js";
import { isLive, settle } from "./frame.js";
import { hotReplaceSystem } from "./hot-replace-system.js";
import { registerSceneHandles } from "./scene-handles.js";
import { actorOwnerOf, handleOf, sceneRecordOf } from "./scene-installs.js";
import { factoryOf, type SceneSystemFactory } from "../scene/runtime/dev-seam.js";
import {
  sceneEnginesHolding,
  sceneEnginesStopping,
  sceneInstancesOf,
  sceneRuntimeOf,
} from "../scene/runtime/scene-hot.js";
import { planCascade } from "./plugin-cascade.js";
import { pluginHostOf } from "./plugin-host.js";
import { sceneIsEntered } from "../scene/engine-plugin.js";
import type {
  SceneDefinition,
  SceneFactory,
  SceneRegistry,
} from "../scene/runtime/define-scene.js";
import type { SceneInstance } from "../scene/runtime/scene-instances.js";
import type { SystemHandle } from "../scene/runtime/system-handle.js";
import type { GwenHotReport } from "./types.js";

import type { ScopeEngine } from "../context/scope.js";

const emptyRegistry: SceneRegistry = {
  register() {},
};

interface PlainSlot {
  readonly plugin: GwenPlugin;
  readonly handle: SystemHandle;
  readonly kind: "plain";
}

interface FactorySlot {
  readonly plugin: GwenPlugin;
  readonly factory: SceneSystemFactory;
  readonly handle: SystemHandle;
  readonly kind: "factory";
}

type SystemSlot = PlainSlot | FactorySlot;

interface ActorSlot {
  readonly plugin: GwenPlugin;
  readonly definition: ActorDefinition<unknown, unknown>;
}

function applied(name: string, count: number): GwenHotReport {
  return { status: "applied", kind: "scene", name, count };
}

function reload(
  name: string,
  reason: "engine-not-running" | "scene-set-changed" | "plugin-in-use",
  detail?: string,
): GwenHotReport {
  if (detail === undefined) return { status: "reload", kind: "scene", name, reason };
  return { status: "reload", kind: "scene", name, reason, detail };
}

function isPluginInUse(error: unknown): error is GwenPluginDependencyError {
  return error instanceof GwenPluginDependencyError && error.code === CoreErrorCodes.PLUGIN_IN_USE;
}

function systemSlots(def: SceneDefinition): SystemSlot[] {
  const slots: SystemSlot[] = [];
  for (const plugin of def.systems) {
    const handle = handleOf(plugin);
    if (handle === undefined) continue;
    const factory = factoryOf(plugin);
    if (factory === undefined) {
      slots.push({ plugin, handle, kind: "plain" });
      continue;
    }
    slots.push({ plugin, factory, handle, kind: "factory" });
  }
  return slots;
}

function actorSlots(def: SceneDefinition): ActorSlot[] {
  const slots: ActorSlot[] = [];
  for (const plugin of def.systems) {
    const definition = actorOwnerOf(plugin);
    if (definition === undefined) continue;
    slots.push({ plugin, definition });
  }
  return slots;
}

/** Drop the scope a throwing factory left on `next`, never the one `prev` still uses. */
function dropPartialScope(next: SceneFactory, prev: SceneFactory, engine: ScopeEngine): void {
  const partial = sceneRecordOf(next)?.scope;
  const kept = sceneRecordOf(prev)?.scope;
  if (partial === undefined || partial === kept) return;
  const record = sceneRecordOf(next);
  if (record !== undefined && record.scope === partial) delete record.scope;
  disposeScope(partial, next.sceneName, engine);
}

/** Dispose the scope `prev` held, once. The scope `next` just opened stays. */
function retireScope(prev: SceneFactory, next: SceneFactory, engine: ScopeEngine): void {
  const from = sceneRecordOf(prev);
  if (from === undefined) return;
  const oldScope = from.scope;
  const newScope = sceneRecordOf(next)?.scope;
  if (oldScope === undefined || oldScope === newScope) return;
  delete from.scope;
  // The new scope of the same scene takes over the actors the old scope's handles own.
  if (newScope !== undefined) linkSceneHeir(oldScope, newScope);
  disposeScope(oldScope, prev.sceneName, engine);
}

/** Dispose `scope`. A cleanup that throws stops nothing: its error goes on the bus, the swap goes on. */
function disposeScope(scope: GwenScope, name: string, engine: ScopeEngine): void {
  try {
    scope.dispose();
  } catch (error) {
    emitHookFailure(engine, `scene:${name}`, "hot-replace", error);
  }
}

function moveEngine(prev: SceneFactory, next: SceneFactory, engine: ScopeEngine): void {
  sceneRecordOf(prev)?.engines.delete(engine);
  const to = sceneRecordOf(next);
  if (to === undefined || to.engines.has(engine)) return;
  to.engines.add(engine);
}

function emitSetupFailure(engine: ScopeEngine, name: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  engine.errors.emit({
    level: "error",
    code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: `[${name}] setup threw: ${detail}`,
    source: name,
    error,
    context: { phase: "setup" },
  });
}

/** The inline actors of `instances`, by actor name. */
function actorsOf(
  instances: readonly SceneInstance[],
): Map<string, ActorDefinition<unknown, unknown>> {
  const found = new Map<string, ActorDefinition<unknown, unknown>>();
  for (const instance of instances) {
    for (const plugin of instance.actors ?? []) {
      const definition = actorOwnerOf(plugin);
      if (definition !== undefined) found.set(definition.__actorName__, definition);
    }
  }
  return found;
}

/**
 * An actor the new code defines under an installed name takes over the instances of the old one.
 * Runs once the new factory ran and before the new scene enters: `onEnter` can spawn it then.
 */
async function swapActors(
  before: ReadonlyMap<string, ActorDefinition<unknown, unknown>>,
  built: SceneInstance,
): Promise<void> {
  for (const [actor, definition] of actorsOf([built])) {
    const previous = before.get(actor);
    if (previous !== undefined && previous !== definition) {
      await hotReplaceActor(previous, definition);
    }
  }
}

/**
 * The plugin a swap of scene `name` would fail to unuse: an installed plugin of its live instances
 * that a plugin outside them still requires. Found before anything is left. Undefined when none.
 */
function blockerOf(engine: ScopeEngine, name: string): string | undefined {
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
 * reports `plugin-in-use`, as the old body does. A rejection (a throwing `next`) does not count: the
 * scene runtime already reported it once on the error bus and the other engines are still swapped.
 * @returns the number of engines that now run `next`, or the reload that stops the swap.
 */
async function swapInRuntime(
  engines: readonly ScopeEngine[],
  next: SceneFactory,
): Promise<{ readonly count: number; readonly report?: GwenHotReport }> {
  const name = next.sceneName;
  let count = 0;
  for (const engine of engines) {
    const blocker = blockerOf(engine, name);
    if (blocker !== undefined) return { count, report: reload(name, "plugin-in-use", blocker) };
    const before = actorsOf(sceneInstancesOf(engine, name));
    try {
      const swapped = sceneRuntimeOf(engine).hotReplace(next, (built) => swapActors(before, built));
      if ((await swapped) > 0) count += 1;
    } catch {
      // Reported once by the scene runtime. The engine keeps no instance until the next save.
    }
  }
  return { count };
}

/**
 * The collect pass already subscribed `plugin`. Tear that copy down when the installed
 * plugin is the one that stays.
 */
function dropUnused(plugin: GwenPlugin): void {
  plugin.teardown?.();
}

/**
 * Diff systems and actors of one engine.
 * @returns the handles to bind, or a reload report when `unuse` is rejected.
 */
async function diffScene(
  engine: ScopeEngine,
  prevDef: SceneDefinition,
  nextDef: SceneDefinition,
  active: boolean,
  name: string,
): Promise<
  | { readonly ok: true; readonly handles: readonly SystemHandle[] }
  | { readonly ok: false; readonly report: GwenHotReport }
> {
  const previous = new Map<string, SystemSlot>();
  for (const slot of systemSlots(prevDef)) previous.set(slot.plugin.name, slot);
  const nextSystems = systemSlots(nextDef);
  const nextNames = new Set(nextSystems.map((slot) => slot.plugin.name));
  const handles: SystemHandle[] = [];

  for (const slot of previous.values()) {
    if (nextNames.has(slot.plugin.name)) continue;
    slot.handle.destroy();
    handles.push(slot.handle);
    try {
      await engine.unuse(slot.plugin.name);
    } catch (error: unknown) {
      if (isPluginInUse(error))
        return { ok: false, report: reload(name, "plugin-in-use", slot.plugin.name) };
      throw error;
    }
  }

  for (const slot of nextSystems) {
    const prevSlot = previous.get(slot.plugin.name);
    if (prevSlot === undefined) {
      await engine.use(slot.plugin);
      if (!active) slot.handle._scenePause();
      handles.push(slot.handle);
      continue;
    }
    if (slot.kind === "plain" || prevSlot.kind === "plain") {
      if (slot.kind === "factory") dropUnused(slot.plugin);
      handles.push(prevSlot.handle);
      continue;
    }
    dropUnused(slot.plugin);
    if (prevSlot.factory === slot.factory) {
      handles.push(prevSlot.handle);
      continue;
    }
    await hotReplaceSystem(prevSlot.factory, slot.factory);
    handles.push(prevSlot.handle);
  }

  const previousActors = new Map<string, ActorDefinition<unknown, unknown>>();
  for (const slot of actorSlots(prevDef)) previousActors.set(slot.plugin.name, slot.definition);
  for (const slot of actorSlots(nextDef)) {
    const prevActor = previousActors.get(slot.plugin.name);
    if (prevActor === undefined) {
      await engine.use(slot.plugin);
      continue;
    }
    if (prevActor !== slot.definition) await hotReplaceActor(prevActor, slot.definition);
  }

  const linked = new Set<string>();
  for (const slot of nextSystems) linked.add(slot.plugin.name);
  for (const slot of actorSlots(nextDef)) linked.add(slot.plugin.name);
  const prevPluginNames = new Set(prevDef.systems.map((plugin) => plugin.name));
  for (const plugin of nextDef.systems) {
    if (linked.has(plugin.name) || prevPluginNames.has(plugin.name)) continue;
    await engine.use(plugin);
  }

  return { ok: true, handles };
}

/**
 * Replace `prev` with `next` on every engine that installed `prev`.
 *
 * The active scene is not re-entered. Its entities stay. Hooks and the scene scope are
 * replaced, systems are diffed by name, and an inline actor with an installed name is
 * swapped through `hotReplaceActor`. `count` is the number of engines swapped.
 * A handle that the new factory run captured from useSystem is not the installed one:
 * it keeps no control of the installed system until the next page reload.
 *
 * A renamed scene reloads with `scene-set-changed`. A throwing `next` keeps `prev`
 * and emits `CORE:PLUGIN_RUNTIME_ERROR`. An `onCleanup` of the old scope, or of the scope a
 * throwing `next` leaves, that throws does not stop the swap: it is emitted once with the hook
 * `hot-replace`, source `scene:<name>`. A scene nothing installed, and a production
 * build, apply with count 0.
 *
 * @param prev - The factory `defineScene` returned before the edit.
 * @param next - The factory `defineScene` returned after the edit.
 * @returns `applied` with the number of engines now running `next`, or `reload`.
 * @internal
 */
export async function hotReplaceScene(
  prev: SceneFactory,
  next: SceneFactory,
): Promise<GwenHotReport> {
  const name = prev.sceneName;
  if (next.sceneName !== name) return reload(name, "scene-set-changed", next.sceneName);
  if (sceneEnginesStopping(name).length > 0) return reload(name, "engine-not-running");
  const runtime = sceneEnginesHolding(name);
  const swapped = await swapInRuntime(runtime, next);
  if (swapped.report !== undefined) return swapped.report;
  let count = swapped.count;
  const held = new Set<object>(runtime.map(unwrapEngine));
  const engines = Array.from(sceneRecordOf(prev)?.engines ?? []).filter(
    (engine) => !held.has(unwrapEngine(engine)),
  );
  if (engines.length === 0) return applied(name, count);
  if (!engines.every(isLive)) return reload(name, "engine-not-running");

  const prevDef = prev(emptyRegistry);
  let retiredScope = false;
  for (const engine of engines) {
    // A stop can land while the frame ends.
    if (!(await settle(engine))) return reload(name, "engine-not-running");
    let nextDef: SceneDefinition;
    try {
      nextDef = engine.run(() => next(emptyRegistry));
    } catch (error: unknown) {
      dropPartialScope(next, prev, engine);
      emitSetupFailure(engine, name, error);
      continue;
    }
    const registry = engine.tryInject("scene:hook-registry");
    const active = registry !== undefined && sceneIsEntered(registry, name);
    if (registry !== undefined) registry.unhookScene(name);
    if (!retiredScope) {
      retireScope(prev, next, engine);
      retiredScope = true;
    }
    if (registry !== undefined) registry.hookScene(engine, nextDef);
    const diff = await diffScene(engine, prevDef, nextDef, active, name);
    if (!diff.ok) return diff.report;
    registerSceneHandles(engine, name, [...diff.handles]);
    moveEngine(prev, next, engine);
    count += 1;
  }
  return applied(name, count);
}
