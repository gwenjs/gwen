import type { EntityId } from "./entity.js";
import type { EngineStateChangePayload } from "./engine-state.js";
import type { GwenHoldReason } from "./engine-time.js";
import type { GwenErrorTarget } from "./errors.js";
import type { GwenProvides } from "./plugin.js";
import type { ViewportRegion } from "./renderer.js";
import type { GwenSceneName } from "./scene-names.js";
import type { SceneStackEntry } from "./scene-nav.js";
import type { GwenZoneEvent } from "./zones.js";

/** Why a service value was stored or removed. */
export type ServiceChangeReason = "install" | "unuse" | "stop" | "overwrite" | "hot-replace";

/** One service change. `value` on `service:removed` is the value that was removed. */
export type ServiceChangeEvent = {
  [K in keyof GwenProvides]: {
    readonly key: K;
    readonly value: GwenProvides[K];
    readonly owner: string | undefined;
    readonly reason: ServiceChangeReason;
  };
}[keyof GwenProvides];

/**
 * Payload emitted with the `engine:error` hook when the frame loop catches an error.
 *
 * @example
 * ```typescript
 * engine.hooks.hook('engine:error', (payload) => {
 *   console.error(`[${payload.code}] ${payload.message}`, payload.cause)
 * })
 * ```
 */
export interface EngineErrorPayload {
  /** `error` isolates a target when one is set. `fatal` moves a non-terminal engine to `faulted`. `stop()` is not called. */
  readonly level: "error" | "fatal";
  /** Error code identifying the failure (e.g., `CORE:FRAME_LOOP_ERROR`). */
  readonly code: string;
  /** Human-readable message describing the error. */
  readonly message: string;
  /** The original thrown value, if any. */
  readonly cause?: unknown;
  /** Frame counter at the time of the error. */
  readonly frame?: number;
  /** Package or system that produced the event. */
  readonly source?: string;
  /** Owner of the failure, when identified. */
  readonly target?: GwenErrorTarget;
}

/**
 * Payload of the `plugin:error` hook.
 * Fired when a plugin lifecycle hook throws and the error is not recovered
 * via `context.recover()`.
 */
export interface PluginErrorEvent {
  pluginName: string;
  phase:
    | "setup"
    | "teardown"
    | "onBeforeUpdate"
    | "onUpdate"
    | "onAfterUpdate"
    | "onRender"
    | "hook";
  hook?: string;
  error: unknown;
  frame: number;
}

/**
 * Argument of a `scene:preload` handler.
 * Every handler for one preload runs in parallel.
 */
export interface ScenePreloadEvent {
  /** Scene being left. `null` when no scene is active. */
  readonly from: GwenSceneName | null;
  /** Scene being preloaded. */
  readonly to: GwenSceneName;
  /**
   * What the scene will be in `scene:stack` once it is in. `modal` or `passthrough`: it opens as an
   * overlay of this kind. `scene`: it loads as the base scene (first scene, `replace`, `back`, a
   * `push` of a scene with no `overlay`).
   * Required: code that builds a `ScenePreloadEvent` itself sets it.
   */
  readonly kind: SceneStackEntry["kind"];
  /**
   * Report work for one task key as `(task, loaded, total)`.
   * `loaded` is clamped into `[0, total]`.
   * A report with `total <= 0`, or a non-finite `loaded` or `total`, is ignored.
   * The published value is the aggregate whenever it rises and stays below `1`.
   * `1` is published once every handler has resolved (never on failure).
   * A report publishes only values below `1`.
   * @param task - Key that identifies this piece of work.
   * @param loaded - Units finished for `task`.
   * @param total - Units expected for `task`.
   */
  progress(task: string, loaded: number, total: number): void;
}

/**
 * Payload of `scene:preload:progress`.
 * The hook emits `0` first and `1` only after every `scene:preload` handler has resolved.
 * It never emits `1` when a handler fails.
 */
export interface ScenePreloadProgress {
  /** Scene being left. `null` when no scene is active. */
  readonly from: GwenSceneName | null;
  /** Scene being preloaded. */
  readonly to: GwenSceneName;
  /**
   * The published value is the aggregate whenever it rises and stays below `1`.
   * `1` is published once every handler has resolved (never on failure).
   */
  readonly progress: number;
}

/**
 * Core engine runtime hooks.
 *
 * Extensible map of all GWEN runtime hook event names to their handler signatures.
 * Populated by declaration merging. The core engine hooks are declared in this package.
 * Plugin packages add their own hooks the same way:
 * ```typescript
 * declare module "@gwenjs/schema" {
 *   interface GwenRuntimeHooks {
 *     "my-plugin:event": (payload: MyPayload) => void;
 *   }
 * }
 * ```
 */
export interface GwenRuntimeHooks {
  /** Fired once when `engine.start()` is called, after all plugins are set up. */
  "engine:init": () => void;
  /** Fired once when `engine.start()` begins the RAF loop. */
  "engine:start": () => void;
  /** Fired once when `engine.stop()` tears down the engine. */
  "engine:stop": () => void;
  /** Fired once per real lifecycle transition. Not fired for a no-op. */
  "engine:state-change": (payload: EngineStateChangePayload) => void;
  /** Fired when the first simulation hold is taken. `reasons` is a copy of the live reasons. */
  "engine:pause": (reasons: readonly GwenHoldReason[]) => void;
  /** Fired when the last simulation hold is released. `reasons` is empty. */
  "engine:resume": (reasons: readonly GwenHoldReason[]) => void;
  /** Fired when `timeScale` changes to another value. Not fired for the same value. */
  "engine:timescale": (scale: number, previous: number) => void;
  /** Fired after a zone changes status. A notification: nothing awaits it. */
  "zone:status": (event: GwenZoneEvent) => void;
  /** Fired after a plugin completes its `setup()` and is registered in the engine. */
  "plugin:registered": (pluginName: string) => void;
  /** Fired after a service value is stored. Not fired for an engine-owned key or an unchanged value. */
  "service:provided": (event: ServiceChangeEvent) => void;
  /** Fired after a service value is removed. `event.value` is the previous value. */
  "service:removed": (event: ServiceChangeEvent) => void;
  /** Fired at the start of every tick, before any phase runs. */
  "engine:tick": (dt: number) => void;
  /**
   * Fired after each simulation step.
   * In the variable loop this is after `engine:render`.
   * In fixed mode it is before the display frame's render.
   */
  "engine:afterTick": (dt: number) => void;
  /** Fired when a new entity is created. */
  "entity:spawn": (id: EntityId) => void;
  /** Fired when an entity is destroyed. */
  "entity:destroy": (id: EntityId) => void;
  /** Fired when the frame loop catches an unhandled error. */
  "engine:error": (payload: EngineErrorPayload) => void;
  /** Fired at Phase 2 of the frame loop — before physics. Replaces plugin.onBeforeUpdate(). */
  "engine:before-update": (dt: number) => void;
  /** Fired at Phase 6 of the frame loop — after physics. Replaces plugin.onUpdate(). */
  "engine:update": (dt: number) => void;
  /** Fired at Phase 7a of the frame loop — after update. Replaces plugin.onAfterUpdate(). */
  "engine:after-update": (dt: number) => void;
  /**
   * Fired once per display frame.
   * `alpha` is `1` when `physicsHz` is `0`.
   * In fixed mode it is the leftover fraction of a step, in `[0, 1)`.
   */
  "engine:render": (alpha: number) => void;
  /**
   * Fired when gwen-core linear memory grew, before the next frame phase.
   * `epoch` is the new per-engine epoch.
   */
  "engine:memory-grow": (info: { epoch: number; byteLength: number; frame: number }) => void;
  /** Fired by the router when a scene becomes active. Payload: scene name + optional navigation params. It notifies; not awaited. */
  "scene:enter": (name: GwenSceneName, params?: Record<string, unknown>) => void;
  /** Fired by the router before leaving a scene. Payload: scene name. */
  "scene:beforeLeave": (name: GwenSceneName) => void;
  /** Fired by the router after a scene is fully left. Payload: scene name. It notifies; not awaited. */
  "scene:leave": (name: GwenSceneName) => void;
  /** The stack of live scenes changed (an overlay opened or closed). Bottom first. It notifies; not awaited. */
  "scene:stack": (stack: readonly GwenSceneName[], entries: readonly SceneStackEntry[]) => void;
  /**
   * A `keepAlive` scene went to sleep. `entities` are the ones it owns, now dormant.
   * A plugin that holds a resource per entity (a physics body) stops it here.
   */
  "scene:sleep": (name: GwenSceneName, entities: ReadonlySet<EntityId>) => void;
  /** A sleeping scene woke. `entities` are the ones `scene:sleep` named. */
  "scene:wake": (name: GwenSceneName, entities: ReadonlySet<EntityId>) => void;
  /** A scene could not be entered. The half-built instance is already released. It notifies; not awaited. */
  "scene:error": (payload: { readonly scene: GwenSceneName; readonly error: unknown }) => void;
  /**
   * Fired by the router before the leave animation. Async — awaited before
   * `scene:beforeLeave`. Payload: { from, to }.
   */
  "scene:transition:leave": (payload: {
    from: GwenSceneName;
    to: GwenSceneName;
  }) => void | Promise<void>;
  /**
   * Fired by the router after `scene:enter`. Async — awaited after scene is active.
   * Payload: { from, to }.
   */
  "scene:transition:enter": (payload: {
    from: GwenSceneName;
    to: GwenSceneName;
  }) => void | Promise<void>;
  /**
   * Preload the scene named by `event.to`.
   * Handlers run in parallel.
   * Each calls `event.progress(task, loaded, total)` per task key.
   */
  "scene:preload": (event: ScenePreloadEvent) => void | Promise<void>;
  /**
   * The published value is the aggregate whenever it rises and stays below `1`.
   * `1` is published once every handler has resolved (never on failure).
   * Emits `0` first.
   * Emits `1` only after every `scene:preload` handler has resolved, never on failure.
   */
  "scene:preload:progress": (payload: ScenePreloadProgress) => void;
  /** Fired when a pooled actor is acquired again. The first acquire does not fire this hook. */
  "actor:enable": (entityId: bigint) => void;
  /** Fired when a pooled actor is released. */
  "actor:disable": (entityId: bigint) => void;

  /**
   * Fired when a plugin lifecycle hook throws and the error is not recovered
   * via `context.recover()`.
   */
  "plugin:error": (payload: PluginErrorEvent) => void;

  /** Fired when a viewport is first registered. */
  "viewport:add": (payload: { id: string; region: ViewportRegion }) => void;
  /** Fired when an existing viewport's region changes. */
  "viewport:resize": (payload: { id: string; region: ViewportRegion }) => void;
  /** Fired when a viewport is removed. */
  "viewport:remove": (payload: { id: string }) => void;

  /**
   * Fired when the active camera on a viewport changes from one entity to another.
   * Not fired on initial activation: use `camera:activate` for that.
   * `@gwenjs/camera-core` emits it. The render host draws the new camera with no blend.
   */
  "camera:switch": (payload: { viewportId: string; from: EntityId; to: EntityId }) => void;
}

/** Core namespaces. A plugin cannot emit these. Listen with `useHook`. */
export const GWEN_RESERVED_HOOK_NAMESPACES = Object.freeze([
  "engine",
  "entity",
  "scene",
  "plugin",
  "actor",
  "prefab",
  "service",
] as const);

/** One member of {@link GWEN_RESERVED_HOOK_NAMESPACES}. */
export type ReservedHookNamespace = (typeof GWEN_RESERVED_HOOK_NAMESPACES)[number];

/**
 * Framework namespaces. A plugin cannot emit these. Listen with `useHook`.
 * The owner of each name is a table of `@gwenjs/plugin-conformance`.
 */
export const GWEN_FRAMEWORK_HOOK_NAMESPACES = Object.freeze([
  "viewport",
  "camera",
  "physics",
  "physics3d",
] as const);

/** One member of {@link GWEN_FRAMEWORK_HOOK_NAMESPACES}. */
export type FrameworkHookNamespace = (typeof GWEN_FRAMEWORK_HOOK_NAMESPACES)[number];

/** `namespace:action`, both sides non-empty. A later colon stays in the action. */
export type IsHookName<K> = K extends `${infer NS}:${infer A}`
  ? NS extends ""
    ? false
    : A extends ""
      ? false
      : true
  : false;

/** Declared hook names that match {@link IsHookName}. */
export type GwenRuntimeHookName = {
  [K in keyof GwenRuntimeHooks]-?: IsHookName<K> extends true ? K : never;
}[keyof GwenRuntimeHooks];

/** Names a game may emit. Reserved namespaces stay on the engine. */
export type GwenUserHookName = Exclude<GwenRuntimeHookName, `${ReservedHookNamespace}:${string}`>;

/**
 * Keys that are malformed, reserved, or owned by a framework package.
 * Intersect a hook map with this to surface those keys as compile errors.
 */
export type HookMapKeyErrors<T> = {
  [K in keyof T as IsHookName<K> extends true
    ? K extends `${ReservedHookNamespace | FrameworkHookNamespace}:${string}`
      ? K
      : never
    : K]: `Hook "${K & string}" must be "namespace:action" in your own namespace; engine, entity, scene, plugin, actor, prefab and service are reserved for the engine; viewport, camera, physics and physics3d belong to framework packages`;
};
