/**
 * The engine a plugin types against, without `@gwenjs/core`: the hook bus, the
 * engine contract and the per-engine state slot.
 *
 * `@gwenjs/core` re-exports `EngineLocal` and its `GwenEngine` extends
 * {@link GwenPluginEngine}. Core's `Hookable<GwenRuntimeHooks>` satisfies
 * {@link PluginHookBus}.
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
import type { GwenRuntimeHookName, GwenRuntimeHooks } from "./runtime-hooks.js";
import type { EntityAccessor, LiveQuery, Query } from "./query-types.js";

/**
 * Hook bus a plugin reads from `engine.hooks`: the typed `hook` and `removeHook`
 * of {@link HookBusBase}, plus `callHook`.
 *
 * Argument types come from `GwenRuntimeHooks`. An event name that is not
 * declared there is a compile error.
 *
 * @example
 * ```ts
 * await engine.hooks.callHook('engine:render', 0.5)
 * ```
 */
export interface PluginHookBus extends HookBusBase {
  /** Call every listener of a declared hook event with its typed arguments. */
  callHook<K extends GwenRuntimeHookName>(
    event: K,
    ...args: Parameters<GwenRuntimeHooks[K]>
  ): Promise<unknown> | void;
}

/**
 * The engine members a plugin package calls beyond {@link GwenEngineBase}.
 *
 * Core's `GwenEngine` extends it. `start` and `loadWasmModule` are not on it:
 * a plugin does not start the engine or load a module through it.
 *
 * @example
 * ```ts
 * function spawnActor(engine: GwenPluginEngine, def: ComponentDef): EntityId {
 *   const id = engine.createEntity()
 *   engine.addComponent(id, def, {})
 *   return id
 * }
 * ```
 */
export interface GwenPluginEngine extends GwenEngineBase {
  /** Hook bus. Narrows {@link GwenEngineBase.hooks} with `callHook`. */
  readonly hooks: PluginHookBus;
  /**
   * Register and initialise a plugin. Installs once per name.
   * Allowed in `idle` and `running` only; rejects with `GwenEngineStateError` otherwise.
   */
  use(plugin: GwenPlugin): Promise<void>;
  /**
   * Tear down and unregister a plugin by name. Safe to call with unknown names.
   * Allowed in `idle` and `running` only; rejects with `GwenEngineStateError` otherwise.
   */
  unuse(name: string): Promise<void>;
  /** Stop the engine and release what plugins registered. */
  stop(): Promise<void>;
  /** Run one frame with the given delta time, in seconds. */
  advance(dt: number): Promise<void>;
  /** Structured error bus. Same object as `inject("errors")`. */
  readonly errors: EngineErrorBus;
  /** Linear-memory views. Same object as `inject("memory")`. */
  readonly memory: EngineMemory;
  /** Display-frame state. One object for the life of the engine. */
  readonly frame: EngineFrame;
  /** `true` when the engine runs in debug mode. */
  readonly debug: boolean;
  createEntity(): EntityId;
  destroyEntity(id: EntityId): boolean;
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
  /** Chunk query over the entities that have every component. */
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
 * Per-engine state slot.
 *
 * `get` registers one disposable on the engine on first access, released by `stop()`.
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
