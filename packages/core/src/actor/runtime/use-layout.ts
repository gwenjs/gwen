/**
 * @file `useLayout()` — composable for loading and disposing layout instances.
 *
 * A layout is loaded by executing its factory function inside both the engine context
 * and a layout context (`_withLayoutContext`). The resulting entity IDs are stored so
 * `dispose()` can despawn the placed actors (their `onDestroy` and `onCleanup` run) and destroy
 * the other entities in a single `bulk_destroy` WASM call.
 *
 * With `chunkSize: n` the factory still runs once, but the `place*` calls only record
 * their spawn. `load()` then spawns at most `n` of them per frame, on `engine:before-update`,
 * and resolves once every entity is alive.
 *
 * @example
 * ```typescript
 * const level = useLayout(Level1Layout, { lazy: true })
 * await level.load()
 * level.refs.player.api.takeDamage(10)
 * await level.dispose()
 * ```
 */

import { getCurrentScope } from "@gwenjs/kit";
import { useEngine } from "../../engine/engine-local";
import { popEngine, pushEngine } from "../../engine/engine-local";
import { toGwenWasmError } from "../../bridge/wasm-errors";
import { _withLayoutContext } from "./place";
import { actorTablesFor } from "./define-actor";
import { GwenError } from "@gwenjs/schema";
import { actorDev } from "./dev-seam.js";
import { CoreErrorCodes } from "../../errors.generated";
import { entityIndex } from "../../engine/engine-api";
import type { EntityId } from "../../engine/engine-api";
import type { LayoutDefinition, LayoutHandle, UseLayoutOptions, PlaceHandle } from "./types";
import { layoutAmbient } from "./layout-ambient.js";
import { assertNotInSceneFactory } from "../../context/scene-factory-mark.js";
import { scopeEndError } from "./handle-scope";

export { layoutAmbient };
export type { LayoutAmbient } from "./layout-ambient.js";

/**
 * Returns a handle for loading and disposing a layout instance.
 *
 * Must be called inside an active engine context (e.g. `engine.run()`, a `defineSystem()`
 * factory, or a plugin `setup()` callback).
 *
 * @param layoutDef - The layout definition produced by `defineLayout()`.
 * @param options   - `lazy`: defer load until `load()` is called.
 *                    `chunkSize`: spawn at most this many entities per frame (positive integer).
 * @returns A `LayoutHandle` with `load()`, `dispose()`, `refs`, and `active`.
 *
 * The layout belongs to the scope current when it is created, if any: its chunk hook pauses
 * and resumes with that scope, and the layout is disposed with it. A `load()` after that
 * scope was disposed spawns nothing.
 * @throws {GwenError} `CORE:INVALID_CHUNK_SIZE` if `chunkSize` is not a positive integer.
 * @throws {GwenActorError} `CORE:SCENE_SPAWN_IN_FACTORY` if a scene factory runs and `lazy` is not set. With `lazy`, `load()` rejects with it.
 *
 * @example
 * ```typescript
 * const world = useLayout(TownLayout, { lazy: true })
 * await world.load()
 * world.refs.innkeeper.api.startDialogue()
 * await world.dispose()
 * ```
 */
export function useLayout<Refs extends Record<string, PlaceHandle<unknown>>>(
  layoutDef: LayoutDefinition<Refs>,
  options: UseLayoutOptions = {},
): LayoutHandle<Refs> {
  // A load now creates actors: refused in a scene factory, before anything is made.
  if (!options.lazy) assertNotInSceneFactory("useLayout");
  const ambient = layoutAmbient.current;
  const chunkSize = options.chunkSize ?? ambient?.chunkSize;
  if (chunkSize !== undefined && !(Number.isInteger(chunkSize) && chunkSize > 0)) {
    throw new GwenError(
      CoreErrorCodes.INVALID_CHUNK_SIZE,
      `chunkSize must be a positive integer, received ${String(chunkSize)}.`,
      { composable: "useLayout" },
    );
  }

  const engine = useEngine("useLayout");
  const owner = getCurrentScope();

  let _active = false;
  /** Set by the owner scope's cleanup: the layout is gone for good and `load()` rejects. */
  let _ownerGone = false;
  let _refs: Refs = {} as Refs; // boundary: an empty record stands for Refs until the layout loads, because Refs is a generic record whose keys the layout creates
  let _entityIds: EntityId[] = [];
  /** Pending progressive load, shared by every `load()` call until it settles. */
  let _pending: Promise<void> | undefined;
  /** Stops the pending progressive load: unsubscribes the frame hook and settles `_pending`. */
  let _cancel: (() => void) | undefined;
  /** Dev only: the last hot reload threw, so the next one loads the handle again. */
  let _retry = false;

  /** One pass: run the factory, every `place*` call spawns at once. */
  function loadOnePass(): void {
    const previous = pushEngine(engine);
    // Owned from the first entity on, so a throwing factory or `place*` call can clean up.
    const entities: EntityId[] = [];
    _entityIds = entities;
    let result: Refs | undefined;
    try {
      result = _withLayoutContext(() => layoutDef._factory(), { entities }).result;
    } catch (error: unknown) {
      try {
        destroyIds(entities);
      } catch {
        /* keep the load error: it is the first failure */
      }
      throw error;
    } finally {
      popEngine(engine, previous);
    }
    if (result !== undefined) _refs = result;
    _active = true;
  }

  /**
   * Progressive: run the factory once with deferred `place*` calls, then spawn at most
   * `size` of them per `engine:before-update`. `refs` and `active` are set when the last
   * one has run.
   */
  function loadProgressive(size: number): Promise<void> {
    const previous = pushEngine(engine);
    let loaded: ReturnType<typeof _withLayoutContext<Refs>>;
    try {
      loaded = _withLayoutContext(() => layoutDef._factory(), { deferred: true });
    } finally {
      popEngine(engine, previous);
    }
    const { result, entities } = loaded;
    const queue = loaded.queue ?? [];
    _entityIds = entities;

    if (queue.length === 0) {
      if (result !== undefined) _refs = result;
      _active = true;
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      let next = 0;
      /**
       * Set by dispose(), engine.stop() or a failed spawn. The hook chain of a frame is built
       * before it runs, so a hook that was already unsubscribed can still fire once: it must
       * check this flag.
       */
      let cancelled = false;
      const stop = (): void => {
        cancelled = true;
        unhook();
        unhookStop();
        _cancel = undefined;
        _pending = undefined;
      };
      // Owned: the chunk hook pauses with the owner scope and goes with it.
      const chunkHook = (fn: () => void): (() => void) =>
        owner === null
          ? engine.hooks.hook("engine:before-update", fn)
          : owner.hook("engine:before-update", fn);
      const unhook = chunkHook(() => {
        if (cancelled || ambient?.held?.() === true) return;
        const slice = queue.slice(next, next + size);
        const frameEngine = pushEngine(engine);
        try {
          for (const spawn of slice) {
            spawn();
            next += 1;
            if (cancelled) break;
          }
        } catch (error: unknown) {
          stop();
          try {
            destroyIds(entities);
          } catch {
            /* keep the spawn error: it is the first failure */
          }
          reject(error);
          return;
        } finally {
          popEngine(engine, frameEngine);
        }
        if (cancelled) {
          // dispose() ran inside a spawn: the entity it was building is registered only now.
          // A frame hook must not throw: report a failed cleanup on the error bus instead.
          try {
            destroyIds(entities);
          } catch (error: unknown) {
            reportDisposeFailure(error);
          }
          return;
        }
        if (next < queue.length) return;
        if (result !== undefined) _refs = result;
        _active = true;
        stop();
        resolve();
      });
      // A stopped engine runs no more frames: settle like dispose().
      // engine.stop() must not reject because a layout failed to clean up.
      const unhookStop = engine.hooks.hook("engine:stop", () =>
        dispose().catch((error: unknown) => reportDisposeFailure(error)),
      );
      _cancel = () => {
        stop();
        resolve();
      };
    });
  }

  /**
   * Load the layout.
   *
   * Without `chunkSize`: one pass, entities are alive when the returned promise resolves.
   * With `chunkSize`: the promise resolves once the last chunk has spawned. A second call
   * while loading returns the same promise. `dispose()` or `engine.stop()` during the load
   * resolves it with the layout inactive.
   * Re-establishes the engine context even if called outside the original engine.run()
   */
  function load(): Promise<void> {
    try {
      assertNotInSceneFactory("LayoutHandle.load");
    } catch (error: unknown) {
      return Promise.reject(error);
    }
    // A layout whose owner scope ended, or sleeps, creates nothing: the rule of the spawn handles.
    if (owner !== null) {
      const refused = scopeEndError(owner, _ownerGone, "LayoutHandle.load");
      if (refused !== null) return Promise.reject(refused);
    }
    if (_active) return Promise.resolve();
    if (_pending !== undefined) return _pending;
    try {
      if (chunkSize === undefined) {
        loadOnePass();
        return Promise.resolve();
      }
      const loading = loadProgressive(chunkSize);
      // Only a load that subscribed to the frame hook is still pending.
      if (_cancel !== undefined) _pending = loading;
      return loading;
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }

  /** Report a cleanup failure that nobody awaits (frame hook, engine stop). */
  function reportDisposeFailure(error: unknown): void {
    engine.errors.emit({
      level: "error",
      code: CoreErrorCodes.LAYOUT_DISPOSE_FAILED,
      message: "[GWEN] useLayout: destroying the layout entities failed.",
      source: "useLayout",
      error,
    });
  }

  /** Destroy every entity spawned so far (see `destroyList`) and forget them. */
  function destroyOwned(): void {
    destroyIds(_entityIds);
  }

  /** Destroy `ids` (see `destroyList`) and empty the array in place, even if destroying throws. */
  function destroyIds(ids: EntityId[]): void {
    try {
      destroyList(ids);
    } finally {
      ids.length = 0;
    }
  }

  /**
   * Despawn the placed actors among `ids`, then bulk-destroy the other entities, even when a
   * despawn threw. Throws the first error once every id is handled.
   */
  function destroyList(ids: EntityId[]): void {
    if (ids.length === 0) return;
    const plain: EntityId[] = [];
    const failure = despawnActors(ids, plain);
    if (failure === undefined) {
      bulkDestroy(plain);
      return;
    }
    try {
      bulkDestroy(plain);
    } catch {
      /* keep the despawn error: it is the first failure */
    }
    throw failure.error;
  }

  /**
   * Despawn each actor among `ids` that is still registered on this engine (its `onDestroy` and
   * `onCleanup` run) and push the other ids to `plain`. Each despawn runs in its own try, so a
   * cleanup that throws leaves no other actor alive. The engine is current meanwhile: `despawn`
   * finds the actor's engine even with several engines and none current.
   * @returns The first despawn error, or `undefined` when none threw.
   */
  function despawnActors(ids: EntityId[], plain: EntityId[]): { error: unknown } | undefined {
    const actors = actorTablesFor(engine).actors;
    let failure: { error: unknown } | undefined;
    const outer = pushEngine(engine);
    try {
      for (const id of ids) {
        const actor = actors.get(id);
        if (actor === undefined) {
          plain.push(id);
          continue;
        }
        try {
          actor.despawn(id);
        } catch (error: unknown) {
          failure ??= { error };
        }
      }
    } finally {
      popEngine(engine, outer);
    }
    return failure;
  }

  /**
   * Destroy the ids among `ids` that are still alive in a single `bulk_destroy` WASM call, or one
   * by one without it. A dead id is skipped: `bulk_destroy` takes indices only, and an `onDestroy`
   * that spawned may have been given the index of an id despawned before.
   */
  function bulkDestroy(ids: EntityId[]): void {
    const alive = ids.filter((id) => engine.isAlive(id));
    if (alive.length > 0) {
      const bridge = engine.getPlacementBridge();
      if (bridge?.bulk_destroy) {
        const indices = new Uint32Array(alive.map((id) => entityIndex(id)));
        const impl = engine.tryInject("wasm:bridge");
        if (impl) {
          impl.bulkDestroy(indices);
        } else {
          try {
            bridge.bulk_destroy(indices);
          } catch (error: unknown) {
            throw toGwenWasmError(error, "bulk_destroy", () => undefined);
          }
        }
      } else {
        // Fallback: destroy entities one-by-one if bulk_destroy is not available
        for (const id of alive) {
          try {
            engine.destroyEntity(id);
          } catch {
            /* already destroyed */
          }
        }
      }
    }
  }

  /**
   * Dispose the layout: despawn the placed actors and bulk-destroy the other owned entities.
   * During a progressive load: stops further spawns, destroys what exists, and resolves
   * the pending `load()` with the layout inactive.
   * Rejects with the first error a cleanup threw, after every entity is handled.
   * Idempotent — safe to call on an already-inactive layout.
   */
  async function dispose(): Promise<void> {
    if (__GWEN_DEV__) _retry = false;
    if (!_active && _cancel === undefined) return;
    _cancel?.();
    try {
      destroyOwned();
    } finally {
      _refs = {} as Refs; // boundary: an empty record stands for Refs once the layout is disposed, because Refs is a generic record whose keys the layout created
      _active = false;
    }
  }

  const handle: LayoutHandle<Refs> = {
    get refs() {
      return _refs;
    },
    get active() {
      return _active;
    },
    load,
    dispose,
  };

  // Dev only: a hot swap reloads this handle when its layout changes.
  if (__GWEN_DEV__) {
    actorDev().trackLayout(layoutDef, engine, {
      async reload() {
        if (!_active && _cancel === undefined && !_retry) return "skipped";
        await dispose();
        // The new factory runs under the scene of the owner: it can read a `scene` store.
        const scene = owner?.meta.type === "scene" ? owner : owner?.owner;
        try {
          await (scene ? scene.run(load) : load());
        } catch (error: unknown) {
          engine.errors.emit({
            level: "error",
            code: CoreErrorCodes.LAYOUT_LOAD_FAILED,
            message: "[GWEN] useLayout: the layout load failed.",
            source: "useLayout",
            error,
          });
          _retry = true;
          return "failed";
        }
        return "loaded";
      },
    });
  }

  // Disposed with the scope that made it. A failed cleanup is reported: the scope's other
  // cleanups still run.
  owner?.onCleanup(() => {
    _ownerGone = true;
    dispose().catch((error: unknown) => reportDisposeFailure(error));
  });

  if (!options.lazy) {
    const loading = load();
    ambient?.track(loading);
    // Nobody awaits a non-lazy load: report a failure on the engine error bus.
    loading.catch((error: unknown) => {
      engine.errors.emit({
        level: "error",
        code: CoreErrorCodes.LAYOUT_LOAD_FAILED,
        message: "[GWEN] useLayout: the layout load failed.",
        source: "useLayout",
        error,
      });
    });
  }

  return handle;
}
