/**
 * Composable that returns the handle of a pool definition: the object that
 * acquires, releases and reports stats.
 *
 * It works in any engine context: `defineScene()`, `defineSystem()`,
 * `defineActor()`, `definePlugin()` setup, or `engine.run()`. Inside a scene
 * factory (the active scope is a scene scope) it also registers the underlying
 * actor plugin and the pool plugin via the `scene:registrar` service, so that
 * `pool.acquire()` works as soon as `onEnter` fires. A pool with no `scope`
 * option is destroyed (`pool.destroyAll()`) when the scene emits
 * `scene:beforeLeave`. It is also destroyed when the scope that asked for it last is disposed. A pool defined with `scope: "global"` or a custom scope
 * is not: it survives scene changes and follows its own scope. In any other
 * context the composable registers nothing, even after a scene factory has run
 * on the same engine.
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
 * });
 * ```
 */
import { useEngine } from "../../../engine/engine-local";
import { GwenScope } from "../../../context/scope.js";
import { isOwnLeave } from "../../../context/scope-own.js";
import { emitHookFailure } from "../../../hooks/report-rejected-hook.js";
import { SCENE_REGISTRAR_KEY } from "../scene-registrar-key.js";
import { actorPluginOf, poolOwners } from "./define-actor-pool";
import { poolHandleFor } from "./pool-engines";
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
  if (registrar !== undefined && scope?.meta.type === "scene") {
    // Register actor and pool plugins with the active scene.
    registrar.register(actorPluginOf(definition));
    registrar.register(definition.plugin);

    // Auto-destroy an unscoped pool when the scene leaves. A `"global"` or
    // custom-scope pool outlives scenes: its own scope owns its lifecycle.
    if (pool.scope === undefined) {
      // A guarded scene hook would isolate the scene: the error goes on the bus with no target.
      scope.hook("scene:beforeLeave", (leaving) => {
        // An overlay that leaves is not this scene leaving.
        if (!isOwnLeave(scope, leaving)) return;
        try {
          pool.destroyAll();
        } catch (error) {
          emitHookFailure(engine, `pool:${pool.actorName}`, "scene:beforeLeave", error);
        }
      });
    }
  }

  // An unscoped pool belongs to the last scope that asked for it: that scope destroys it when it
  // is disposed. An earlier asker's disposal leaves it alone.
  if (scope !== null && pool.scope === undefined && poolOwners.get(pool) !== scope) {
    poolOwners.set(pool, scope);
    scope.onCleanup(() => {
      if (poolOwners.get(pool) !== scope) return;
      poolOwners.delete(pool);
      try {
        pool.destroyAll();
      } catch (error) {
        emitHookFailure(engine, `pool:${pool.actorName}`, "scope:dispose", error);
      }
    });
  }

  return pool;
}
