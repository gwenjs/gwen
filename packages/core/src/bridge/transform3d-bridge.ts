/**
 * @file Typed view of the 3D write and read exports of the raw WASM engine object.
 *
 * Kept apart from `transform-bridge.ts` so a 2D build, which never calls `useTransform3D()`,
 * holds none of these ops. Same contract as `transformBridge`: one view per raw engine object,
 * each export read when a method runs, an export an engine lacks is a no-op that returns
 * `undefined`.
 *
 * @internal Not exported from any package entry.
 */

import type { Op, RawEngineOwner } from "./transform-bridge.js";
import type { WasmEngine } from "./wasm-bridge-types.js";

/** The 3D transform exports the actor handle calls, as camelCase methods. */
export interface Transform3DBridge {
  readonly transform3dAdd: Op<"transform3d_add">;
  readonly transform3dHas: Op<"transform3d_has">;
  readonly transform3dReadWorld: Op<"transform3d_read_world">;
  readonly transform3dSetPosition: Op<"transform3d_set_position">;
  readonly transform3dSetRotation: Op<"transform3d_set_rotation">;
  readonly transform3dSetScale: Op<"transform3d_set_scale">;
  readonly transform3dSetParent: Op<"transform3d_set_parent">;
  readonly transform3dMarkTeleport: Op<"transform3d_mark_teleport">;
}

const views = new WeakMap<object, Transform3DBridge>();

function makeView(raw: Partial<WasmEngine>): Transform3DBridge {
  return {
    transform3dAdd: (index, x, y, z, qx, qy, qz, qw, sx, sy, sz) =>
      raw.transform3d_add?.(index, x, y, z, qx, qy, qz, qw, sx, sy, sz),
    transform3dHas: (index) => raw.transform3d_has?.(index),
    transform3dReadWorld: (index, ptr) => raw.transform3d_read_world?.(index, ptr),
    transform3dSetPosition: (index, x, y, z) => raw.transform3d_set_position?.(index, x, y, z),
    transform3dSetRotation: (index, qx, qy, qz, qw) =>
      raw.transform3d_set_rotation?.(index, qx, qy, qz, qw),
    transform3dSetScale: (index, sx, sy, sz) => raw.transform3d_set_scale?.(index, sx, sy, sz),
    transform3dSetParent: (child, parent) => raw.transform3d_set_parent?.(child, parent),
    transform3dMarkTeleport: (index) => raw.transform3d_mark_teleport?.(index),
  };
}

/**
 * The 3D transform view of the engine `owner` holds now. It calls `owner.engine()`, so it throws
 * where `engine()` throws. The view is the same object for the same raw engine.
 */
export function transform3dBridge(owner: RawEngineOwner): Transform3DBridge {
  const raw = owner.engine();
  let view = views.get(raw);
  if (view === undefined) {
    view = makeView(raw);
    views.set(raw, view);
  }
  return view;
}
