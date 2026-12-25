/**
 * @file Layout placement composables — `placeActor`, `placeGroup`, `placePrefab`.
 *
 * These composables are only valid inside a `defineLayout()` factory. They register
 * each placed entity with the active layout context so `LayoutHandle.dispose()` can
 * despawn the placed actors and destroy the other entities in one `bulk_destroy` WASM call.
 *
 * Architecture:
 * - `_withLayoutContext(fn)` sets a module-level context used by all composables.
 * - `_isInLayoutContext()` guards public composables; they throw if called outside.
 * - Each `place*` composable calls the appropriate spawn method then registers the
 *   entity ID with the active context.
 *
 * @example
 * ```typescript
 * export const MyLayout = defineLayout(() => {
 *   const player = placeActor(PlayerActor, { at: [0, 0], props: { hp: 100 } })
 *   const group  = placeGroup({ at: [200, 0] })
 *   const tile   = placePrefab(TilePrefab, { at: [0, 0], parent: group })
 *   return { player }
 * })
 * ```
 */

import { useEngine } from "../../engine/engine-local";
import type { PlaceHandle, ActorDefinition } from "./types";
import type { PrefabDefinition } from "./define-prefab";
import type { ComponentDef } from "../../system/runtime/define-system";
import type { EntityId } from "../../engine/engine-api";
import { entityIndex } from "../../engine/engine-api";
import { hasPlacer, spawnActorAt } from "./spawn-tuple";
import { _applyTransformOpts } from "./place-write";
import { spawnPrefabEntity } from "./prefab-init";
import { warnFlatZ } from "./flat-z-warning";
import { movePlaced3D } from "./spawn-pose-3d";
import { pendingSafeApi } from "./instance-api";
import type { PlacementBridge } from "../../engine/engine-types";
import { afterPendingEntityOps } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import { ContextSlot } from "../../engine/context-slot";
import { GwenContextError, GwenContextErrorCodes } from "../../engine/context";
import { GwenError } from "@gwenjs/schema";
import type { SpawnPlace } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated";

import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "../../engine/types/engine";
import type { GwenPluginEngine } from "@gwenjs/schema";

type EngineParts2 = GwenPluginEngine & GwenEngineHooksFacet & GwenEngineStatsFacet;

// ─── Layout context ───────────────────────────────────────────────────────────

/** State of the layout being built. `queue` is set only for a deferred (progressive) load. */
interface LayoutContext {
  readonly entities: EntityId[];
  readonly queue: Array<() => void> | undefined;
  /** Records an entity id as soon as it exists. Built once per layout, not per `place*` call. */
  readonly register: (entityId: EntityId) => void;
}

const _layoutCtx = /* @__PURE__ */ new ContextSlot<LayoutContext>();

/**
 * Run `fn` inside an active layout context.
 *
 * Immediate (default): each `place*` call spawns at once and its entity id lands in `entities`.
 * Deferred: each `place*` call records its spawn in `queue` (call order) and returns a handle
 * that is usable once that spawn has run. `entities` fills as the queued spawns run.
 *
 * @internal Used by `useLayout`.
 */
export function _withLayoutContext<T>(
  fn: () => T,
  options: { deferred?: boolean; entities?: EntityId[] } = {},
): { result: T; entities: EntityId[]; queue: Array<() => void> | undefined } {
  // The caller may pass `entities` so it still owns them when `fn` throws.
  const entities: EntityId[] = options.entities ?? [];
  const queue: Array<() => void> | undefined = options.deferred ? [] : undefined;
  const register = (entityId: EntityId): void => {
    entities.push(entityId);
  };
  const result = _layoutCtx.run({ entities, queue, register }, fn);
  return { result, entities, queue };
}

/**
 * Returns `true` if currently inside a `_withLayoutContext` call.
 * @internal
 */
export function _isInLayoutContext(): boolean {
  return _layoutCtx.isActive();
}

/**
 * Spawn now (immediate layout) or record the spawn (deferred layout).
 *
 * `build` calls `register` as soon as the entity exists, so an entity whose later setup
 * throws is already owned by the layout and gets destroyed with it.
 *
 * A deferred handle throws a coded error when read before its spawn has run.
 */
function _place<API>(
  composable: string,
  build: (register: (entityId: EntityId) => void) => PlaceHandle<API>,
): PlaceHandle<API> {
  const ctx = _layoutCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_LAYOUT_CONTEXT, composable);
  }
  const queue = ctx.queue;
  if (queue === undefined) {
    return build(ctx.register);
  }

  let spawned: PlaceHandle<API> | undefined;
  const spawnedHandle = (member: string): PlaceHandle<API> => {
    if (spawned === undefined) {
      throw new GwenError(
        CoreErrorCodes.LAYOUT_HANDLE_NOT_SPAWNED,
        `Layout handle member "${member}" was read before its entity was spawned.`,
        {
          composable: "useLayout",
          hint: __GWEN_DEV__
            ? "With useLayout({ chunkSize }) entities spawn one chunk per frame, after the layout factory returns. Read handles after load() resolves, or pass them only as parent to entities placed after them."
            : undefined,
        },
      );
    }
    return spawned;
  };
  queue.push(() => {
    spawned = build(ctx.register);
  });
  return {
    get entityId() {
      return spawnedHandle("entityId").entityId;
    },
    get api() {
      return spawnedHandle("api").api;
    },
    moveTo(pos) {
      spawnedHandle("moveTo()").moveTo(pos);
    },
    despawn() {
      spawnedHandle("despawn()").despawn();
    },
  };
}

// ─── WASM transform helpers ───────────────────────────────────────────────────

/**
 * Set the local position of an entity, on its 2D node, or on its 3D node when it has no 2D node
 * (`z` is 0 when left out). Inside an open chunk loop, an entity that does not exist yet moves
 * once the loop ends; an entity that exists moves at once.
 * @internal Used by the `place*` handles and `useChildren().add`.
 */
export function _moveEntity(
  engine: EngineParts2,
  bridge: PlacementBridge,
  entityId: EntityId,
  pos: [number, number] | [number, number, number],
): void {
  const [x = 0, y = 0, z = 0] = pos;
  const idx = entityIndex(entityId);
  if (isChunkLoopOpen(engine) && !engine.isAlive(entityId)) {
    deferMove(engine, bridge, idx, x, y, z);
    return;
  }
  writeMove(engine, bridge, idx, x, y, z);
}

/** One of the two writes changes nothing: an entity is moved on the node it holds. */
function writeMove(
  engine: EngineParts2,
  bridge: PlacementBridge,
  idx: number,
  x: number,
  y: number,
  z: number,
): void {
  bridge.set_entity_local_position(idx, x, y);
  movePlaced3D(engine, idx, x, y, z);
}

/** Queue the move behind the entity's queued create. Kept out of `_moveEntity`, see `deferTransform` in `place-write.ts`. */
function deferMove(
  engine: EngineParts2,
  bridge: PlacementBridge,
  idx: number,
  x: number,
  y: number,
  z: number,
): void {
  afterPendingEntityOps(engine, () => writeMove(engine, bridge, idx, x, y, z));
}

// ─── PlaceOptions ─────────────────────────────────────────────────────────────

/**
 * Options shared by all placement composables.
 */
export type PlaceOptions<Props> = Omit<SpawnPlace, "parent"> & {
  /** Parent handle — this entity's position is relative to the parent's world transform. */
  parent?: PlaceHandle<unknown>;
  /** Props forwarded to the actor or prefab at spawn time. */
  props?: Props;
};

// ─── placeGroup ───────────────────────────────────────────────────────────────

/**
 * Spawn a transform-only group entity — a virtual anchor with no visual representation.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_LAYOUT_CONTEXT` if called outside a `defineLayout()` factory.
 * @example
 * ```typescript
 * const MyLayout = defineLayout(() => {
 *   const group = placeGroup({ at: [100, 200] })
 *   return { group }
 * })
 * ```
 */
export function placeGroup(options: Omit<PlaceOptions<unknown>, "props"> = {}): PlaceHandle<void> {
  if (!_isInLayoutContext()) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_LAYOUT_CONTEXT, "placeGroup");
  }

  const engine = useEngine();
  return _place<void>("placeGroup", (register) => {
    const bridge = engine.getPlacementBridge();
    const entityId = engine.createEntity();
    register(entityId);
    _applyTransformOpts(engine, bridge, entityId, options);
    if (__GWEN_DEV__) warnFlatZ(engine, "placeGroup", options);
    return {
      entityId,
      api: undefined,
      moveTo(pos) {
        _moveEntity(engine, bridge, entityId, pos);
      },
      despawn() {
        engine.destroyEntity(entityId);
      },
    };
  });
}

// ─── placeActor ───────────────────────────────────────────────────────────────

/**
 * Spawn an actor and return a typed handle with access to the actor's public API.
 *
 * The place is written before the actor factory, so the factory reads it. `at` and `rotation`
 * beat the `set.at` pose of the prefab `init`, field by field; a field with neither is 0.
 * For a prefab with `set.at3d`, the place sets the 3D transform, field by field over that pose.
 * With no prefab, a three-number `at` sets it too, over identity, on an engine with a 3D transform.
 * A placement that fails creates no actor: no factory and no `onDestroy` run.
 * A plugin not built by `defineActor` is placed after its spawn.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_LAYOUT_CONTEXT` if called outside a `defineLayout()` factory.
 * @example
 * ```typescript
 * const MyLayout = defineLayout(() => {
 *   const player = placeActor(PlayerActor, { at: [0, 0], props: { hp: 100 } })
 *   return { player }
 * })
 * ```
 */
export function placeActor<Props, API>(
  actorDef: ActorDefinition<Props, API>,
  options: PlaceOptions<Props> = {},
): PlaceHandle<API> {
  if (!_isInLayoutContext()) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_LAYOUT_CONTEXT, "placeActor");
  }

  const engine = useEngine();
  return _place<API>("placeActor", (register) => {
    // A plugin with no placer is placed after its spawn.
    const late = !hasPlacer(actorDef._plugin);
    const entityId = spawnActorAt(actorDef._plugin, options.props, options);
    register(entityId);
    const bridge = engine.getPlacementBridge();
    if (late) {
      _applyTransformOpts(engine, bridge, entityId, options);
      if (__GWEN_DEV__) warnFlatZ(engine, actorDef.__actorName__, options);
    }

    const instance = actorDef._instances?.get(entityId);

    return {
      entityId,
      // Read through the instance: a factory deferred by an open chunk loop sets it at the loop end.
      get api() {
        return pendingSafeApi(instance, actorDef.__actorName__, "placeActor");
      },
      moveTo(pos) {
        _moveEntity(engine, bridge, entityId, pos);
      },
      despawn() {
        actorDef._plugin.despawn(entityId);
      },
    };
  });
}

// ─── placePrefab ──────────────────────────────────────────────────────────────

/**
 * Spawn a prefab entity. `init` of the prefab gets `props` and writes the rows before the entity
 * exists. A prefab without `init` takes no `props` and gets its defaults.
 *
 * The pose is written after the rows. `at` and `rotation` beat the `set.at` pose of `init`, field
 * by field; a field with neither is 0. A spawn that fails leaves no entity.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_LAYOUT_CONTEXT` if called outside a `defineLayout()` factory.
 * @throws {GwenError} `CORE:PREFAB_SET_UNKNOWN_COMPONENT`, `CORE:PREFAB_INIT_ASYNC` or
 *   `CORE:SPAWN_POSE_3D_UNAVAILABLE` from `init`. The error of `init` itself goes on unchanged.
 * @example
 * ```typescript
 * const MyLayout = defineLayout(() => {
 *   const tile = placePrefab(TilePrefab, { at: [0, 0] })
 *   return { tile }
 * })
 * ```
 */
export function placePrefab<E extends readonly ComponentDef[], P>(
  prefabDef: PrefabDefinition<E, P>,
  options: PlaceOptions<NoInfer<P>> = {},
): PlaceHandle<void> {
  if (!_isInLayoutContext()) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_LAYOUT_CONTEXT, "placePrefab");
  }

  const engine = useEngine();
  return _place<void>("placePrefab", (register) => {
    const { props } = options;
    const entityId = spawnPrefabEntity(engine, prefabDef, props, null, options);
    register(entityId);
    const bridge = engine.getPlacementBridge();

    return {
      entityId,
      api: undefined,
      moveTo(pos) {
        _moveEntity(engine, bridge, entityId, pos);
      },
      despawn() {
        engine.destroyEntity(entityId);
      },
    };
  });
}
