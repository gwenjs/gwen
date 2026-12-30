import type { EntityId } from "../../../engine/engine-api";
import { engineContext, GwenContextError, GwenContextErrorCodes } from "../../../engine/context.js";
import { popEngine, pushEngine, unwrapEngine } from "../../../engine/engine-local";
import type { ScopeEngine } from "../../../context/scope";
import type { GwenPlugin } from "../../../engine/engine-types";
import type { GwenEngineBase, SpawnPlace } from "@gwenjs/schema";
import { ownedPluginName } from "../../../internal/unchecked.js";
import { ActorErrorCodes } from "../../../errors.generated";
import { GwenActorError } from "../../../core/error-classes/actor";
import type { ActorDefinition } from "../types";
import { assertNotInSceneFactory } from "../../../context/scene-factory-mark.js";
import { bindOwners } from "./pool-owners";
import type { ActorPool, ActorPoolDefinition, PoolOptions, PoolStats } from "./types";

/** The pool of one engine: its slots, counters, row writer and hooks. @internal */
export interface PoolRuntime<Props, PublicAPI> {
  readonly handle: ActorPool<Props, PublicAPI>;
  setup(engine: GwenEngineBase): void;
  teardown(): void;
}

/**
 * The calls of a handle run with its engine current, so the actor plugin and its instance table
 * resolve this engine even when another engine is current or none is.
 * @internal
 */
export function bindToEngine<Props, PublicAPI>(
  pool: ActorPool<Props, PublicAPI>,
  engineOf: () => ScopeEngine | null,
): ActorPool<Props, PublicAPI> {
  type AcquireAny = (a?: unknown, b?: SpawnPlace) => EntityId;
  const acquire = pool.acquire as AcquireAny; // boundary: the rest tuple of acquire is chosen by a conditional type on Props, which a generic function cannot build
  const owners = bindOwners("ActorPool.acquire");
  function acquireOwn(a?: unknown, b?: SpawnPlace): EntityId {
    assertNotInSceneFactory("ActorPool.acquire");
    // No owner is live: an acquire would create an actor nobody releases.
    owners.assertLive();
    const engine = engineOf();
    // Not installed: acquire() throws its own errors, in its own order.
    if (engine === null || engineContext.tryUse() === unwrapEngine(engine)) return acquire(a, b);
    const previous = pushEngine(engine);
    try {
      return acquire(a, b);
    } finally {
      popEngine(engine, previous);
    }
  }
  function destroyAllOwn(): void {
    const engine = engineOf();
    if (engine === null || engineContext.tryUse() === unwrapEngine(engine)) {
      pool.destroyAll();
      return;
    }
    const previous = pushEngine(engine);
    try {
      pool.destroyAll();
    } finally {
      popEngine(engine, previous);
    }
  }
  const bound: ActorPool<Props, PublicAPI> = {
    ...pool,
    acquire: acquireOwn as ActorPool<Props, PublicAPI>["acquire"], // boundary: the rest tuple of acquire is chosen by a conditional type on Props, which a generic function cannot build
    destroyAll: destroyAllOwn,
  };
  owners.register(bound);
  return bound;
}

/** The plugin of a pool. A dev build marks it with what empties its pool of an engine. @internal */
export interface PoolPlugin extends GwenPlugin {
  _destroyActors?: (engine: object) => void;
}

/** Destroy every actor of the pool `plugin` serves on `engine`, for a hot swap. @internal */
export function destroyPoolOf(plugin: PoolPlugin, engine: object): void {
  plugin._destroyActors?.(engine);
}

/** The runtime of a pool definition on an engine, made on first use. */
const poolRuntimes = new WeakMap<object, (engine: object) => PoolRuntime<unknown, unknown>>();

/**
 * The handle of `definition` on `engine`: one pool per engine. The runtime is made on first use,
 * so a scene factory gets its handle before the pool plugin is installed.
 * @internal
 */
export function poolHandleFor<Props, PublicAPI>(
  definition: ActorPoolDefinition<Props, PublicAPI>,
  engine: object,
): ActorPool<Props, PublicAPI> {
  const runtimeOf = poolRuntimes.get(definition);
  if (!runtimeOf) return definition._pool;
  return runtimeOf(engine).handle as ActorPool<Props, PublicAPI>; // boundary: the runtime table erases Props and PublicAPI; it is keyed by this definition
}

/**
 * Builds the definition of a pool: the plugin installs one runtime per engine, and `_pool` is a
 * facade that calls the runtime of the current engine, else of the only installed one.
 * @internal
 */
export function createPoolDefinition<Props, PublicAPI>(
  actor: ActorDefinition<Props, PublicAPI>,
  options: PoolOptions,
  makeRuntime: (
    actor: ActorDefinition<Props, PublicAPI>,
    options: PoolOptions,
  ) => PoolRuntime<Props, PublicAPI>,
): ActorPoolDefinition<Props, PublicAPI> {
  const actorName = actor.__actorName__;
  const runtimes = new WeakMap<object, PoolRuntime<Props, PublicAPI>>();
  const installed = new Set<object>();

  function runtimeOf(engine: object): PoolRuntime<Props, PublicAPI> {
    const real = unwrapEngine(engine);
    let runtime = runtimes.get(real);
    if (!runtime) {
      runtime = makeRuntime(actor, options);
      runtimes.set(real, runtime);
    }
    return runtime;
  }

  function resolve(): ActorPool<Props, PublicAPI> {
    const current = engineContext.tryUse();
    if (current) return runtimeOf(current).handle;
    if (installed.size > 1) {
      throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT, "pool.acquire", {
        hint: __GWEN_DEV__
          ? "A pool installed on several engines was used with no engine current: use the handle useActorPool() returned on that engine."
          : undefined,
      });
    }
    for (const only of installed) return runtimeOf(only).handle;
    throw new GwenActorError(
      ActorErrorCodes.PLUGIN_NOT_READY,
      "acquire() or release() was called before the pool plugin was installed.",
      {
        composable: "pool.acquire",
        hint: __GWEN_DEV__
          ? "await engine.use(Pool.plugin) after engine.use(Actor.plugin)."
          : undefined,
      },
    );
  }

  const plugin: PoolPlugin = {
    name: `pool:${actorName}`,
    requires: { plugins: [ownedPluginName(actor._plugin)] },
    teardown(): void {
      // Core runs teardown with the engine of the plugin current.
      const current = engineContext.tryUse();
      if (!current) return;
      const real = unwrapEngine(current);
      installed.delete(real);
      runtimes.get(real)?.teardown();
    },
    setup(engine: GwenEngineBase): void {
      installed.add(unwrapEngine(engine));
      runtimeOf(engine).setup(engine);
    },
  };

  if (__GWEN_DEV__) plugin._destroyActors = (engine) => runtimeOf(engine).handle.destroyAll();

  type AcquireAny = (a?: unknown, b?: SpawnPlace) => EntityId;
  const acquireAny: AcquireAny = (a, b) => (resolve().acquire as AcquireAny)(a, b); // boundary: the same rest tuple, read through the runtime of the current engine
  const facade: ActorPool<Props, PublicAPI> = {
    actorName,
    acquire: acquireAny as ActorPool<Props, PublicAPI>["acquire"], // boundary: the rest tuple of acquire is chosen by a conditional type on Props, which a generic function cannot build
    release: (id) => resolve().release(id),
    destroyAll: () => resolve().destroyAll(),
    stats: (): PoolStats => resolve().stats(),
    get hooks() {
      return resolve().hooks;
    },
    scope: options.scope,
  };
  const definition: ActorPoolDefinition<Props, PublicAPI> = { plugin, actorName, _pool: facade };
  poolRuntimes.set(definition, runtimeOf as (engine: object) => PoolRuntime<unknown, unknown>); // boundary: the runtime table erases Props and PublicAPI
  return definition;
}
