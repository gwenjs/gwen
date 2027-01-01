/** Dev only: the hot swap of one `defineActor()` definition, installed under `__GWEN_DEV__`. */

import { uncheckedAt } from "@gwenjs/kit";
import type { EntityId } from "../../engine/engine-api";
import type { ActorDefinition, ActorInstance } from "./types";
import { ScopedHookable } from "../../hooks/scoped-hookable";
import { popEngine, pushEngine } from "../../engine/engine-local";
import { GwenScope } from "../../context/scope.js";
import {
  HOT_ACTOR,
  HOT_ACTOR_OWNER,
  type HotActorControl,
  type RespawnResult,
} from "./dev-seam.js";
import { targetFromScopeMeta } from "../../context/error-isolation.js";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";
import { runFactoryEnd, runInActor } from "./run-in-actor";
import { addGainedComponents } from "./prefab-init";
import { _actorScopes, _poolOf } from "./actor-context";
import type { SpawnCore } from "./actor-spawn";
import type { ActorBuckets, ActorTeardown } from "./actor-teardown";

import type { ScopeEngine } from "../../context/scope";

/** Attach the hot-swap control to `definition` and its plugin. */
export function installHotActor<Props, PublicAPI>(
  core: SpawnCore<Props, PublicAPI>,
  definition: ActorDefinition<Props, PublicAPI>,
  despawnChildren: ActorTeardown<PublicAPI>[1],
  pluginName: string,
  _buckets: ActorBuckets<PublicAPI>,
  _engines: Set<ScopeEngine>,
): void {
  Object.defineProperty(core._plugin, HOT_ACTOR_OWNER, { value: definition });
  /**
   * Retire a live instance: release a pooled child, despawn the others,
   * run `onDestroy`, drop its scope.
   * The entity and its components stay. The returned function builds the instance again.
   */
  const retire = (
    engine: ScopeEngine,
    instance: ActorInstance<PublicAPI>,
  ): (() => RespawnResult) => {
    const { entityId } = instance;
    // Not `paused`: a covered or sleeping scene halts the scope, and the new one takes that halt.
    const dormant = instance._scope.pausedOnItsOwn;
    const previous = _actorScopes.get(instance);
    // Child despawn reads the current engine. With two engines and none current it does nothing.
    const previousEngine = pushEngine(engine);
    try {
      // Pooled children are released and the others despawned, as `despawn` does.
      // A child that throws stops nothing: its error goes on the bus, the swap goes on.
      if (instance._children !== undefined && instance._children.size > 0) {
        const failure = despawnChildren(engine, instance, "child despawn threw during hot swap");
        if (failure) emitHookFailure(engine, `actor:${pluginName}`, "hot-replace", failure.error);
      }
      for (let i = 0; i < instance._destroy.length; i++) {
        try {
          uncheckedAt(instance._destroy, i)();
        } catch (e) {
          core._log?.error("onDestroy threw during hot swap", { error: String(e) });
        }
      }
      // A cleanup that throws stops nothing: the swap goes on and the error goes on the bus.
      try {
        instance._scope.dispose();
        previous?.dispose();
      } catch (error) {
        emitHookFailure(engine, `actor:${pluginName}`, "hot-replace", error);
      }
      instance._start = [];
      // Left by a factory that threw.
      instance._factoryEnd = undefined;
      instance._destroy = [];
      instance._enable = [];
      instance._disable = [];
      instance._release = [];
      instance._reset = [];
      instance.api = undefined;
    } finally {
      popEngine(engine, previousEngine);
    }
    return () => {
      // Despawn during the swap drops this instance. Building it again would leave its hooks.
      if (_buckets.get(engine)?.get(entityId) !== instance) return { ok: true };
      const rebuildEngine = pushEngine(engine);
      try {
        instance._scope = new ScopedHookable(engine.hooks);
        if (dormant) instance._scope.pause();
        const meta: { type: "actor"; name: string; entityId: EntityId; id?: string } = {
          type: "actor",
          name: pluginName,
          entityId,
        };
        if (previous !== undefined) meta.id = previous.meta.id;
        // Under the old owner again: a `scene` store read by the factory finds its scene, and what
        // `onStart` spawns is halted with it.
        const owner = previous?.owner;
        const owned = <T>(fn: () => T): T => (owner ? owner.run(fn) : fn());
        const actorScope = owned(() => new GwenScope(engine, meta, null, instance._scope));
        _actorScopes.set(instance, actorScope);
        try {
          // A component the prefab gained is added; one it lost, or one already there, is left as is.
          addGainedComponents(engine, entityId, core.prefab, instance._props, pluginName);
          runInActor({ entityId, instance, engine }, () => {
            actorScope.run(() => {
              const factory = core.factory as (props?: Props) => PublicAPI; // boundary: spawn passes undefined when Props is void, which the generic factory type cannot express
              const props = instance._props as Props; // boundary: the stored props are the ones spawn or acquire passed to this definition
              instance.api = factory(props);
            });
          });
          // A dormant instance too: a later reuse runs no factory.
          runFactoryEnd(instance);
          // A dormant pooled instance was started when it was spawned. One paused by the game was
          // not released: its new body starts.
          if (!dormant || !_poolOf.has(instance)) {
            owned(() => {
              for (let i = 0; i < instance._start.length; i++) uncheckedAt(instance._start, i)();
            });
          }
          instance._start = [];
        } catch (error) {
          // The factory error stays the result: a cleanup that throws here goes on the bus.
          try {
            actorScope.dispose();
          } catch (cleanupError) {
            emitHookFailure(engine, `actor:${pluginName}`, "hot-replace", cleanupError);
          }
          return { ok: false, error, target: targetFromScopeMeta(actorScope.meta) };
        }
        return { ok: true };
      } finally {
        popEngine(engine, rebuildEngine);
      }
    };
  };
  /** Run the current body again on a live instance. The entity and its components stay. */
  const respawn = (engine: ScopeEngine, instance: ActorInstance<PublicAPI>): RespawnResult =>
    retire(engine, instance)();

  const swapListeners = new Set<() => void>();
  // Unsubscribe closes over `cell`. `rehome` points it at the root set, so the drop still works.
  const cell = { set: swapListeners };
  const control: HotActorControl<Props, PublicAPI> = {
    definition,
    own: { plugin: core._plugin, instances: definition._instances },
    root: undefined,
    engines: () => Array.from(_engines),
    ids: (engine) => Array.from(_buckets.get(engine)?.keys() ?? []),
    body: () => ({ factory: core.factory, prefab: core.prefab }),
    retarget(body) {
      core.factory = body.factory;
      core.prefab = body.prefab;
    },
    respawn(engine, id) {
      const instance = _buckets.get(engine)?.get(id);
      return instance === undefined ? { ok: true } : respawn(engine, instance);
    },
    retire(engine, id) {
      const instance = _buckets.get(engine)?.get(id);
      return instance === undefined ? () => ({ ok: true }) : retire(engine, instance);
    },
    listen(drop) {
      cell.set.add(drop);
      return () => {
        cell.set.delete(drop);
      };
    },
    notify() {
      for (const drop of Array.from(cell.set)) drop();
    },
    rehome(target) {
      target.absorb(cell);
    },
    absorb(foreign) {
      if (foreign.set === swapListeners) return;
      for (const drop of foreign.set) swapListeners.add(drop);
      foreign.set = swapListeners;
    },
  };
  Object.defineProperty(definition, HOT_ACTOR, { value: control });
}
