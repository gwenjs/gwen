/**
 * @file Engine public type contracts.
 *
 * Includes `checkPluginApiVersion`, which throws {@link GwenWasmAbiError}
 * `CORE:WASM_MODULE_ABI_MISMATCH` when the export is absent, not a function,
 * or differs from `GWEN_PLUGIN_API_VERSION`.
 */

import type { Hookable } from "hookable";
import type { GwenRuntimeHooks } from "./runtime-hooks";
import type { GwenLogLevel, IGwenLogProvider, IGwenLogger } from "@gwenjs/schema";
import type { WasmRegionView, WasmRingBuffer } from "./wasm-module-handle";
import type { EntityId } from "./engine-api";
import type { ComponentDefinition, ComponentSchema, InferComponent } from "../schema";
import type { ComponentType } from "../types";
import type {
  ComponentDef,
  LiveQuery,
  EntityAccessor,
  Query,
} from "../system/runtime/define-system";
import type {
  GwenPlugin,
  GwenEngineBase,
  GwenErrorBusBase,
  GwenEngineState,
  GwenErrorPayload,
  GwenErrorTarget,
} from "@gwenjs/schema";
import type { WasmBridgeImpl } from "./wasm-bridge";
import type { EngineMemory } from "./engine-memory.js";
import type { TransformPair2D } from "./transform-pair.js";
import { DisposableRegistry } from "../disposable";
import { GwenWasmAbiError } from "./engine-errors.js";

// Re-export plugin-related types from @gwenjs/schema so plugin authors can import them from a single source.
export type { GwenPlugin, PluginErrorContext } from "@gwenjs/schema";
export type { GwenProvides } from "@gwenjs/schema";

// ─── WASM module types ────────────────────────────────────────────

/**
 * Options for loading a community WASM module via {@link GwenEngine.loadWasmModule}.
 * Pass exactly one of `url`, `bytes` or `module`.
 *
 * @template Exports - Shape of the module's exported functions/memories.
 *
 * @example
 * ```typescript
 * const handle = await engine.loadWasmModule<{ step: (dt: number) => void }>({
 *   name: 'myMod',
 *   url: new URL('./my-mod.wasm', import.meta.url),
 *   step: (h, dt) => (h.exports as { step: (dt: number) => void }).step(dt),
 * })
 * ```
 *
 * @example
 * ```typescript
 * const handle = await engine.loadWasmModule({ name: 'myMod', bytes: wasmBytes })
 * ```
 */
export interface WasmModuleOptions<Exports extends WebAssembly.Exports = WebAssembly.Exports> {
  /** Unique name used to retrieve the module later via {@link GwenEngine.getWasmModule}. */
  readonly name: string;
  /** URL of the `.wasm` binary. Accepts a `URL` object or a string. */
  readonly url?: URL | string | undefined;
  /** Raw WASM bytes. Compiled in process, with no fetch. */
  readonly bytes?: BufferSource | undefined;
  /** Already compiled module. Instantiated with no fetch and no compile. */
  readonly module?: WebAssembly.Module | undefined;
  /**
   * Byte cap checked before compile for `url` and `bytes` sources; default 16 MiB (16 777 216).
   * A `module` source is already compiled and is not checked.
   */
  readonly maxBytes?: number | undefined;
  /**
   * Named memory regions to expose via `handle.region(name)`.
   * Each region creates a {@link WasmRegionView} backed by WASM linear memory.
   */
  readonly memory?: { regions: import("./wasm-module-handle.js").WasmMemoryRegion[] };
  /**
   * Ring-buffer channels for TS↔WASM message passing.
   * Each channel creates a {@link WasmRingBuffer} accessible via `handle.channel(name)`.
   */
  readonly channels?: import("./wasm-module-handle.js").WasmChannelOptions[];
  /**
   * Name of a `memory.regions` entry that receives the per-frame transform copy.
   * Absent means no copy, and `transform_buffer_ptr()` returns 0.
   */
  readonly transformRegion?: string;
  /**
   * Optional per-frame step callback.
   * Called during Phase 4 of every frame with the live handle and delta time in seconds.
   * @param handle - The live module handle with typed exports and memory.
   * @param dt - Delta time in seconds since the last frame.
   */
  readonly step?: (handle: WasmModuleHandle<Exports>, dt: number) => void;
}

/** Current GWEN plugin API version. Encoded as major * 1_000_000 + minor * 1_000 + patch. */
export const GWEN_PLUGIN_API_VERSION = 2_001_000; // v2.1.0

/**
 * Rejects a plugin instance whose ABI export differs from {@link GWEN_PLUGIN_API_VERSION}.
 *
 * Comparison is strict equality. An absent export, a non-function, or a
 * non-number is `actual: null`. There is no warn or ignore path.
 *
 * @param exports - Instantiated module exports
 * @param moduleName - Name passed to `loadWasmModule`
 * @throws {GwenWasmAbiError} `CORE:WASM_MODULE_ABI_MISMATCH`
 */
export function checkPluginApiVersion(
  exports: WebAssembly.Exports,
  moduleName: string,
  composable = "checkPluginApiVersion",
): void {
  const versionFn = exports["gwen_plugin_api_version"];
  let actual: number | null = null;
  if (typeof versionFn === "function") {
    const returned: unknown = Reflect.apply(versionFn, undefined, []);
    if (typeof returned === "number") actual = returned;
  }
  if (actual === GWEN_PLUGIN_API_VERSION) return;
  throw new GwenWasmAbiError(moduleName, GWEN_PLUGIN_API_VERSION, actual, composable);
}

/**
 * A live, typed handle to a loaded WASM module.
 * Provides access to exports and, when present, the module's linear memory.
 *
 * @template Exports - Shape of the module's exported functions/memories.
 *
 * @example
 * ```typescript
 * // Declare 'myMod' once, by augmenting the interface that `@gwenjs/core` exports:
 * declare module "@gwenjs/core" {
 *   interface GwenWasmModules {
 *     myMod: WebAssembly.Exports & { update(): void }
 *   }
 * }
 *
 * const handle = engine.getWasmModule('myMod')
 * handle.exports.update()
 * if (handle.memory) {
 *   const view = new Float32Array(handle.memory.buffer)
 * }
 * ```
 */
export interface WasmModuleHandle<Exports extends WebAssembly.Exports = WebAssembly.Exports> {
  /** The unique name this module was registered under. */
  readonly name: string;
  /** Typed exports from the instantiated WASM module. */
  readonly exports: Exports;
  /**
   * The module's linear memory export, if the WASM binary exports `"memory"`.
   * `undefined` when the binary does not export memory.
   *
   * @remarks
   * After `memory.grow()`, all `TypedArray` views backed by `memory.buffer` are
   * detached. Always create a fresh view per access and never cache it across frames.
   */
  readonly memory: WebAssembly.Memory | undefined;
  /**
   * Returns a live typed view accessor for a named memory region.
   * Throws if the region was not declared in `WasmModuleOptions.memory.regions`.
   *
   * @param regionName - The name declared in the module options.
   * @returns A {@link WasmRegionView} backed by WASM linear memory.
   */
  region(regionName: string): WasmRegionView;
  /**
   * Returns the ring-buffer channel with the given name.
   * Throws if the channel was not declared in `WasmModuleOptions.channels`.
   *
   * @param channelName - The name declared in the module options.
   * @returns A {@link WasmRingBuffer} for TS↔WASM message passing.
   */
  channel(channelName: string): WasmRingBuffer;
}

// ─── Internal bridge interfaces ─────────────────────────────────────────────

/**
 * Minimal bridge surface needed by scene placement composables.
 *
 * All methods are required — `getPlacementBridge()` throws before returning
 * if WASM is not initialised, so callers can assume a fully functional bridge.
 *
 * @internal — for use by scene composables only (`place.ts`, `use-layout.ts`).
 */
export interface PlacementBridge {
  /**
   * Attach a transform component to an entity (position, rotation, scale).
   * Must be called before any other transform operations on this entity.
   * Throws an `Error` whose `code` is `CORE:ENTITY_NOT_ALIVE` when `index` has no live entity
   * (raw export; `toGwenWasmError` maps it).
   */
  add_entity_transform(
    index: number,
    x: number,
    y: number,
    rotation: number,
    scale_x: number,
    scale_y: number,
  ): void;

  /**
   * Set the parent of `child_index` to `parent_index`.
   * Pass `parent_index = 0xFFFFFFFF` to detach from any parent.
   */
  set_entity_parent(child_index: number, parent_index: number, keep_world_pos: boolean): void;

  /** Set an entity's local position without touching rotation or scale. */
  set_entity_local_position(index: number, x: number, y: number): void;

  /**
   * Destroy multiple entities by slot index in a single WASM call.
   * Also removes their transforms. Optional — falls back to per-entity destroy
   * when not available (e.g. older WASM build).
   */
  bulk_destroy?(indices: Uint32Array): void;
}

// ─── Public interfaces ──────────────────────────────────────────────────────

/**
 * Error bus used by the engine.
 *
 * Implemented by `createErrorBus()` in `@gwenjs/core`.
 * Core does not import kit.
 *
 * @example
 * ```typescript
 * import { createErrorBus } from '@gwenjs/core'
 * const engine = await createEngine({ errorBus: createErrorBus() })
 * ```
 */
export interface EngineErrorBus extends GwenErrorBusBase {
  /**
   * Emit a structured error event.
   * Every `on` handler runs first. A fatal event then runs every `onFatal` callback.
   * Both run synchronously inside `emit`.
   * A handler that throws is caught. The other handlers still run.
   */
  emit(event: GwenErrorPayload): void;
  /**
   * Register a listener for every event, including fatal. Runs before `onFatal`.
   * @returns Unsubscribe.
   */
  on(handler: (event: GwenErrorPayload) => void): () => void;
  /**
   * Register a callback that runs after `on` handlers when the level is `fatal`.
   * The engine does not register one that calls `stop()`.
   * @returns Unsubscribe.
   */
  onFatal(cb: () => void): () => void;
  /**
   * Install global `window.onerror` / `unhandledrejection` handlers.
   * Returns a function that removes them.
   * `createEngine()` calls this when `window` exists. `stop()` calls the result.
   */
  install?(): () => void;
}

/**
 * Configuration options for {@link createEngine}.
 * All fields are optional — unspecified fields fall back to engine defaults.
 */
export interface GwenEngineOptions {
  /**
   * Maximum number of simultaneously alive entities.
   * Used at WASM init time to pre-allocate storage.
   * @default 10_000
   */
  maxEntities?: number;

  /**
   * Target frames per second for the internal RAF game loop.
   * Ignored when using an external loop via {@link GwenEngine.advance}.
   * @default 60
   */
  targetFPS?: number;

  /**
   * Maximum delta time in seconds. Prevents spiral-of-death after tab suspension.
   * @default 0.1
   */
  maxDeltaSeconds?: number;

  /**
   * WASM variant to load.
   * @default 'light'
   */
  variant?: "light" | "physics2d" | "physics3d";

  /**
   * Error bus for structured engine errors.
   * When omitted, `createEngine()` creates one with `createErrorBus()`.
   * Pass an instance to share a bus or register handlers before startup.
   * The engine calls `on` to log and isolate.
   * `onFatal` moves a non-terminal engine to `faulted`. `stop()` is not called.
   * The engine subscribes in the constructor. `stop()` unsubscribes.
   * `start()` after `stop()` rejects. Create a new engine.
   * `createErrorBus()` is exported from `@gwenjs/core`.
   */
  errorBus?: EngineErrorBus;

  /**
   * Enable debug mode for the engine and all plugins.
   * When `logger.minLevel` is omitted, `true` lowers the engine logger's
   * default minimum level to `debug`, so `debug` and `info` are delivered.
   * A set `logger.minLevel` wins over this flag.
   * Per-frame sentinel checks, phase timing, and the isolation warning run only
   * when this is `true` and the build is a development build (`__GWEN_DEV__`).
   * Production builds skip them even when this is `true`.
   * @default false
   */
  debug?: boolean;

  /**
   * Structured logger used by the engine and the `"logger"` service.
   * Omitted and `{}` both use the console provider.
   * `providers: []` is accepted and delivers nothing.
   * `minLevel`, when set, wins over {@link debug}. Otherwise the minimum level
   * is `debug` when {@link debug} is `true`, and `warn` otherwise.
   */
  logger?: {
    /**
     * Providers that receive each delivered entry.
     * @default [consoleLogProvider()]
     */
    providers?: readonly IGwenLogProvider[];
    /**
     * Minimum level delivered to providers.
     * One of `debug`, `info`, `warn`, `error`.
     */
    minLevel?: GwenLogLevel;
  };

  /**
   * Pre-configured WasmBridgeImpl to use instead of creating a new one.
   * @internal — for testing only. Do not use in production code.
   */
  _bridge?: WasmBridgeImpl;

  /**
   * @internal Set by setupGwen, createEngine when it creates the bridge, and the generated bootstrap. stop() disposes the bridge only when true.
   */
  _ownsBridge?: true;

  /**
   * Maximum number of unique component-type query signatures to cache.
   * When full, the least-recently-used signature is evicted.
   * @default 256
   * @minimum 1
   */
  queryCacheSize?: number;
  /**
   * Fixed-timestep simulation rate in Hz.
   *
   * When non-zero, `start()` and `startExternal()` capture `1 / physicsHz` and
   * share one accumulator. Each display frame, from the scheduled loop or from
   * `advance(dt)`, runs 0 to `maxCatchupSteps` fixed steps and then one
   * `engine:render(alpha)`. `onUpdate` receives `1 / physicsHz`, scaled by
   * `timeScale`. `alpha` is the leftover fraction of a step and ignores
   * `timeScale`.
   *
   * `0` keeps the variable loop: one step per display frame and `engine:render(1)`.
   *
   * The 1.0 reproducibility statement for these fixed steps is the Determinism note in the engine essentials.
   *
   * @default 0 (variable dt — standard game loop)
   * @see maxCatchupSteps
   */
  physicsHz?: number;

  /**
   * Maximum number of fixed simulation steps dispatched in a single display frame.
   *
   * Prevents the spiral-of-death: if the machine falls behind (e.g. tab
   * hidden), the frame runs at most this many steps. Whole steps still left
   * in the accumulator are dropped.
   *
   * @default 2
   * @see physicsHz
   */
  maxCatchupSteps?: number;

  /**
   * Dev introspection page size.
   * `maxPageSize`, when set, is an integer from 1 to 2_000_000.
   * Omitted uses 1000. Checked in development and production builds.
   * Not a `gwen.config.ts` field: only `createEngine` reads it.
   */
  introspection?: {
    /**
     * Largest `entities` page the introspection service accepts.
     * @default 1000
     */
    maxPageSize?: number;
  };
}

/**
 * Augmentable registry of loaded WASM module names to their export types.
 * Module authors augment this by hand, the same way as {@link GwenProvides}.
 * Generation from the registration call is not done here.
 */
export interface GwenWasmModules {}

declare module "@gwenjs/schema" {
  interface GwenProvides {
    /** The engine-level error bus. Inject via `engine.inject('errors')`. */
    errors: EngineErrorBus;
    /**
     * The per-engine TweenManager singleton. Provided by TweenPlugin.
     * Retrieve via `engine.inject('tween:manager')` or `getTweenManager(engine)`.
     */
    "tween:manager": import("../tween/runtime/tween-manager.js").TweenManager;
    /** Per-engine WASM bridge. Retrieve via `engine.tryInject("wasm:bridge")`. @internal */
    "wasm:bridge": WasmBridgeImpl;
    /** Linear-memory views. Same object as `engine.memory`. */
    memory: EngineMemory;
  }

  /**
   * Framework plugins other plugins may name.
   */
  interface GwenPluginRegistry {
    "gwen:tween": {};
    "gwen:scene": {};
  }
}

/**
 * Interpolation state for the display frame currently running.
 * The same object is returned for the life of the engine.
 */
export interface EngineFrame {
  /** Value passed to the latest `engine:render`. `1` before the first render. */
  readonly alpha: number;
  /** `true` after `start()` or `startExternal()` captured `physicsHz > 0`. */
  readonly fixedStep: boolean;
  /**
   * Fixed steps run in the current display frame, from 0 to `maxCatchupSteps`.
   * `1` after a variable (`physicsHz === 0`) frame.
   */
  readonly steps: number;
  /** `true` only while `engine:render` handlers run. */
  readonly rendering: boolean;
}

/**
 * Internal read-only view of the loop-owned frame (adds `transforms2D`).
 * Not part of the public {@link EngineFrame}.
 * @internal
 */
export interface EngineFrameInternal extends EngineFrame {
  /**
   * History views. `null` when `physicsHz` is 0, before the fixed seed,
   * and after `stop()`.
   */
  readonly transforms2D: TransformPair2D | null;
}

/**
 * Per-phase timing for one display frame, in milliseconds.
 * Measured with `performance.now()` around each phase of `_runFrame`.
 * With `physicsHz > 0`, each field is the sum of the simulation steps in that
 * display frame. `render` is the single render pass. `total` covers the steps
 * and that pass.
 */
export interface EngineFramePhaseMs {
  /** Duration of the `engine:tick` hook. */
  tick: number;
  /** `engine:before-update`, including the physics step and kinematic sync. */
  plugins: number;
  /** Community WASM module steps. */
  wasm: number;
  /** `update_transforms` and the `engine:update` hook. */
  update: number;
  /** `engine:after-update`, plus the display frame's `engine:render` pass. */
  render: number;
  /** Duration of the `engine:afterTick` hook. */
  afterTick: number;
  /** Steps of this display frame, including its render pass. */
  total: number;
}

/**
 * Runtime statistics snapshot returned by `engine.getStats()`.
 */
export interface EngineStats {
  /** Smoothed frames per second from the raw frame duration. Ignores `timeScale`. */
  fps: number;
  /** Uncapped, unscaled frame duration in seconds. Same value as `engine.rawFrameTime`. */
  rawFrameTime: number;
  /** Last step duration in seconds, after the cap and `timeScale`. */
  deltaTime: number;
  /** Completed `_runFrame` calls. In fixed mode, one per simulation step. */
  frameCount: number;
  /** Alive entities at the time of the call. */
  entityCount: number;
  /**
   * WASM linear-memory size in bytes.
   * Omitted when the bridge has no memory.
   */
  wasmMemoryBytes?: number;
  /** Frame time budget in ms (`1000 / targetFPS`). */
  budgetMs: number;
  /**
   * Per-phase timings for the latest display frame.
   * Present only when `__GWEN_DEV__` and `engine.debug` are both true.
   */
  phaseMs?: EngineFramePhaseMs;
  /** Present only when `phaseMs` is present. `true` when `phaseMs.total` exceeds `budgetMs`. */
  overBudget?: boolean;
  /**
   * Listeners registered on `engine.hooks` at the time of the call, every hook name included.
   * Listeners the engine registers for itself (the dev introspection scene recorder, through `hookEngineListener`) are not counted.
   * `hookOnce` counts until it fires. `beforeEach` and `afterEach` spies are not counted.
   * After `deprecateHook`, a removal made through the old name lowers this count, but the
   * underlying hookable does not resolve deprecated names on removal and keeps the listener.
   */
  hookListeners: number;
  /** Installed plugin names in install order. A new array on each call. */
  plugins: readonly string[];
}

/**
 * Component-type and entity counts for one engine.
 * Not a field of {@link EngineStats}.
 */
export interface EngineCapacity {
  readonly componentTypes: { readonly used: number; readonly max: number };
  readonly entities: { readonly alive: number; readonly max: number };
}

export type {
  EngineStateChangePayload,
  GwenEngineState,
  GwenEngineStateChangeReason,
} from "@gwenjs/schema";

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
export interface GwenEngine extends GwenEngineBase {
  /** Current lifecycle state. Starts at `idle`. Getter only. */
  readonly state: GwenEngineState;
  /** Resolved WASM placement. An uninitialised bridge reports `"shared"`. */
  readonly wasmInstance: "shared" | "isolated";
  // ─── Plugin runner ──────────────────────────────────────────────────────
  /**
   * Register and initialise a plugin. Installs once per name; a duplicate call
   * resolves and warns in debug. Rejects `CORE:PLUGIN_DEPENDENCY_MISSING` before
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
   * Rejects `GwenPluginDependencyError` `CORE:PLUGIN_IN_USE` when an installed
   * plugin requires it or one of its services, and then removes nothing.
   * Allowed in `idle` and `running` only; rejects with `GwenEngineStateError` in
   * `starting`, `stopping`, `stopped` and `faulted`.
   */
  unuse(name: string): Promise<void>;

  // ─── Hooks (narrows HookBusBase to full Hookable) ────────────────────────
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

  // ─── Context ─────────────────────────────────────────────────────────────
  run<T>(fn: () => T): T;
  activate(): void;
  deactivate(): void;

  // ─── Lifecycle ───────────────────────────────────────────────────────────
  start(): Promise<void>;
  stop(): Promise<void>;
  startExternal(): Promise<void>;
  advance(dt: number): Promise<void>;

  // ─── WASM modules ────────────────────────────────────────────────────────
  loadWasmModule<Exports extends WebAssembly.Exports = WebAssembly.Exports>(
    options: WasmModuleOptions<Exports>,
  ): Promise<WasmModuleHandle<Exports>>;
  getWasmModule<K extends keyof GwenWasmModules>(name: K): WasmModuleHandle<GwenWasmModules[K]>;

  // ─── ECS ─────────────────────────────────────────────────────────────────
  createEntity(): EntityId;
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
  /**
   * @deprecated For systems, use {@link createQuery} and iterate by chunk.
   * The signature is unchanged. In dev, iterating the result from a system or a plugin's own update hook warns.
   */
  createLiveQuery<const C extends readonly ComponentDef[]>(
    components: C,
    _precomputedKey?: string,
  ): LiveQuery<EntityAccessor<C>>;
  getPlacementBridge(): PlacementBridge;

  // ─── Config ──────────────────────────────────────────────────────────────
  readonly variant: "light" | "physics2d" | "physics3d";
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

  // ─── Disposables (concrete type for internal use) ─────────────────────────
  /**
   * Named LIFO registry of engine-level disposables.
   * Typed as `DisposableRegistry` (concrete class) here; exposed as
   * `DisposableRegistryBase` via `GwenEngineBase` to plugin authors.
   */
  readonly disposables: DisposableRegistry;

  // ─── Stats ───────────────────────────────────────────────────────────────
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
