/**
 * The engine a plugin sees, its hook bus and the per-engine value slot, typed
 * without `@gwenjs/core`.
 *
 * `@gwenjs/core`'s `GwenEngine` extends {@link GwenPluginEngine}. Its
 * `Hookable<GwenRuntimeHooks>` matches {@link PluginHookBus}. Core re-exports
 * {@link EngineLocal} from its own entry.
 *
 * @module
 */

import type {
  ComponentDef,
  ComponentDefinition,
  ComponentSchema,
  InferComponent,
} from "./component-types.js";
import type { EngineErrorBus, EngineFrame, EngineMemory } from "./engine-contracts.js";
import type { EntityId } from "./entity.js";
import type { GwenEngineBase, GwenPlugin, HookBusBase } from "./plugin.js";
import type { EntityAccessor, LiveQuery, Query } from "./query-types.js";
import type { GwenRuntimeHookName, GwenRuntimeHooks } from "./runtime-hooks.js";

/**
 * Hook bus of {@link GwenPluginEngine}: {@link HookBusBase} plus `callHook`.
 *
 * `callHook` takes the arguments `GwenRuntimeHooks` declares for the event.
 * The return type is the one `Hookable<GwenRuntimeHooks>` of `@gwenjs/core`
 * already has, so that bus matches this one without an import of `hookable`.
 */
export interface PluginHookBus extends HookBusBase {
  /** Call every listener of a declared hook event, in registration order. */
  callHook<K extends GwenRuntimeHookName>(
    event: K,
    ...args: Parameters<GwenRuntimeHooks[K]>
  ): Promise<unknown> | void;
}

/**
 * Engine members a plugin of this repository calls beyond {@link GwenEngineBase}.
 *
 * Each member keeps the signature of `GwenEngine` in `@gwenjs/core`. `start` and
 * `loadWasmModule` are not here: they stay on core's engine only.
 */
export interface GwenPluginEngine extends GwenEngineBase {
  /** Hook bus. Narrows `GwenEngineBase.hooks` with `callHook`. */
  readonly hooks: PluginHookBus;

  /**
   * Register and initialise a plugin. Installs once per name.
   * Allowed in `idle` and `running` only.
   */
  use(plugin: GwenPlugin): Promise<void>;

  /**
   * Tear down and unregister a plugin by name. Safe to call with unknown names.
   * Allowed in `idle` and `running` only.
   */
  unuse(name: string): Promise<void>;

  /** Stop the engine and release what it holds. */
  stop(): Promise<void>;

  /** Run one frame with `dt` seconds. */
  advance(dt: number): Promise<void>;

  /** Structured error bus. Same object as `inject("errors")`. */
  readonly errors: EngineErrorBus;

  /** Linear-memory views. Same object as `inject("memory")`. */
  readonly memory: EngineMemory;

  /**
   * Display-frame state. One object for the life of the engine.
   * Read a render pose through the `transform:2d` service.
   */
  readonly frame: EngineFrame;

  /** `true` in a debug engine. */
  readonly debug: boolean;

  /** Create an entity and return its id. */
  createEntity(): EntityId;
  /**
   * Destroy an entity. Returns `false` when it was not alive. On the entity of an actor, pooled
   * ones excepted, it runs the actor's `despawn`: `true` when an actor was ended, and the first error of its teardown is
   * thrown once the teardown is done.
   */
  destroyEntity(id: EntityId): boolean;
  /** `true` while `id` names a live entity. */
  isAlive(id: EntityId): boolean;

  addComponent<D extends ComponentDefinition<ComponentSchema>>(
    id: EntityId,
    def: D,
    data: Partial<InferComponent<D>>,
  ): void;
  getComponent<D extends ComponentDefinition<ComponentSchema>>(
    id: EntityId,
    def: D,
  ): Readonly<InferComponent<D>> | undefined;
  hasComponent<D extends ComponentDefinition<ComponentSchema>>(id: EntityId, def: D): boolean;
  removeComponent<D extends ComponentDefinition<ComponentSchema>>(id: EntityId, def: D): boolean;

  /** Query entities by component set, iterated by chunk. */
  createQuery<const C extends readonly ComponentDef[]>(
    components: C,
    _precomputedKey?: string,
  ): Query<C>;

  /**
   * @deprecated For systems, use {@link createQuery} and iterate by chunk.
   * The signature is unchanged. In dev, iterating the result from a system or a plugin's own update hook warns.
   */
  createLiveQuery<const C extends readonly ComponentDef[]>(
    components: C,
    _precomputedKey?: string,
  ): LiveQuery<EntityAccessor<C>>;
}

/**
 * Per-engine state slot. `createEngineLocal` of `@gwenjs/core` makes one.
 * The first `get` registers exactly one disposable, released by `stop()`.
 */
export interface EngineLocal<T> {
  /**
   * Return this engine's value, creating it on first access.
   * Throws `CORE:INVALID_ENGINE`, `CORE:ENGINE_LOCAL_REENTRANT`, or `CORE:ENGINE_DISPOSED`.
   */
  get(engine: GwenPluginEngine): T;
  /** Return the value without creating it. */
  peek(engine: GwenPluginEngine): T | undefined;
  /** `get(useEngine())`. Throws `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT` with no engine. */
  use(): T;
}
