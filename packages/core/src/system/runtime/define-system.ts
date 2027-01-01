/**
 * Provides `defineSystem()` and the lifecycle composables (`onUpdate`, `onBeforeUpdate`,
 * `onAfterUpdate`, `onRender`) for writing game systems without class boilerplate.
 *
 * Systems register their lifecycle callbacks during a synchronous `setup()` phase.
 * Composables (`useEngine()`, `usePhysics2D()`, etc.) are resolved during setup
 * and remain available inside the registered callbacks.
 *
 * @example
 * ```typescript
 * export const playerSystem = defineSystem(() => {
 *   const input = useInput()         // resolved once at setup
 *   const physics = usePhysics2D()   // resolved once at setup
 *   const entities = useQuery([Position, PlayerTag])
 *
 *   onUpdate((dt) => {
 *     for (const e of entities.each()) {
 *       if (input.keyboard.isDown('ArrowRight')) {
 *         physics.setLinearVelocity(e.id, { x: 200 * dt, y: 0 })
 *       }
 *     }
 *   })
 * })
 * ```
 */

import { GwenError } from "@gwenjs/schema";
import type { ComponentDef } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated";
import { GwenContextError, GwenContextErrorCodes } from "../../engine/context";
import { useEngine } from "../../engine/engine-local";
import type {
  GwenPlugin,
  GwenProvides,
  GwenWasmModules,
  WasmModuleHandle,
} from "../../engine/engine-types";
import { ScopedHookable, releaseSlots, type HookSlots } from "../../hooks/scoped-hookable.js";
import { forgetTarget, isIsolated, targetFromScopeMeta } from "../../context/error-isolation.js";
import {
  DefinitionRecord,
  HOT_CONTROL,
  HOT_FACTORY,
  HOT_RECORD,
  systemDev,
  type HotControl,
  type RebuildResult,
  type RetiredSystem,
  type SystemInstall,
} from "./dev-seam.js";
import { GwenScope } from "../../context/scope.js";
import { frameSink, type FrameHook } from "../../context/frame-sink.js";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";
import { releaseChunkQuery, type Query } from "../../engine/chunk-query.js";
import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "../../engine/types/engine";

type EngineParts = GwenEngineHooksFacet & GwenEngineStatsFacet;

export type { ComponentDef } from "@gwenjs/schema";

// ─── Internal types ──────────────────────────────────────────────────────────

/** A frame update callback receiving delta time in seconds. */
type UpdateFn = (dt: number) => void;

/** A render callback. `alpha` is the display-frame interpolation factor. */
type RenderFn = (alpha: number) => void;

// ─── Lifecycle composables ───────────────────────────────────────────────────

/**
 * Hook `fn` on the frame phase `name` of the current system or actor.
 *
 * A scene factory run by `startScenes` collects it instead, with or without scene navigation: the
 * scene runtime hooks it after `onEnter` and unhooks it when the scene is left. Any other scope (a
 * plugin setup, a run-time call in `onEnter`) owns no frame loop and is rejected.
 *
 * @param composable - Public name reported in the error.
 * @throws {GwenContextError} `CORE:OUTSIDE_SYSTEM_CONTEXT` for any other scope.
 */
function hookFrame(composable: string, name: FrameHook, fn: (n: number) => void): void {
  const scope = GwenScope.current();
  if (scope?.meta.type === "system" || scope?.meta.type === "actor") {
    scope.hook(name, fn);
  } else if (scope === frameSink?.scope) {
    frameSink.add(name, fn);
  } else {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SYSTEM_CONTEXT, composable);
  }
}

/**
 * Registers a callback to run every frame during the `engine:before-update`
 * phase — before physics. Must be called synchronously inside a
 * {@link defineSystem} setup callback, a {@link defineActor} factory or a
 * scene factory (`defineScene`).
 *
 * @param fn - Callback receiving delta time in seconds.
 * @throws {GwenContextError} `CORE:OUTSIDE_SYSTEM_CONTEXT` outside a system, an actor factory or a scene factory run by `startScenes`.
 */
export function onBeforeUpdate(fn: UpdateFn): void {
  hookFrame("onBeforeUpdate", "engine:before-update", fn);
}

/**
 * Registers a callback to run every frame during the `engine:update` phase —
 * after physics. Must be called synchronously inside a {@link defineSystem}
 * setup callback, a {@link defineActor} factory or a scene factory
 * (`defineScene`).
 *
 * @param fn - Callback receiving delta time in seconds.
 * @throws {GwenContextError} `CORE:OUTSIDE_SYSTEM_CONTEXT` outside a system, an actor factory or a scene factory run by `startScenes`.
 */
export function onUpdate(fn: UpdateFn): void {
  hookFrame("onUpdate", "engine:update", fn);
}

/**
 * Registers a callback to run every frame during the `engine:after-update`
 * phase. Must be called synchronously inside a {@link defineSystem} setup
 * callback, a {@link defineActor} factory or a scene factory (`defineScene`).
 *
 * @param fn - Callback receiving delta time in seconds.
 * @throws {GwenContextError} `CORE:OUTSIDE_SYSTEM_CONTEXT` outside a system, an actor factory or a scene factory run by `startScenes`.
 */
export function onAfterUpdate(fn: UpdateFn): void {
  hookFrame("onAfterUpdate", "engine:after-update", fn);
}

/**
 * Registers a callback to run once per display frame during `engine:render`.
 * `alpha` is the interpolation factor, not a delta time. Must be called
 * synchronously inside a {@link defineSystem} setup callback, a
 * {@link defineActor} factory or a scene factory (`defineScene`).
 *
 * @param fn - Render callback. Receives `alpha`.
 * @throws {GwenContextError} `CORE:OUTSIDE_SYSTEM_CONTEXT` outside a system, an actor factory or a scene factory run by `startScenes`.
 */
export function onRender(fn: RenderFn): void {
  hookFrame("onRender", "engine:render", fn);
}

// ─── DiscoverablePlugin ───────────────────────────────────────────────────────

/**
 * Extension of {@link GwenPlugin} produced by `defineSystem()`.
 *
 * Adds a `_discover()` method used by `useSystem()` to run the system's setup
 * function in collect mode (no-op frame callbacks, active engine context) so
 * that `useActor()` calls inside the factory register their actor plugins as
 * scene dependencies before the bootstrap installs anything via `engine.use()`.
 *
 * @internal
 */
export interface DiscoverablePlugin extends GwenPlugin {
  /**
   * Run the system setup in collect mode.
   *
   * Frame-phase callbacks (`onUpdate`, `onBeforeUpdate`, `onAfterUpdate`,
   * `onRender`) are no-ops. All other composables (`useActor`, `useQuery`,
   * `useService`) execute normally inside the active engine context.
   *
   * Must be called inside an active engine context (e.g. from within
   * `engine.run()`). `useSystem()` calls this automatically.
   *
   * **Note:** The system setup runs twice — once in collect mode and once
   * during `engine.use()`. Side-effect-free composables are unaffected.
   * A `console.log` inside the setup function will print twice; this is
   * documented behaviour.
   */
  _discover(): void;

  /**
   * Pause the system's ScopedHookable, silencing all registered frame handlers.
   * Called by `SystemHandle.pause()`.
   * @internal
   */
  _pause(): void;

  /**
   * Resume the system's ScopedHookable, re-enabling frame handlers.
   * Called by `SystemHandle.resume()`.
   * @internal
   */
  _resume(): void;

  /**
   * True while this system's scope is in `engine.isolated()`.
   * `resume()` does not clear it.
   * @internal
   */
  _isIsolated(): boolean;
}

// ─── defineSystem ─────────────────────────────────────────────────────────────

/** Dev only: a run says one nameless system, not each. */
let namelessSaid = false;

/** Stands in for the setup of a named system defined without one. Throws when the system is set up. */
function missingSetup(): never {
  throw new GwenError(
    CoreErrorCodes.DEFINITION_INCOMPLETE,
    "defineSystem(name, setup) needs a setup function as second argument.",
    { composable: "defineSystem" },
  );
}

/**
 * Dispose a scope that is given up: a retired one, or the one of a setup that threw. A cleanup
 * that throws stops nothing: the first error goes on the bus, once, under `hook`.
 */
function disposeOrReport(
  scope: GwenScope | null,
  engine: EngineParts | null,
  name: string,
  hook: "setup" | "hot-replace",
): void {
  try {
    scope?.dispose();
  } catch (error) {
    if (engine !== null) emitHookFailure(engine, `system:${name}`, hook, error);
  }
}

/**
 * Defines a game system using the composable pattern.
 *
 * Returns a **factory function** that, when called with its dependency arguments,
 * produces a {@link GwenPlugin} ready to be passed to `useSystem()`.
 *
 * The factory form enables typed dependency injection: systems declare their
 * dependencies as parameters and receive them from the scene, keeping systems
 * decoupled from concrete actor types.
 *
 * The setup function runs **once** when the plugin is registered via `engine.use()`.
 * During setup the engine context is active — composables (`useEngine()`,
 * `useQuery()`, `useService()`, `useActor()`) may be called to capture references
 * used inside the registered lifecycle callbacks.
 *
 * A setup that throws leaves nothing behind: its hooks and timers are removed, its `onCleanup`
 * callbacks run once, and the caller gets the same error. A cleanup that throws then is emitted
 * once on `engine.errors` (`CORE:PLUGIN_RUNTIME_ERROR`, source `system:<name>`, hook `setup`). The
 * same plugin can be set up again.
 *
 * **Naming:** prefer one of these two forms so the engine can identify the system:
 * - `export const ScoreSystem = defineSystem('ScoreSystem', () => { ... })` — explicit name
 * - With the Vite plugin, the name is injected automatically from the exported variable.
 *
 * @param nameOrSetup - System name string **or** setup function (single-arg form).
 * @param setup       - Setup function when the first arg is a name string.
 * @returns A factory function. Calling the factory with dependency arguments
 *          produces a {@link GwenPlugin}.
 * @throws {GwenError} code `CORE:DEFINITION_INCOMPLETE`, when the system is set up,
 *   if `defineSystem(name)` was called without the setup function. Before this check
 *   the set-up threw a `TypeError`.
 *
 * @example
 * ```typescript
 * // Zero-dependency system
 * export const MovementSystem = defineSystem(() => {
 *   const entities = useQuery([Position, Velocity])
 *   onUpdate((dt) => {
 *     for (const entity of entities.each()) {
 *       Position.x[entity.id] += Velocity.x[entity.id] * dt
 *     }
 *   })
 * })
 * // Usage: useSystem(MovementSystem())
 *
 * // System with dependency injection
 * export const CombatSystem = defineSystem((player: PlayerAPI) => {
 *   onUpdate(() => player.takeDamage(10))
 * })
 * // Usage: useSystem(CombatSystem(player))
 * ```
 */
export function defineSystem<Args extends unknown[]>(
  name: string,
  setup: (...args: Args) => void,
): (...args: Args) => DiscoverablePlugin;
export function defineSystem<Args extends unknown[]>(
  setup: (...args: Args) => void,
): (...args: Args) => DiscoverablePlugin;
/* @__NO_SIDE_EFFECTS__ */
export function defineSystem<Args extends unknown[]>(
  nameOrSetup: string | ((...args: Args) => void),
  maybeSetup?: (...args: Args) => void,
): (...args: Args) => DiscoverablePlugin {
  const named = typeof nameOrSetup === "string";
  const systemName = named ? nameOrSetup : nameOrSetup.name || "";
  const setupTemplate = named ? (maybeSetup ?? missingSetup) : nameOrSetup;

  // Dev only, once: a package that is not compiled can define hundreds of them.
  if (__GWEN_DEV__ ? !systemName && !namelessSaid : false) {
    namelessSaid = true;
    // eslint-disable-next-line no-console
    console.warn(
      "[GWEN] defineSystem() called without a name. " +
        "Pass a name as first argument: defineSystem('mySystem', () => { ... }). " +
        "This line is said once.",
    );
  }

  const pluginName = systemName || "anonymous-system";
  // Dev only: a production build builds no record.
  const record = __GWEN_DEV__ ? new DefinitionRecord<Args>(pluginName, setupTemplate) : null;

  const factory = (...args: Args): DiscoverablePlugin => {
    let _scope: ScopedHookable | null = null;
    let _gwenScope: GwenScope | null = null;
    let _engine: EngineParts | null = null;
    let _discovered = false;
    // Dev only: what a hot swap needs. Unused in a production build.
    let _install: SystemInstall<Args> | null = null;
    let _root: HotControl | null = null;
    let _forward: DiscoverablePlugin | null = null;
    let _parked: RetiredSystem | null = null;
    let _keepId: string | undefined;

    /** Create the scope and run the setup. `adopt` carries the slots of a swapped-out body. */
    const begin = (adopt?: HookSlots): void => {
      const engine = useEngine();
      _engine = engine;
      _scope = new ScopedHookable(engine.hooks, adopt);
      const meta: { type: "system"; name: string; id?: string } = {
        type: "system",
        name: pluginName,
      };
      // Dev only: a swapped body keeps the scope id of the one it replaces.
      if (__GWEN_DEV__) {
        if (_keepId !== undefined) meta.id = _keepId;
      }
      _gwenScope = new GwenScope(
        engine,
        meta,
        null,
        _scope, // Pass _scope so pause/resume work correctly
      );
      // Dev only: a save since this factory was made gives it the setup to run.
      _gwenScope.run(() =>
        (__GWEN_DEV__ ? (record?.latest ?? setupTemplate) : setupTemplate)(...args),
      );
    };

    /** The first setup of this instance. A swap calls `begin` itself: it keeps the hook slots. */
    const start = (): void => {
      try {
        begin();
      } catch (error) {
        const failed = _gwenScope;
        _scope = _gwenScope = null;
        _discovered = false;
        disposeOrReport(failed, _engine, pluginName, "setup");
        throw error;
      }
    };

    /** Record this instance on its definition and on its engine. */
    const track = (): void => {
      const id = _gwenScope?.meta.id;
      const engine = useEngine();
      if (id === undefined || control === null || record === null) return;
      _install = {
        id,
        engine,
        args,
        control,
        root: _root ?? control,
        again: () => factory(...args),
      };
      record.installs.add(_install);
      if (!engine.disposables.closed) {
        systemDev().track(engine, { id, name: pluginName, scope: _scope, install: _install });
      }
    };

    const untrack = (): void => {
      if (_install === null) return;
      record?.installs.delete(_install);
      systemDev().untrack(_install.engine, _install.id);
      _install = null;
    };

    /** Drop the isolation entry of a failed swap. */
    const dropIsolation = (): void => {
      const id = _gwenScope?.meta.id;
      if (id !== undefined && _engine !== null) forgetTarget(_engine, id);
    };

    // Dev only: a production build builds no control.
    const control: HotControl | null = __GWEN_DEV__
      ? {
          retire(): RetiredSystem {
            untrack();
            const parked = _parked;
            if (parked !== null) {
              _parked = null;
              dropIsolation();
              return parked;
            }
            const retired = {
              slots: _scope?.handOff() ?? new Map(),
              paused: _scope?.pausedOnItsOwn === true,
              id: _gwenScope?.meta.id,
              owner: _gwenScope?.owner ?? null,
            };
            _scope = null;
            const gwenScope = _gwenScope;
            _gwenScope = null;
            disposeOrReport(gwenScope, _engine, pluginName, "hot-replace");
            return retired;
          },

          rebuild(from: RetiredSystem, root: HotControl): RebuildResult {
            _root = root;
            try {
              _keepId = from.id;
              // Born under the old owner again: a `scene` store read in setup finds its scene.
              if (from.owner === null) begin(from.slots);
              else from.owner.run(() => begin(from.slots));
            } catch (error) {
              // The scope may hold a half-run setup. Park every slot and dispose the rest.
              _parked = { ...from, slots: _scope?.park() ?? from.slots };
              _scope = null;
              disposeOrReport(_gwenScope, _engine, pluginName, "hot-replace");
              track();
              const meta = _gwenScope?.meta;
              if (meta === undefined) throw error;
              return { ok: false, error, target: targetFromScopeMeta(meta) };
            }
            _scope?.finishAdopt();
            if (from.paused) _scope?.pause();
            track();
            return { ok: true };
          },

          redirect(to: DiscoverablePlugin): void {
            _forward = to;
          },
        }
      : null;

    const plugin: DiscoverablePlugin = {
      name: pluginName,

      setup(engine): void {
        if (_discovered) return;
        // A swapped-in body stays installed after a teardown: a later setup runs the newest body.
        if (__GWEN_DEV__) {
          if (_forward !== null) {
            void _forward.setup(engine);
            return;
          }
        }
        start();
        if (__GWEN_DEV__) track();
      },

      _discover(): void {
        // A swapped plugin used again: the body that replaced it starts.
        if (__GWEN_DEV__) {
          if (_forward !== null) return _forward._discover?.();
        }
        _discovered = true;
        start();
        if (__GWEN_DEV__) track();
      },

      teardown(): void {
        if (__GWEN_DEV__) {
          if (_forward !== null) {
            _forward.teardown?.();
            return;
          }
          if (_install !== null) systemDev().dropTiming(_install.engine, _install.id);
          untrack();
          if (_parked !== null) {
            releaseSlots(_parked.slots);
            _parked = null;
            dropIsolation();
          }
        }
        _scope?.dispose();
        _scope = null;
        _gwenScope?.dispose();
        _gwenScope = null;
      },

      _pause(): void {
        if (__GWEN_DEV__) {
          if (_forward !== null) return _forward._pause();
          if (_parked !== null) _parked.paused = true;
        }
        _scope?.pause();
      },

      _resume(): void {
        if (__GWEN_DEV__) {
          if (_forward !== null) return _forward._resume();
          if (_parked !== null) _parked.paused = false;
        }
        _scope?.resume();
      },

      _isIsolated(): boolean {
        if (__GWEN_DEV__) {
          if (_forward !== null) return _forward._isIsolated();
        }
        const id = _gwenScope?.meta.id;
        if (!id || !_engine) return false;
        return isIsolated(_engine, id);
      },

      // NO onBeforeUpdate / onUpdate / onAfterUpdate / onRender methods.
      // Dispatch goes through engine.hooks → scope → registered handlers.
    };

    if (control !== null) {
      Object.defineProperty(plugin, HOT_CONTROL, { value: control });
      Object.defineProperty(plugin, HOT_FACTORY, { value: factory });
    }
    return plugin;
  };
  // Hot swaps and dev tooling read the factory name.
  Object.defineProperty(factory, "name", { value: pluginName });
  if (record !== null) Object.defineProperty(factory, HOT_RECORD, { value: record });
  return factory;
}

// ─── useQuery ─────────────────────────────────────────────────────────────────

export type { Query, QueryChunk, ChunkColumns, EntityAccessor, LiveQuery } from "@gwenjs/schema";

/**
 * Defines a chunk query inside a {@link defineSystem} setup callback.
 *
 * Iteration yields chunks whose rows match every supplied component.
 * `first()`, `find(test)` and `some(test)` stop at the first matching entity.
 * `each()` yields one accessor per matching entity, with the same rules as
 * `createLiveQuery`.
 *
 * @param components - List of component definitions to match
 * @param cacheKey - Optional cache key. It is no longer injected by any plugin.
 *                   Internal — do not pass manually.
 * @returns A chunk query. Column arrays are read with `chunk.get`. Accessors come from `each()`.
 *
 * @throws {GwenContextError} If called outside an active engine context
 *
 * @example
 * ```typescript
 * defineSystem(() => {
 *   const enemies = useQuery([Position, EnemyTag])
 *
 *   onUpdate(() => {
 *     for (const chunk of enemies) {
 *       const pos = chunk.get(Position)
 *       pos.x[0] += 1
 *     }
 *   })
 * })
 * ```
 */
export function useQuery<const C extends readonly ComponentDef[]>(
  components: C,
  cacheKey?: string,
): Query<C> {
  const engine = useEngine("useQuery");
  const query = engine.createQuery(components, cacheKey);
  GwenScope.current()?.onCleanup(() => {
    releaseChunkQuery(query);
  });
  return query;
}

// ─── useService ───────────────────────────────────────────────────────────────

/**
 * Resolves a service registered via {@link GwenEngine.provide} inside the current engine context.
 *
 * This composable is the primary way to access plugin services from within a
 * {@link defineSystem} setup callback. Plugin packages extend the {@link GwenProvides}
 * interface via declaration merging to expose fully-typed, zero-cast service keys.
 *
 * The key must be declared on {@link GwenProvides}. There is no string fallback.
 *
 * @typeParam K - A key of the augmented {@link GwenProvides} map
 * @param key - The service key as registered with `engine.provide(key, value)`
 * @returns The service registered under `key`
 *
 * @throws {GwenContextError} If called outside an active engine context
 * @throws {GwenPluginNotFoundError} If no service has been registered under `key`
 *
 * @example
 * ```typescript
 * // 1. Plugin extends GwenProvides (declaration merging):
 * declare module '@gwenjs/schema' {
 *   interface GwenProvides {
 *     physics2d: Physics2DAPI
 *   }
 * }
 *
 * // 2. Plugin registers the service during setup:
 * engine.provide('physics2d', physicsAPI)
 *
 * // 3. System resolves at setup time — fully typed, no cast:
 * export const movementSystem = defineSystem(() => {
 *   const physics = useService('physics2d') // inferred as Physics2DAPI
 *
 *   onUpdate((dt) => {
 *     physics.step(dt)
 *   })
 * })
 * ```
 *
 */
export function useService<K extends keyof GwenProvides>(key: K): GwenProvides[K] {
  if (__GWEN_DEV__) systemDev().noteServiceReader(key);
  return useEngine("useService").inject(key);
}

// ─── useWasmModule ────────────────────────────────────────────────────────────

/**
 * Returns the handle for a WASM module loaded via the engine.
 *
 * In most cases you should use the plugin's composable (e.g. `usePhysics2D()`)
 * instead of this low-level accessor.
 *
 * @param name - The module name as registered with the engine
 * @returns The WASM module exports
 * @throws {GwenContextError} If called outside an active engine context
 *
 * @example
 * ```typescript
 * const wasm = useWasmModule('pathfinder')
 * wasm.exports.findPath(fromX, fromY, toX, toY)
 * ```
 */
export function useWasmModule<K extends keyof GwenWasmModules>(
  name: K,
): WasmModuleHandle<GwenWasmModules[K]> {
  const engine = useEngine("useWasmModule");
  return engine.getWasmModule(name);
}
