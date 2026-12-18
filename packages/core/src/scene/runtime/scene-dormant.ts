/**
 * @file The entities a keepAlive scene owns: recorded when they spawn, dormant while it sleeps.
 *
 * The owner of an entity is the scene of the scope current at its spawn. After an `await` in
 * `onEnter` no scope is current: the scene being entered owns it. A handler of a system no scene
 * owns runs under the frame slot too, so it is told apart by a depth ({@link globalHandlers}):
 * its entities stay awake. An entity with no component row cannot be dormant.
 */

import type { EntityId } from "@gwenjs/schema";
import { engineKey, GwenScope } from "../../context/scope.js";
import { globalHandlers, ownerOfBorn } from "../../context/scope-halt.js";
import type { requireEngine } from "../../engine/context";
import { createEngineLocal } from "../../engine/engine-local.js";
import { entityGeneration, entityIndex } from "../../types/entity.js";
import { KEEPALIVE } from "./scene-flags";

type SceneEngine = ReturnType<typeof requireEngine>;

/** The entities one scene owns: all of them, and the ones its last sleep set dormant. */
interface Owned {
  readonly all: Set<EntityId>;
  slept: ReadonlySet<EntityId>;
}

/** The watched scenes of one engine, and what its spawn hook needs. */
interface Dormancy {
  readonly owned: WeakMap<GwenScope, Owned>;
  readonly byEntity: Map<EntityId, Owned>;
  /** The scene scope whose `onEnter` runs now, or null. */
  entering: GwenScope | null;
  hooked: boolean;
}

const states = createEngineLocal<Dormancy>(() => ({
  owned: new WeakMap(),
  byEntity: new Map(),
  entering: null,
  hooked: false,
}));

/** No entity: what a scene that owns none (or none to move) names. */
const NO_ENTITIES: ReadonlySet<EntityId> = new Set();

/** Handlers of systems no scene owns that run now, per real engine. */
const unowned = new WeakMap<object, { depth: number }>();

function unownedOf(real: object): { depth: number } {
  let counter = unowned.get(real);
  if (counter === undefined) unowned.set(real, (counter = { depth: 0 }));
  return counter;
}

if (KEEPALIVE) {
  globalHandlers.wrap = (real, call) => {
    const counter = unownedOf(real);
    return function ownerless(a: unknown, b: unknown, c: unknown, d: unknown): unknown {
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

/** Record the entities `scene` (a keepAlive scene scope just born) owns. Call before its factory runs. */
export function watchEntities(engine: SceneEngine, scene: GwenScope): void {
  const state = states.get(engine);
  state.owned.set(scene, { all: new Set(), slept: NO_ENTITIES });
  if (state.hooked) return;
  state.hooked = true;
  const real = engineKey(engine);
  const counter = unownedOf(real);
  engine.hooks.hook("entity:spawn", (id) => {
    if (counter.depth > 0) return;
    const ambient = GwenScope.current();
    const here = ambient !== null && engineKey(ambient.engine) === real ? ambient : null;
    const owner = here === null ? state.entering : ownerOfBorn(real, here);
    const owned = owner === null ? undefined : state.owned.get(owner);
    if (owned === undefined) return;
    owned.all.add(id);
    state.byEntity.set(id, owned);
  });
  engine.hooks.hook("entity:destroy", (id) => {
    state.byEntity.get(id)?.all.delete(id);
    state.byEntity.delete(id);
  });
}

/** `scene` runs its `onEnter` now (null: it no longer does): an entity spawned with no scope current is its. */
export function setEntering(engine: SceneEngine, scene: GwenScope | null): void {
  states.get(engine).entering = scene;
}

/**
 * Set dormant the live entities `scene` owns that are not dormant already (a released pool slot
 * is). Returns them: the wake lifts exactly these.
 */
export function sleepEntities(engine: SceneEngine, scene: GwenScope): ReadonlySet<EntityId> {
  const owned = states.get(engine).owned.get(scene);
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

/** Wake the entities the last sleep of `scene` set dormant, and return the ones still alive. */
export function wakeEntities(engine: SceneEngine, scene: GwenScope): ReadonlySet<EntityId> {
  const owned = states.get(engine).owned.get(scene);
  const bridge = engine.tryInject("wasm:bridge");
  if (owned === undefined || bridge === undefined) return NO_ENTITIES;
  const woke = new Set<EntityId>();
  for (const id of owned.slept) {
    if (bridge.setEntityDormant(entityIndex(id), entityGeneration(id), false)) woke.add(id);
  }
  owned.slept = NO_ENTITIES;
  return woke;
}
