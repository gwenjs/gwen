/**
 * Composable that returns the handle of a pool definition: the object that
 * acquires, releases and reports stats.
 *
 * It works in any engine context: `defineScene()`, `defineSystem()`,
 * `defineActor()`, `definePlugin()` setup, or `engine.run()`. Inside a scene
 * factory (the active scope is a scene scope) it also registers the underlying
 * actor plugin and the pool plugin via the `scene:registrar` service, so that
 * `pool.acquire()` works as soon as `onEnter` fires. In any context other than a scene
 * factory it registers nothing, even after a scene factory has run on the same engine.
 *
 * Every scope that asks for a pool with no `scope` option owns it, but the actors of that pool. When
 * an owner leaves or is disposed and no owner is left to keep the pool, `pool.destroyAll()` runs: the
 * actors of a level end with it, also when the next level asks for the same pool. It runs after the
 * last `onExit` and before the systems are removed: in `onExit`, its actors are alive. A scene not
 * entered yet or ending keeps nothing, nor does what it owns; a plugin and a sleeping kept scene
 * keep the pool. What outlived its scene keeps it too, except when a level leaves. Acquire in
 * `onEnter`: an actor acquired in `onPreload` ends with the level still playing.
 * `acquire()` throws `CORE:ACTOR_SPAWN_AFTER_SCOPE_END` while no owner is live. A pool defined with
 * `scope: "global"` or a custom scope survives scene changes and follows its own scope.
 *
 * Pools must **only** be used through the handle returned by this composable —
 * the `defineActorPool` value has no `acquire()`.
 *
 * @param definition - The value returned by `defineActorPool()`.
 * @returns The pool handle, ready to be passed to systems or actors via props.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` naming `useActorPool`
 *   when no engine is current.
 *
 * @example
 * ```ts
 * export const GameScene = defineScene('game', () => {
 *   const enemyPool = useActorPool(EnemyPool);
 *   useSystem(SpawnSystem(enemyPool));
 *   onExit(() => save(enemyPool.stats().active));
 * });
 * ```
 */
import { useEngine } from "../../../engine/engine-local";
import { GwenScope } from "../../../context/scope.js";
import { emitHookFailure } from "../../../hooks/report-rejected-hook.js";
import { SCENE_REGISTRAR_KEY } from "../scene-registrar-key.js";
import { actorPluginOf } from "./define-actor-pool";
import { poolHandleFor } from "./pool-engines";
import { poolOwnersOf, selfReleases } from "./pool-owners";
import { _actorCtx, _poolOf } from "../actor-context";
import type { ActorPool, ActorPoolDefinition } from "./types";

export function useActorPool<Props, PublicAPI>(
  definition: ActorPoolDefinition<Props, PublicAPI>,
): ActorPool<Props, PublicAPI> {
  const engine = useEngine("useActorPool");

  // `scene:registrar` stays provided on the engine after a scene factory ran,
  // so only an active scene scope means "inside a scene factory".
  const registrar = engine.tryInject(SCENE_REGISTRAR_KEY);
  const scope = GwenScope.current();
  // One pool per engine: the handle of this engine.
  const pool = poolHandleFor(definition, engine);
  const owners = poolOwnersOf(pool);
  const destroy = (source: string): void => {
    try {
      pool.destroyAll();
    } catch (error) {
      emitHookFailure(engine, `pool:${pool.actorName}`, source, error);
    }
  };
  // An unscoped pool belongs to every scope that asked for it. It is destroyed when an owner goes
  // and none left keeps it: see `pool-owners`.
  const release = (owner: GwenScope, source: string): void => {
    if (owners === null || !owners.remove(owner)) return;
    destroy(source);
    // An `onDestroy` run later in the same leave may acquire again: empty once more at its end.
    const scene = owner.meta.type === "scene" ? owner : owner.owner;
    if (scene?._play === "leaving") {
      scene.onCleanup(() => {
        if (owners.idle()) destroy(source);
      });
    }
  };
  if (registrar !== undefined && scope?.meta.type === "scene") {
    // Register actor and pool plugins with the active scene.
    registrar.register(actorPluginOf(definition));
    registrar.register(definition.plugin);
  }

  // An actor of this pool is no owner of it: one that ends must not end the others.
  const actor = _actorCtx.get()?.instance;
  const pooled = actor === undefined ? undefined : _poolOf.get(actor);
  const own = pooled !== undefined && pooled === selfReleases.get(pool);

  // A `"global"` or custom-scope pool outlives scenes: its own scope owns its lifecycle.
  if (scope !== null && owners !== null && pool.scope === undefined && !own && owners.add(scope)) {
    scope.onCleanup(() => release(scope, "scope:dispose"));
    if (scope.meta.type === "scene") {
      (scope._atLeave ??= []).push(() => release(scope, "scene:leave"));
    }
  }

  return pool;
}
