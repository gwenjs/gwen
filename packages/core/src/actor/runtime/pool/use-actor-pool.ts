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
import { emitHookFailure } from "../../../hooks/report-rejected-hook.js";
import { actorTablesFor } from "../actor-context";
import { actorPluginOf } from "./define-actor-pool";
import type { ActorPool, ActorPoolDefinition } from "./types";

export function useActorPool<Props, PublicAPI>(
  definition: ActorPoolDefinition<Props, PublicAPI>,
): ActorPool<Props, PublicAPI> {
  const engine = useEngine("useActorPool");

  // `scene:registrar` stays provided on the engine after a scene factory ran,
  // so only an active scene scope means "inside a scene factory".
  const registrar = engine.tryInject("scene:registrar");
  const scope = GwenScope.current();
  if (registrar !== undefined && scope?.meta.type === "scene") {
    // Register actor and pool plugins with the active scene.
    registrar.register(actorPluginOf(definition));
    registrar.register(definition.plugin);

    // Auto-destroy an unscoped pool when the scene leaves. A `"global"` or
    // custom-scope pool outlives scenes: its own scope owns its lifecycle.
    if (definition._pool.scope === undefined) {
      // A guarded scene hook would isolate the scene: the error goes on the bus with no target.
      scope.hook("scene:beforeLeave", () => {
        try {
          definition._pool.destroyAll();
        } catch (error) {
          emitHookFailure(engine, `pool:${definition._pool.actorName}`, "scene:beforeLeave", error);
        }
      });
    }
  }

  // An unscoped pool belongs to the last scope that asked for it: that scope destroys it when it
  // is disposed. An earlier asker's disposal leaves it alone.
  const asker = GwenScope.current();
  const pool = definition._pool;
  if (asker !== null && pool.scope === undefined) {
    const owners = actorTablesFor(engine).poolOwners;
    if (owners.get(pool) !== asker) {
      owners.set(pool, asker);
      asker.onCleanup(() => {
        if (owners.get(pool) !== asker) return;
        owners.delete(pool);
        try {
          pool.destroyAll();
        } catch (error) {
          emitHookFailure(engine, `pool:${pool.actorName}`, "scope:dispose", error);
        }
      });
    }
  }

  return definition._pool;
}
