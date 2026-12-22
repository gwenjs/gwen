/**
 * @file Writes the spawn pose of `set.at` as the 2D transform of an entity, after its rows and
 * before the actor factory. Off with the build flag `PREFAB_INIT`.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";

import { transformBridge } from "../../bridge/transform-bridge";
import { entityIndex, type EntityId } from "../../engine/engine-api";
import { afterPendingEntityOps } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "../../engine/types/engine";
import { PREFAB_INIT } from "./define-prefab";

/** The engine a spawn pose is written on. */
export type PoseEngine = GwenPluginEngine & GwenEngineHooksFacet & GwenEngineStatsFacet;

/** The pose of one `init` run. */
export interface SpawnPose {
  /** True once `set.at` ran. */
  pose: boolean;
  x: number;
  y: number;
  /** Radians. */
  rotation: number;
}

/** A node the entity already holds moves: a second add would replace it and drop its parent. */
function writeNode(
  engine: PoseEngine,
  idx: number,
  x: number,
  y: number,
  rotation: number,
): void {
  const owner = engine.tryInject("wasm:bridge");
  if (owner === undefined) return;
  const bridge = transformBridge(owner);
  if (bridge.hasEntityTransform(idx) !== true) {
    bridge.addEntityTransform(idx, x, y, rotation, 1, 1);
    return;
  }
  bridge.setEntityLocalPosition(idx, x, y);
  bridge.setEntityLocalRotation(idx, rotation);
}

/**
 * The closure lives here, not in `writeSpawnPose`: it holds numbers, not the run, which the next
 * spawn reuses.
 */
function deferNode(
  engine: PoseEngine,
  idx: number,
  x: number,
  y: number,
  rotation: number,
): void {
  afterPendingEntityOps(engine, () => writeNode(engine, idx, x, y, rotation));
}

/**
 * Write the pose of `run` on `id`. Nothing without `set.at`. Inside an open chunk loop a new
 * entity exists only once the loop ends, so the write waits behind its queued create.
 *
 * @param reuse - `id` is a live entity taken again, as a pool does: the write is immediate.
 */
export function writeSpawnPose(
  engine: PoseEngine,
  id: EntityId,
  run: SpawnPose | null,
  reuse: boolean,
): void {
  if (!PREFAB_INIT || run === null || !run.pose) return;
  const write = !reuse && isChunkLoopOpen(engine) ? deferNode : writeNode;
  write(engine, entityIndex(id), run.x, run.y, run.rotation);
}
