/**
 * @file The entities a keepAlive scene owns: recorded when they spawn, dormant while it sleeps.
 *
 * The owner of an entity is the scene of the scope current at its spawn. After an `await` in
 * `onEnter` no scope is current: the scene being entered owns it. Every handler runs under the
 * frame slot, so a handler of a scene is told by a depth ({@link sceneHandlers}), and under the
 * slot only that counts: a plugin, a global system or a scene-less actor keeps its entities awake.
 * An entity with no component row cannot be dormant. The spawn listener lives while a watched
 * scene does: it costs an allocation per spawn, so a game without keepAlive pays none.
 */

import type { EntityId } from "@gwenjs/schema";
import { engineKey, GwenScope } from "../../context/scope.js";
import { frameSlotScope, ownerOfBorn, sceneHandlers } from "../../context/scope-halt.js";
import type { requireEngine } from "../../engine/context";
import { createEngineLocal } from "../../engine/engine-local.js";
import { entityGeneration, entityIndex } from "../../types/entity.js";
import { KEEPALIVE } from "./scene-flags";

type SceneEngine = ReturnType<typeof requireEngine>;

/** What one engine keeps while a keepAlive scene lives. */
interface Dormancy {
  readonly byEntity: Map<EntityId, Owned>;
  /** The scene scope whose `onEnter` runs now, or null. */
  entering: GwenScope | null;
  /** Watched scenes alive: the spawn and destroy listeners stay while it is above zero. */
  live: number;
  readonly off: (() => void)[];
}

/** The entities one scene owns: all of them, and the ones its last sleep set dormant. */
interface Owned {
  readonly all: Set<EntityId>;
  slept: ReadonlySet<EntityId>;
  readonly state: Dormancy;
}

const states = /* @__PURE__ */ createEngineLocal<Dormancy>(() => ({
  byEntity: new Map(),
  entering: null,
  live: 0,
  off: [],
}));

/** The watched scenes (keepAlive scene scopes) and what they own. */
const watched = new WeakMap<GwenScope, Owned>();

/** No entity: what a scene that owns none (or none to move) names. */
const NO_ENTITIES: ReadonlySet<EntityId> = new Set();

/** Handlers of a keepAlive scene (or of a scope it owns) that run now, per real engine. */
const inScene = new WeakMap<object, { depth: number }>();

function inSceneOf(real: object): { depth: number } {
  let counter = inScene.get(real);
  if (counter === undefined) inScene.set(real, (counter = { depth: 0 }));
  return counter;
}

if (KEEPALIVE) {
  sceneHandlers.wrap = (scope, call) => {
    // Only a keepAlive scene records entities: the handlers of any other scene stay unwrapped.
    if (!watched.has(scope.meta.type === "scene" ? scope : (scope.owner ?? scope))) return call;
    const counter = inSceneOf(engineKey(scope.engine));
    return function sceneCall(a: unknown, b: unknown, c: unknown, d: unknown): unknown {
      counter.depth++;
      try {
        return arguments.length > 4
          ? Function.prototype.apply.call(call, undefined, arguments)
          : call(a, b, c, d);
      } finally {
        counter.depth--;
      }
    };
  };
}

/** Listen to the spawns and destroys of `engine`: the first watched scene of it calls this. */
function listen(engine: SceneEngine, state: Dormancy): void {
  const real = engineKey(engine);
  const counter = inSceneOf(real);
  state.off.push(
    engine.hooks.hook("entity:spawn", (id) => {
      const ambient = GwenScope.current();
      const here = ambient !== null && engineKey(ambient.engine) === real ? ambient : null;
      // Under the frame slot a handler that is not a scene's (a plugin, a global system, a
      // scene-less actor) has the only awake scene current: its entities stay awake.
      if (here !== null && counter.depth === 0 && here === frameSlotScope(real)) return;
      const owner = here === null ? state.entering : ownerOfBorn(real, here);
      const owned = owner === null ? undefined : watched.get(owner);
      if (owned === undefined) return;
      owned.all.add(id);
      state.byEntity.set(id, owned);
    }),
    engine.hooks.hook("entity:destroy", (id) => {
      state.byEntity.get(id)?.all.delete(id);
      state.byEntity.delete(id);
    }),
  );
}

/**
 * Record the entities `scene` (a keepAlive scene scope just born) owns. Call before its factory
 * runs. The engine listens to spawns while one watched scene lives, and not after.
 */
export function watchEntities(engine: SceneEngine, scene: GwenScope): void {
  const state = states.get(engine);
  watched.set(scene, { all: new Set(), slept: NO_ENTITIES, state });
  if (state.live++ === 0) listen(engine, state);
}

/** `scene` is destroyed: forget what it owns. The last one watched takes the listeners off. */
export function unwatchEntities(scene: GwenScope): void {
  const owned = watched.get(scene);
  if (owned === undefined) return;
  watched.delete(scene);
  const state = owned.state;
  for (const id of owned.all) state.byEntity.delete(id);
  if (--state.live > 0) return;
  for (const off of state.off.splice(0)) off();
}

/** `scene` runs its `onEnter` now, or no longer does: an entity spawned with no scope current is its. */
export function setEntering(scene: GwenScope, entering: boolean): void {
  const owned = watched.get(scene);
  if (owned !== undefined) owned.state.entering = entering ? scene : null;
}

/**
 * Set dormant the live entities `scene` owns that are not dormant already (a released pool slot
 * is). Returns them: the wake lifts exactly these.
 */
export function sleepEntities(engine: SceneEngine, scene: GwenScope): ReadonlySet<EntityId> {
  const owned = watched.get(scene);
  const bridge = engine.tryInject("wasm:bridge");
  if (owned === undefined || bridge === undefined) return NO_ENTITIES;
  const slept = new Set<EntityId>();
  for (const id of owned.all) {
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    if (bridge.isEntityDormant(index, generation)) continue;
    if (bridge.setEntityDormant(index, generation, true)) slept.add(id);
  }
  owned.slept = slept;
  return slept;
}

/**
 * Wake the entities the last sleep of `scene` set dormant, and return the ones still alive. A
 * sleeping scene that is released wakes them too: nothing else would.
 */
export function wakeEntities(engine: SceneEngine, scene: GwenScope): ReadonlySet<EntityId> {
  const owned = watched.get(scene);
  const bridge = engine.tryInject("wasm:bridge");
  if (owned === undefined || bridge === undefined) return NO_ENTITIES;
  const woke = new Set<EntityId>();
  for (const id of owned.slept) {
    if (bridge.setEntityDormant(entityIndex(id), entityGeneration(id), false)) woke.add(id);
  }
  owned.slept = NO_ENTITIES;
  return woke;
}
