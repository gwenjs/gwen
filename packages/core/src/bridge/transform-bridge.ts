/**
 * @file Typed view of the transform exports of the raw WASM engine object.
 *
 * Only the bridge layer calls `WasmBridge.engine()`. Actor and engine code call
 * {@link transformBridge} instead. One view exists per raw engine object, and it reads each
 * export when a method runs: an export an engine lacks is a no-op that returns `undefined`.
 * Parameter and return types come from the declared export signatures of `WasmEngine`.
 *
 * @internal Not exported from any package entry.
 */

import type { WasmEngine } from "./wasm-bridge-types.js";

/** Name of an export of `WasmEngine`. */
type ExportName = keyof WasmEngine;

/** The export `K`, made safe to call on an engine that lacks it. */
type Op<K extends ExportName> = WasmEngine[K] extends (...args: infer A) => infer R
  ? (...args: A) => R | undefined
  : never;

/** What the placement code reads: the raw names, resolved when called. */
export interface PlacementView {
  readonly add_entity_transform: WasmEngine["add_entity_transform"];
  readonly set_entity_parent: WasmEngine["set_entity_parent"];
  readonly set_entity_local_position: WasmEngine["set_entity_local_position"];
  /** Present when the engine had `bulk_destroy` as this view was made. */
  readonly bulk_destroy?: WasmEngine["bulk_destroy"];
}

/** The transform exports, as camelCase methods that take the entity index first. */
export interface TransformBridge {
  // 2D writes
  readonly addEntityTransform: Op<"add_entity_transform">;
  readonly setEntityParent: Op<"set_entity_parent">;
  readonly translateEntity: Op<"translate_entity">;
  readonly setEntityLocalPosition: Op<"set_entity_local_position">;
  readonly setEntityLocalRotation: Op<"set_entity_local_rotation">;
  readonly setEntityLocalScale: Op<"set_entity_local_scale">;
  readonly markEntityTeleport: Op<"mark_entity_teleport">;
  // 2D reads
  readonly getEntityWorldX: Op<"get_entity_world_x">;
  readonly getEntityWorldY: Op<"get_entity_world_y">;
  readonly getEntityWorldRotation: Op<"get_entity_world_rotation">;
  readonly getEntityLocalRotation: Op<"get_entity_local_rotation">;
  readonly hasEntityParent: Op<"has_entity_parent">;
  readonly hasEntityTransform: Op<"has_entity_transform">;
  // 3D
  readonly transform3dAdd: Op<"transform3d_add">;
  readonly transform3dHas: Op<"transform3d_has">;
  readonly transform3dReadWorld: Op<"transform3d_read_world">;
  readonly transform3dSetPosition: Op<"transform3d_set_position">;
  readonly transform3dSetRotation: Op<"transform3d_set_rotation">;
  readonly transform3dSetScale: Op<"transform3d_set_scale">;
  readonly transform3dMarkTeleport: Op<"transform3d_mark_teleport">;
  // frame
  readonly updateTransforms: Op<"update_transforms">;
  readonly transformHistoryCommit: Op<"transform_history_commit">;
  readonly transformHistoryPtr: Op<"transform_history_ptr">;
  readonly transform3dHistoryCommit: Op<"transform3d_history_commit">;
  readonly transform3dHistoryPtr: Op<"transform3d_history_ptr">;
  // placement
  readonly bulkDestroy: Op<"bulk_destroy">;
  /** The same exports under their raw names, for `PlacementBridge`. */
  readonly placement: PlacementView;
  /** True when the engine has the export now. */
  has(name: ExportName): boolean;
}

/** Anything that hands out the raw engine object: the bridge, or the frame loop's slice of it. */
export interface RawEngineOwner {
  engine(): Partial<WasmEngine>;
}

const views = new WeakMap<object, TransformBridge>();

function makeView(raw: Partial<WasmEngine>): TransformBridge {
  const bulkDestroy: Op<"bulk_destroy"> = (indices) => raw.bulk_destroy?.(indices);
  const rawNames: PlacementView = {
    add_entity_transform: (index, x, y, rotation, scaleX, scaleY) =>
      raw.add_entity_transform?.(index, x, y, rotation, scaleX, scaleY),
    set_entity_parent: (child, parent, keepWorldPos) =>
      raw.set_entity_parent?.(child, parent, keepWorldPos),
    set_entity_local_position: (index, x, y) => raw.set_entity_local_position?.(index, x, y),
  };
  const placement: PlacementView =
    raw.bulk_destroy === undefined ? rawNames : { ...rawNames, bulk_destroy: bulkDestroy };
  return {
    addEntityTransform: (index, x, y, rotation, scaleX, scaleY) =>
      raw.add_entity_transform?.(index, x, y, rotation, scaleX, scaleY),
    setEntityParent: (child, parent, keepWorldPos) =>
      raw.set_entity_parent?.(child, parent, keepWorldPos),
    translateEntity: (index, dx, dy) => raw.translate_entity?.(index, dx, dy),
    setEntityLocalPosition: (index, x, y) => raw.set_entity_local_position?.(index, x, y),
    setEntityLocalRotation: (index, rotation) => raw.set_entity_local_rotation?.(index, rotation),
    setEntityLocalScale: (index, scaleX, scaleY) =>
      raw.set_entity_local_scale?.(index, scaleX, scaleY),
    markEntityTeleport: (index) => raw.mark_entity_teleport?.(index),
    getEntityWorldX: (index) => raw.get_entity_world_x?.(index),
    getEntityWorldY: (index) => raw.get_entity_world_y?.(index),
    getEntityWorldRotation: (index) => raw.get_entity_world_rotation?.(index),
    getEntityLocalRotation: (index) => raw.get_entity_local_rotation?.(index),
    hasEntityParent: (index) => raw.has_entity_parent?.(index),
    hasEntityTransform: (index) => raw.has_entity_transform?.(index),
    transform3dAdd: (index, x, y, z, qx, qy, qz, qw, sx, sy, sz) =>
      raw.transform3d_add?.(index, x, y, z, qx, qy, qz, qw, sx, sy, sz),
    transform3dHas: (index) => raw.transform3d_has?.(index),
    transform3dReadWorld: (index, ptr) => raw.transform3d_read_world?.(index, ptr),
    transform3dSetPosition: (index, x, y, z) => raw.transform3d_set_position?.(index, x, y, z),
    transform3dSetRotation: (index, qx, qy, qz, qw) =>
      raw.transform3d_set_rotation?.(index, qx, qy, qz, qw),
    transform3dSetScale: (index, sx, sy, sz) => raw.transform3d_set_scale?.(index, sx, sy, sz),
    transform3dMarkTeleport: (index) => raw.transform3d_mark_teleport?.(index),
    updateTransforms: () => raw.update_transforms?.(),
    transformHistoryCommit: () => raw.transform_history_commit?.(),
    transformHistoryPtr: (buffer) => raw.transform_history_ptr?.(buffer),
    transform3dHistoryCommit: () => raw.transform3d_history_commit?.(),
    transform3dHistoryPtr: (buffer) => raw.transform3d_history_ptr?.(buffer),
    bulkDestroy,
    placement,
    has: (name) => raw[name] !== undefined,
  };
}

function viewOf(raw: Partial<WasmEngine>): TransformBridge {
  let view = views.get(raw);
  if (view === undefined) {
    view = makeView(raw);
    views.set(raw, view);
  }
  return view;
}

/**
 * The transform view of the engine `owner` holds now. It calls `owner.engine()`, so it throws
 * where `engine()` throws (disposed, poisoned, not initialised). The view is the same object
 * for the same raw engine, so a call allocates nothing.
 */
export function transformBridge(owner: RawEngineOwner): TransformBridge {
  return viewOf(owner.engine());
}

/**
 * The raw-name placement view of the engine `owner` holds now, or `undefined` when `engine()`
 * returns nothing. The view is the object `transformBridge(owner).placement` returns.
 */
export function placementBridge(owner: RawEngineOwner): PlacementView | undefined {
  const raw = owner.engine();
  return raw ? viewOf(raw).placement : undefined;
}
