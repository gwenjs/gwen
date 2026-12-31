/**
 * Plugin contract and minimal engine interface for GWEN.
 *
 * Defined in `@gwenjs/schema` so `@gwenjs/kit` can reference `GwenPlugin`
 * without depending on `@gwenjs/core`, eliminating the future circular
 * dependency risk when built-in modules (actor, system, scene) are extracted
 * from core into kit-authored GwenModules.
 *
 * The full `GwenEngine` interface in `@gwenjs/core` extends `GwenEngineBase`.
 *
 * @module
 */

import type { IGwenLogger } from "./logger-structured.js";
import type { DisposableRegistryBase } from "./disposable.js";
import type { GwenRuntimeHookName, GwenRuntimeHooks } from "./runtime-hooks.js";
import type {
  CameraStateStore,
  LayerHost,
  ScreenInfoStore,
  ScreenSizeProvider,
  ViewportStore,
} from "./renderer.js";
import type { TransformReader2D, TransformReader3D } from "./transforms.js";
import type { SaveStorage } from "./save-storage.js";
import type { AssetsService } from "./assets.js";
import type { ColliderOverlayService, PhysicsDebugServices } from "./physics-debug.js";
import type { GwenConfigIssue } from "./engine-config.js";
import type { GwenIntrospection } from "./introspection.js";
import type { EngineErrorBus, EngineMemory } from "./engine-contracts.js";
import type { GwenEngineTime } from "./engine-time.js";
import type { GwenSceneNavigator } from "./scene-nav.js";
import type { WasmModuleHandle, WasmModuleOptions } from "./wasm-module.js";

/**
 * Services the engine itself registers. A plugin never declares them in
 * {@link GwenPlugin.provides}. `@gwenjs/core` adds its own keys through
 * declaration merging; {@link GwenProvides} extends this interface.
 *
 * @example
 * ```typescript
 * // In @gwenjs/core:
 * declare module "@gwenjs/schema" {
 *   interface GwenEngineServices {
 *     errors: EngineErrorBus
 *   }
 * }
 * ```
 */
export interface GwenEngineServices {
  /** The engine-level structured logger. Inject via `engine.inject('logger')`. */
  logger: IGwenLogger;
  /** 2D transform reader. Inject via `engine.inject('transform:2d')`. */
  "transform:2d": TransformReader2D;
  /** 3D transform reader. Inject via `engine.inject('transform:3d')`. */
  "transform:3d": TransformReader3D;
  /** The engine-level error bus. Inject via `engine.inject('errors')`. */
  errors: EngineErrorBus;
  /** Linear-memory views. Same object as `engine.memory`. */
  memory: EngineMemory;
  /** Scene navigation. Typed, never installed by this package: read it via `engine.tryInject('scenes')` until the scene runtime provides it. */
  scenes: GwenSceneNavigator;
  /** Read-only view of the engine. Dev only: absent in a prod build. Read it via `engine.tryInject('introspection')` or `requires.services`. */
  introspection: GwenIntrospection;
}

/**
 * Augmentable interface for the typed provide/inject registry.
 * Plugin packages extend this via declaration merging.
 *
 * @example
 * ```typescript
 * // In @gwenjs/physics2d:
 * declare module "@gwenjs/schema" {
 *   interface GwenProvides {
 *     physics2d: Physics2DAPI
 *   }
 * }
 * ```
 */
export interface GwenProvides extends GwenEngineServices, PhysicsDebugServices {
  /** Shared layer host. Inject via `engine.inject('layerManager')`. */
  layerManager: LayerHost;
  /** The collider overlay, dev builds only. Read it with `engine.tryInject('colliderOverlay')`. */
  colliderOverlay: ColliderOverlayService;
  /** Shared screen info. Inject via `engine.inject('screenService')`. */
  screenService: ScreenInfoStore;
  /** Container size source for `ScreenPlugin`. Provided by a runtime plugin; read at `engine:init`. Inject via `engine.tryInject('screenSizeProvider')`. */
  screenSizeProvider: ScreenSizeProvider;
  /** Texts kept by slot, for saved games. Provided by a runtime plugin. Inject via `engine.tryInject('saveStorage')`. */
  saveStorage: SaveStorage;
  /**
   * The storage of a game that gives none: in a browser, `gwen:screen` provides it. A game provides
   * `saveStorage`, never this one.
   */
  "saveStorage:default": SaveStorage;
  /** Shared viewport registry. Inject via `engine.inject('viewportManager')`. */
  viewportManager: ViewportStore;
  /** Shared camera state. Inject via `engine.inject('cameraManager')`. */
  cameraManager: CameraStateStore;
  /** Asset registry. Inject via `engine.inject('assets')`. */
  assets: AssetsService;
}

/**
 * Augmentable registry of loaded WASM module names to their export types.
 * Module authors augment this by hand, the same way as {@link GwenProvides}.
 * Generation from the registration call is not done here.
 *
 * @example
 * ```typescript
 * declare module "@gwenjs/schema" {
 *   interface GwenWasmModules {
 *     myMod: WebAssembly.Exports & { update(): void }
 *   }
 * }
 * ```
 */
export interface GwenWasmModules {}

/**
 * Key of {@link GwenProvides}.
 *
 * Service keys have no naming rule except the reserved prefix
 * `renderer:<name>`. Only a `RendererService` value may use that prefix.
 * Nothing checks this prefix yet.
 */
export type GwenServiceKey = keyof GwenProvides & string;

/**
 * Service keys the engine itself registers. A plugin never declares them in
 * {@link GwenPlugin.provides}. `introspection` only in a dev build, once the engine provides it.
 * `transform:2d` and `transform:3d` are provided by every core engine.
 */
export type GwenEngineServiceKey = keyof GwenEngineServices & string;

/**
 * Service keys a plugin may declare in {@link GwenPlugin.provides}:
 * every {@link GwenServiceKey} except the {@link GwenEngineServiceKey} ones.
 */
export type GwenPluginServiceKey = Exclude<GwenServiceKey, GwenEngineServiceKey>;

/**
 * Minimal hook bus surface exposed to plugins via `GwenEngineBase.hooks`.
 *
 * The full `Hookable<GwenRuntimeHooks>` in `@gwenjs/core` satisfies this
 * interface structurally — no explicit `extends` needed.
 *
 * Callback types come from `GwenRuntimeHooks`. An event name that is not
 * declared there is a compile error. There is no string fallback.
 *
 * @example
 * ```ts
 * setup(engine: GwenEngineBase) {
 *   engine.hooks.hook('engine:init', () => { ... })
 * }
 * ```
 */
export interface HookBusBase {
  /** Register a typed listener for a declared hook event. Returns the function that removes it. */
  hook<K extends GwenRuntimeHookName>(event: K, fn: GwenRuntimeHooks[K]): () => void;

  /** Remove a typed listener for a declared hook event. */
  removeHook<K extends GwenRuntimeHookName>(event: K, fn: GwenRuntimeHooks[K]): void;
}

/**
 * Minimal engine interface exposed to plugins.
 *
 * Plugin `setup()` functions receive `GwenEngineBase`, not the full
 * `GwenEngine`. This keeps plugins decoupled from the ECS internals:
 *
 * - `provide` / `inject` / `tryInject` — service registry
 * - `hooks` — event bus (emit/subscribe)
 * - `logger` — structured logger
 * - `run` — execute a callback within the engine's composable context
 * - `disposables` — register cleanup callbacks for automatic teardown
 *
 * Plugin authors who need ECS operations inside `setup()` should register
 * a scene or actor instead — direct `addComponent` / `createEntity` calls in
 * `setup()` are an architectural anti-pattern.
 *
 * @example
 * ```ts
 * import { definePlugin } from '@gwenjs/kit'
 *
 * declare module "@gwenjs/schema" {
 *   interface GwenProvides {
 *     audio: AudioManager
 *   }
 * }
 *
 * export const AudioPlugin = definePlugin(
 *   { provides: ['audio'], options: { defaults: audioDefaults } },
 *   (opts) => ({
 *     name: 'AudioPlugin',
 *     setup(engine) {
 *       const log = engine.logger.child('AudioPlugin')
 *       const manager = new AudioManager(opts)
 *       engine.provide('audio', manager)
 *       engine.hooks.hook('engine:stop', () => manager.suspend())
 *       engine.disposables.add('audio-manager', createDisposable(() => manager.dispose()))
 *       log.info('audio ready')
 *     },
 *   }),
 * )
 * ```
 */
export interface GwenEngineBase {
  /**
   * Register a value in the typed service registry.
   * Retrievable via `inject()` or `tryInject()` from any context.
   *
   * @param key - Unique service key.
   * @param value - Service implementation.
   * @throws {GwenPluginProvideError} `CORE:PLUGIN_PROVIDE_UNDECLARED` when called on the
   *   `setup()` engine of a plugin with a key outside its `provides`, or once that
   *   plugin's install has failed or the plugin was removed.
   */
  provide<K extends GwenServiceKey>(key: K, value: GwenProvides[K]): void;

  /**
   * Retrieve a registered service by key.
   *
   * @param key - The key used during `provide()`.
   * @returns The registered value.
   * @throws {GwenPluginNotFoundError} if no service is registered for `key`.
   */
  inject<K extends GwenServiceKey>(key: K): GwenProvides[K];

  /**
   * Retrieve a registered service by key, returning `undefined` if absent.
   *
   * Prefer `tryInject` over a try/catch around `inject()` for optional services.
   *
   * @param key - The key used during `provide()`.
   * @returns The registered value, or `undefined`.
   */
  tryInject<K extends GwenServiceKey>(key: K): GwenProvides[K] | undefined;

  /** Hook bus for subscribing to engine lifecycle and custom game events. */
  readonly hooks: HookBusBase;

  /** Simulation time: holds, time scale and real delta time. */
  readonly time: GwenEngineTime;

  /**
   * Structured logger for this engine instance.
   * Call `.child('@my/plugin')` to get a scoped logger that tags all entries
   * with your plugin name.
   */
  readonly logger: IGwenLogger;

  /**
   * Execute `fn` within the engine's composable context.
   * `useEngine()` and other context-sensitive composables resolve correctly
   * inside `fn`.
   */
  run<T>(fn: () => T): T;

  /**
   * Load a WASM binary from exactly one of `url` (fetched), `bytes` or `module` (no fetch),
   * instantiate it, then register it under `options.name`. A name that is already loaded
   * returns the handle it has.
   *
   * @param options - Name, one of url / bytes / module, and optional memory, channels and step.
   * @returns The handle, with `exports` typed as `Exports`.
   * @throws {GwenError} `CORE:WASM_LOAD_ERROR` when the source count is not one, or when fetch,
   *   compile or instantiate fails.
   * @throws {GwenWasmAbiError} `CORE:WASM_MODULE_ABI_MISMATCH` when the module does not declare
   *   the plugin ABI version of the engine.
   */
  loadWasmModule<Exports extends WebAssembly.Exports = WebAssembly.Exports>(
    options: WasmModuleOptions<Exports>,
  ): Promise<WasmModuleHandle<Exports>>;

  /**
   * Named LIFO registry of engine-level disposables.
   *
   * Register every resource your plugin acquires here so it is automatically
   * released in the correct order when `engine.unuse(name)` or `engine.stop()`
   * is called — without needing to implement `teardown()` manually.
   *
   * @example
   * ```ts
   * import { createDisposable } from '@gwenjs/core'
   *
   * setup(engine) {
   *   const ws = new WebSocket('wss://...')
   *   engine.disposables.add('websocket', createDisposable(() => ws.close()))
   * }
   * ```
   */
  readonly disposables: DisposableRegistryBase;
}

/**
 * Context passed to {@link GwenPlugin.onError} when this plugin throws.
 *
 * Call `context.recover()` to skip isolation and the bus event.
 * `recover()` is never consulted for a fatal error.
 */
export interface PluginErrorContext {
  /**
   * The lifecycle phase in which the error occurred.
   * `"hook"` is any hook other than the four frame phases.
   */
  phase:
    | "setup"
    | "teardown"
    | "onBeforeUpdate"
    | "onUpdate"
    | "onAfterUpdate"
    | "onRender"
    | "hook";

  /** Hook name when the throw came from a hook handler. */
  hook?: string;

  /** Engine frame index at the time of the error. */
  frame: number;

  /**
   * Mark this error as handled.
   * After `recover()` is called, the target is not isolated and the error
   * is not forwarded to the error bus. Ignored when the error is fatal.
   */
  recover(): void;
}

/**
 * Version of a base plugin's extension surface. Not the package version.
 * `major` is an integer >= 1. `minor` is an integer >= 0.
 */
export interface GwenExtensionApi {
  readonly major: number;
  readonly minor: number;
}

/**
 * Service a base provides under `"<namespace>:extension"`.
 * `extensionApi` matches the base plugin. `registrations` counts the live
 * entries held for extensions. It is 0 when none are registered.
 */
export interface GwenExtensionService {
  readonly extensionApi: GwenExtensionApi;
  readonly registrations: number;
}

/**
 * A plugin that others name in requires.plugins augments this interface;
 * entry `{}` = name only; entry with `extensionApi` = a base other packages extend.
 */
export interface GwenPluginRegistry {}

/** A key of {@link GwenPluginRegistry}. */
export type GwenPluginName = keyof GwenPluginRegistry & string;

/** Object form: a cross-package requirement on a base plugin's extension surface. */
export type GwenExtensionRequirement = {
  [N in GwenPluginName]: GwenPluginRegistry[N] extends {
    readonly extensionApi: { readonly major: infer M extends number };
  }
    ? {
        readonly name: N;
        readonly extensionApi: { readonly major: M; readonly minor: number };
      }
    : never;
}[GwenPluginName];

/**
 * Plugins and services that must already be installed, plus optional services.
 * `engine.use()` checks `plugins` and `services` before `setup()`.
 * `optional` is not checked and does not block `unuse()`.
 * A `plugins` entry is a registry name ({@link GwenPluginName}), not a free string,
 * or `{ name, extensionApi }` for a base plugin.
 * Service names are {@link GwenServiceKey}s.
 */
export interface GwenPluginRequires {
  readonly plugins?: readonly (GwenPluginName | GwenExtensionRequirement)[];
  readonly services?: readonly GwenServiceKey[];
  /** Services that may be absent. `use()` does not check them. */
  readonly optional?: readonly GwenServiceKey[];
}

/** One unmet plugin or service named by {@link GwenPluginRequires}. */
export interface GwenPluginRequirement {
  readonly kind: "plugin" | "service";
  readonly name: string;
}

/**
 * Runtime plugin contract for GWEN.
 *
 * Implemented by `definePlugin()` factories in `@gwenjs/kit` and by
 * built-in internal plugins (actor system, scene runtime, tween pool, etc.)
 * in `@gwenjs/core`.
 *
 * **Lifecycle:**
 * 1. `setup(engine)` — called once when `engine.use(plugin)` is awaited.
 *    Acquire resources; register them in `engine.disposables`.
 * 2. `teardown()` — called when `engine.unuse(name)` or `engine.stop()`.
 *    Optional: prefer `engine.disposables` for cleanup.
 * 3. `onError(error, context)` — called when an error is caught during setup or teardown.
 *    Call `context.recover()` to suppress escalation.
 *
 * @example Minimal plugin:
 * ```ts
 * declare module "@gwenjs/schema" {
 *   interface GwenProvides {
 *     myService: MyService
 *   }
 * }
 *
 * const plugin: GwenPlugin = {
 *   name: 'my-plugin',
 *   setup(engine) {
 *     engine.provide('myService', new MyService())
 *   },
 * }
 * await engine.use(plugin)
 * ```
 *
 * @example With error handling via definePlugin():
 * ```ts
 * import { definePlugin } from '@gwenjs/kit'
 *
 * export const MyPlugin = definePlugin(
 *   { provides: [], options: { defaults: { debug: false } } },
 *   (opts) => ({
 *     name: 'MyPlugin',
 *     setup(engine) {
 *       if (opts.debug) engine.logger.child('MyPlugin').info('setup')
 *     },
 *     onError(error, context) {
 *       if (context.phase === 'setup') context.recover()
 *     },
 *   }),
 * )
 * ```
 */

/**
 * State a plugin hands to the plugin that replaces it on a hot swap.
 *
 * `save` runs before the old plugin tears down. `restore` runs after the new
 * plugin's `setup` and receives the value `save` returned, by reference.
 * A plugin with no `hot` starts fresh.
 */
export interface GwenPluginHot {
  /** Read the state the next version of this plugin should receive. */
  save(): unknown;

  /**
   * Write the state the previous version saved.
   * @param state - The value `save` returned. Not cloned.
   */
  restore(state: unknown): void;
}

export interface GwenPlugin {
  /** Unique plugin identifier. Used for deduplication and lookup. */
  name: string;

  /**
   * Plugins and services that must be installed before this plugin.
   * Checked by `engine.use()` before `setup()`.
   * `requires.optional` is not checked.
   */
  requires?: GwenPluginRequires;

  /**
   * Called once when the plugin is registered via `engine.use()`.
   *
   * Receive `GwenEngineBase` (not the full `GwenEngine`) — the minimal
   * surface needed for service registration, hook subscription, logging,
   * and disposable management. If you need the full ECS API, retrieve it
   * via `engine.inject('@gwenjs/core/engine')` — but prefer registering
   * actors and systems instead of manipulating ECS directly in `setup()`.
   */
  setup(engine: GwenEngineBase): void | Promise<void>;

  /**
   * Called when the plugin is removed via `engine.unuse(name)` or `engine.stop()`.
   *
   * Optional — prefer registering cleanup via `engine.disposables` in
   * `setup()` so teardown order is guaranteed and explicit.
   */
  teardown?(): void | Promise<void>;

  /**
   * Called when an error is thrown inside this plugin's setup, teardown, or hooks.
   *
   * Call `context.recover()` to skip isolation and the bus event.
   * A fatal error ignores `recover()`. The engine does not call `stop()`.
   *
   * @example
   * ```ts
   * onError(error, context) {
   *   if (context.phase === 'setup' && error instanceof DOMException) {
   *     context.recover() // DOM not ready during setup — handled gracefully
   *   }
   * }
   * ```
   */
  onError?(error: unknown, context: PluginErrorContext): void;

  /**
   * Service keys this plugin instance provides in `setup()`. Absent means none.
   * `definePlugin` writes it from the declaration's `provides`; a raw plugin
   * object may set it as a plain field.
   */
  readonly provides?: readonly GwenPluginServiceKey[];

  /**
   * Checks the options this instance was created with. Returns the issues, or
   * `[]` when the options are valid. `definePlugin` writes it, bound to the
   * resolved options. It is not a lifecycle method: it never runs at the factory call.
   */
  readonly validateOptions?: () => readonly GwenConfigIssue[];

  /**
   * Extension surface this base provides. Not the package version.
   * `engine.use()` reads it when another plugin names this base as an object.
   */
  readonly extensionApi?: GwenExtensionApi;

  /**
   * State handed from the replaced plugin to this one.
   * Absent means this plugin starts with fresh state.
   */
  readonly hot?: GwenPluginHot;
}
