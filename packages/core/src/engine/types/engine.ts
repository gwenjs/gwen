import type { Hookable } from "hookable";
import type { GwenRuntimeHooks } from "../runtime-hooks";
import type { IGwenLogger } from "@gwenjs/schema";
import type { EntityId } from "../engine-api";
import type { ComponentDefinition, ComponentSchema, InferComponent } from "../../schema";
import type { ComponentType } from "../../types/entity";
import type { ComponentDef, Query } from "@gwenjs/schema";
import type {
  GwenPlugin,
  GwenPluginEngine,
  GwenEngineState,
  GwenErrorTarget,
} from "@gwenjs/schema";
import type { CoreVariant } from "../../bridge/wasm-bridge-types.js";
import type { EngineMemory } from "../engine-memory.js";
import { DisposableRegistry } from "../../disposable";
import type { EngineErrorBus } from "./error-bus";
import type { EngineCapacity, EngineFrame, EngineStats } from "./frame";
import type { PlacementBridge } from "./placement";
import type { GwenWasmModules, WasmModuleHandle, WasmModuleOptions } from "./wasm-module";

/** State and placement of the engine instance. */
export interface GwenEngineInstanceFacet {
  /** Current lifecycle state. Starts at `idle`. Getter only. */
  readonly state: GwenEngineState;
  /** Resolved WASM placement. An uninitialised bridge reports `"shared"`. */
  readonly wasmInstance: "shared" | "isolated";
}

/** Plugin runner: install and remove plugins. */
export interface GwenEnginePluginsFacet {
  /**
   * Register and initialise a plugin. Installs once per name; a duplicate call
   * resolves and warns in debug. An actor name is one definition per engine: the same
   * one again resolves with no warning, and another `defineActor` under a held name
   * rejects `CORE:ACTOR_NAME_DUPLICATE`, except in dev when a hot reload may explain
   * the two. Rejects `CORE:PLUGIN_DEPENDENCY_MISSING` before
   * `setup()` when `plugin.requires` is unmet. `requires.optional` is not checked.
   * Rejects `CORE:PLUGIN_OPTIONS_INVALID` when `plugin.validateOptions()` lists issues,
   * and `CORE:PLUGIN_PROVIDE_DUPLICATE` when a key in `plugin.provides` is already held.
   * Both reject before `setup()`. Rejects `CORE:PLUGIN_EXTENSION_API_MISMATCH` before
   * `setup()` when an object entry of `requires.plugins` names a base whose `extensionApi`
   * has another major, a lower minor, or is absent.
   * Rejects `CORE:PLUGIN_PROVIDE_MISSING` when `setup()`
   * resolves without providing every key in `plugin.provides`; the plugin is then removed.
   * Allowed in `idle` and `running` only; rejects with `GwenEngineStateError` in
   * `starting`, `stopping`, `stopped` and `faulted`.
   */
  use(plugin: GwenPlugin): Promise<void>;
  /**
   * Tear down and unregister a plugin by name. Safe to call with unknown names.
   * The live actors of an actor plugin end with it, with their children.
   * Rejects `GwenPluginDependencyError` `CORE:PLUGIN_IN_USE` when an installed
   * plugin requires it or one of its services, and then removes nothing.
   * Allowed in `idle` and `running` only; rejects with `GwenEngineStateError` in
   * `starting`, `stopping`, `stopped` and `faulted`.
   */
  unuse(name: string): Promise<void>;
}

/** Hooks, logger, error bus, isolation, memory views and frame state. */
export interface GwenEngineHooksFacet {
  readonly hooks: Hookable<GwenRuntimeHooks>;

  readonly logger: IGwenLogger;

  /** Structured error bus. Always present. Same object as `inject("errors")`. */
  readonly errors: EngineErrorBus;

  /**
   * Targets skipped after an error, in the order they were isolated.
   * Returns a copy. A saved array does not change after `reenable` or a later isolation.
   */
  isolated(): readonly GwenErrorTarget[];

  /**
   * Clear isolation for `id`.
   * @returns `false` when that id is not isolated.
   */
  reenable(id: string): boolean;

  /** Linear-memory views. Always present. Same object as `inject("memory")`. */
  readonly memory: EngineMemory;

  /**
   * Display-frame state. One object for the life of the engine.
   * Read a render pose through the `transform:2d` service.
   */
  readonly frame: EngineFrame;
}

/** Engine context: run a function under this engine, activate, deactivate. */
export interface GwenEngineContextFacet {
  run<T>(fn: () => T): T;
  activate(): void;
  deactivate(): void;
}

/** Lifecycle: start, stop, external start and manual advance. */
export interface GwenEngineLifecycleFacet {
  start(): Promise<void>;
  stop(): Promise<void>;
  startExternal(): Promise<void>;
  advance(dt: number): Promise<void>;
}

/** Load and read side WASM modules. */
export interface GwenEngineWasmModulesFacet {
  loadWasmModule<Exports extends WebAssembly.Exports = WebAssembly.Exports>(
    options: WasmModuleOptions<Exports>,
  ): Promise<WasmModuleHandle<Exports>>;
  getWasmModule<K extends keyof GwenWasmModules>(name: K): WasmModuleHandle<GwenWasmModules[K]>;
}

/** ECS: entities, components and queries. */
export interface GwenEngineEcsFacet {
  createEntity(): EntityId;
  /**
   * Destroy an entity. Returns `false` when it was not alive. On the entity of an actor, it runs
   * the actor's `despawn`: `true` when an actor was ended, and the first error of its teardown is
   * thrown once the teardown is done.
   */
  destroyEntity(id: EntityId): boolean;
  isAlive(id: EntityId): boolean;
  canSpawn(count: number): boolean;
  /**
   * Rust type id for a component name, owned by this engine.
   * Registering the same name again returns the same id, until `unuse`
   * releases a type its plugin owned.
   */
  getOrRegisterComponent(type: ComponentType): number;
  /**
   * Component names registered on this engine, and their type ids.
   * Each call returns a snapshot copy: writing to it changes no type id.
   */
  registeredComponentTypes(): ReadonlyMap<ComponentType, number>;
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
  createQuery<const C extends readonly ComponentDef[]>(
    components: C,
    _precomputedKey?: string,
  ): Query<C>;
  getPlacementBridge(): PlacementBridge;
}

/** Resolved configuration and the time scale. */
export interface GwenEngineConfigFacet {
  readonly variant: CoreVariant;
  readonly debug: boolean;
  readonly maxEntities: number;
  readonly targetFPS: number;
  readonly maxDeltaSeconds: number;
  /**
   * Global time multiplier applied to every frame's delta time.
   *
   * - `1` — normal speed (default)
   * - `0` — paused (all systems receive `dt = 0`)
   * - `0.5` — half speed (slow motion)
   * - `2` — double speed
   *
   * Clamped to `[0, 100]` at runtime — values outside this range are silently
   * clamped. Applied after the `maxDeltaSeconds` safety cap.
   *
   * @example
   * ```ts
   * // Bullet time
   * engine.timeScale = 0.2
   * // Resume
   * engine.timeScale = 1
   * // Pause
   * engine.timeScale = 0
   * ```
   */
  timeScale: number;
}

/** Engine-level disposables. */
export interface GwenEngineDisposablesFacet {
  /**
   * Named LIFO registry of engine-level disposables.
   * Typed as `DisposableRegistry` (concrete class) here; exposed as
   * `DisposableRegistryBase` via `GwenEngineBase` to plugin authors.
   */
  readonly disposables: DisposableRegistry;
}

/** Frame timing, counters and capacity. */
export interface GwenEngineStatsFacet {
  /** Scaled simulation dt in seconds, after the maxDeltaSeconds cap and timeScale. */
  readonly deltaTime: number;
  /** Uncapped, unscaled wall-frame duration in seconds. */
  readonly rawFrameTime: number;
  readonly frameCount: number;
  /** Smoothed frames per second from the raw wall-frame duration. */
  getFPS(): number;
  getStats(): EngineStats;
  /**
   * Component types and live entities on this engine.
   * `componentTypes.used` changes as soon as a type is registered or released.
   */
  getCapacity(): EngineCapacity;
}

/**
 * The GWEN engine instance returned by {@link createEngine}.
 *
 * @example Standalone (no framework)
 * ```typescript
 * import { createEngine } from '@gwenjs/core'
 * const engine = await createEngine({ maxEntities: 5_000 })
 * await engine.use(MyPlugin())
 * engine.start()
 * ```
 */
export interface GwenEngine
  // `hooks`, `memory` and `disposables` are narrowed by their facets, so the base leaves them out.
  extends
    Omit<GwenPluginEngine, "hooks" | "memory" | "disposables">,
    GwenEngineInstanceFacet,
    GwenEnginePluginsFacet,
    GwenEngineHooksFacet,
    GwenEngineContextFacet,
    GwenEngineLifecycleFacet,
    GwenEngineWasmModulesFacet,
    GwenEngineEcsFacet,
    GwenEngineConfigFacet,
    GwenEngineDisposablesFacet,
    GwenEngineStatsFacet {}

// The kernel names the engine a scope runs on `ScopeEngine`. Every engine is one, so the engine
// layer says so here, and the kernel accessors return a value that is already a `GwenEngine`.
declare module "../../context/scope.js" {
  interface ScopeEngine extends GwenEngine {
    readonly disposables: GwenEngine["disposables"];
  }
}
