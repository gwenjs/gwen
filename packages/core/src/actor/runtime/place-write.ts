/**
 * @file Writes the transform of a placed entity: position, rotation, scale and parent.
 */

import type { GwenPluginEngine, SpawnPlace } from "@gwenjs/schema";

import { placementBridge } from "../../bridge/transform-bridge";
import { getWasmBridge, WasmBridgeImpl } from "../../bridge/wasm-bridge";
import { entityIndex, type EntityId } from "../../engine/engine-api";
import { afterPendingEntityOps } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import type { PlacementBridge } from "../../engine/engine-types";
import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "../../engine/types/engine";

type EngineParts2 = GwenPluginEngine & GwenEngineHooksFacet & GwenEngineStatsFacet;

/**
 * Apply transform options (position, rotation, scale, parent) to an entity.
 * Registers the entity in the TransformSystem if any option is provided.
 *
 * The options are read at the call. Inside an open chunk loop the entity exists only once
 * the loop ends, so the write waits behind its queued create.
 * @internal Used by `placeActor`, `placeGroup`, `placePrefab`, and `useChildren`.
 */
export function _applyTransformOpts(
  engine: EngineParts2,
  bridge: PlacementBridge,
  entityId: EntityId,
  options: SpawnPlace,
): void {
  const [x = 0, y = 0] = options.at ?? [0, 0];
  const rotation = options.rotation ?? 0;
  const [sx, sy] = Array.isArray(options.scale)
    ? options.scale
    : [options.scale ?? 1, options.scale ?? 1];
  const idx = entityIndex(entityId);
  // Read now: a parent handle that is not spawned yet throws at the call, not at the loop end.
  const parentIdx = options.parent ? entityIndex(options.parent.entityId) : undefined;
  if (isChunkLoopOpen(engine)) {
    // A self-parent (a stale handle) is refused now, so the throw comes out at the call.
    if (parentIdx === idx) refuseSelfParent(engine, bridge, idx);
    deferTransform(engine, bridge, idx, x, y, rotation, sx, sy, parentIdx);
    return;
  }
  writeTransform(bridge, idx, x, y, rotation, sx, sy, parentIdx);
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
    engine.run(() => writeTransform(bridge, idx, x, y, rotation, sx, sy, parentIdx)),
  );
}

function writeTransform(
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
  if (parentIdx !== undefined) writeParent(bridge, idx, parentIdx);
}

function writeParent(bridge: PlacementBridge, idx: number, parentIdx: number): void {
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
