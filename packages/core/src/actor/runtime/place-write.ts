/**
 * @file Writes the transform of a placed entity: position, rotation, scale and parent. Under a
 * parent, its world pose is current at once. A leaf of the placement path: `place.ts` and
 * `spawn-pose.ts` import it.
 */

import type { GwenPluginEngine, SpawnPlace } from "@gwenjs/schema";

import { refreshWorldPose } from "../../bridge/history-snap";
import { placementBridge, transformBridge } from "../../bridge/transform-bridge";
import { getWasmBridge, WasmBridgeImpl } from "../../bridge/wasm-bridge";
import { entityIndex, type EntityId } from "../../engine/engine-api";
import { afterPendingEntityOps } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import type { PlacementBridge } from "../../engine/engine-types";
import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "../../engine/types/engine";

type EngineParts2 = GwenPluginEngine & GwenEngineHooksFacet & GwenEngineStatsFacet;

/** The `set.at` pose of a spawn, under the fields of its place. */
interface BasePose {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
}

/**
 * Write the transform of a place on an entity, and register it in the TransformSystem.
 * `at` and `rotation` come from `options`, else from `base`, else they are 0.
 *
 * The options are read at the call. Inside an open chunk loop the entity exists only once
 * the loop ends, so the write waits behind its queued create.
 * @internal Used by the `place*` composables, `useChildren` and the spawn pose.
 */
export function _applyTransformOpts(
  engine: EngineParts2,
  bridge: PlacementBridge,
  entityId: EntityId,
  options: SpawnPlace,
  base?: BasePose,
): void {
  const at = options.at;
  const x = at?.[0] ?? base?.x ?? 0;
  const y = at?.[1] ?? base?.y ?? 0;
  const rotation = options.rotation ?? base?.rotation ?? 0;
  const scale = options.scale ?? 1;
  const sx = typeof scale === "number" ? scale : scale[0];
  const sy = typeof scale === "number" ? scale : scale[1];
  const idx = entityIndex(entityId);
  // Read now: a parent handle that is not spawned yet throws at the call, not at the loop end.
  const parentIdx = options.parent ? entityIndex(options.parent.entityId) : undefined;
  if (isChunkLoopOpen(engine)) {
    // A self-parent (a stale handle) is refused now, so the throw comes out at the call.
    if (parentIdx === idx) refuseSelfParent(engine, bridge, idx);
    deferTransform(engine, bridge, idx, x, y, rotation, sx, sy, parentIdx);
    return;
  }
  writeTransform(engine, bridge, idx, x, y, rotation, sx, sy, parentIdx);
}

/**
 * Run the self-parent write now, which throws `CORE:INVALID_PARENT`. It needs a current engine,
 * and `add` can be called with none. Kept out of `_applyTransformOpts`, see `deferTransform`.
 */
function refuseSelfParent(engine: EngineParts2, bridge: PlacementBridge, idx: number): void {
  engine.run(() => writeParent(bridge, idx, idx));
}

/**
 * Queue the transform write behind the entity's queued create.
 *
 * The closures live here, not in `_applyTransformOpts`: a function whose variables a closure
 * captures allocates their context at every call, even when it creates no closure.
 */
function deferTransform(
  engine: EngineParts2,
  bridge: PlacementBridge,
  idx: number,
  x: number,
  y: number,
  rotation: number,
  sx: number,
  sy: number,
  parentIdx: number | undefined,
): void {
  // The loop usually ends with no current engine; the parent write calls getWasmBridge().
  afterPendingEntityOps(engine, () =>
    engine.run(() => writeTransform(engine, bridge, idx, x, y, rotation, sx, sy, parentIdx)),
  );
}

/**
 * Write the node, then its parent. Under a parent the world pose is refreshed too, so the actor
 * factory reads it rather than the local one. A root pays no bridge call for it.
 */
function writeTransform(
  engine: EngineParts2,
  bridge: PlacementBridge,
  idx: number,
  x: number,
  y: number,
  rotation: number,
  sx: number,
  sy: number,
  parentIdx: number | undefined,
): void {
  bridge.add_entity_transform(idx, x, y, rotation, sx, sy);
  if (parentIdx === undefined) return;
  writeParent(bridge, idx, parentIdx);
  // The engine of this entity, which need not be the current one.
  const owner = engine.tryInject("wasm:bridge");
  if (owner !== undefined) refreshWorldPose(owner, idx, transformBridge(owner));
}

/**
 * Sets the parent of a 2D node. `0xFFFFFFFF` detaches.
 * @internal Also used by a pool reuse.
 */
export function writeParent(bridge: PlacementBridge, idx: number, parentIdx: number): void {
  const owner = getWasmBridge();
  if (
    owner instanceof WasmBridgeImpl &&
    owner.isActive() &&
    Object.is(placementBridge(owner), bridge)
  ) {
    owner.setEntityParent(idx, parentIdx, false);
  } else {
    bridge.set_entity_parent(idx, parentIdx, false);
  }
}
