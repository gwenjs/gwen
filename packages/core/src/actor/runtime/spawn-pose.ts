/**
 * @file Writes the spawn pose of `init`, after the rows and before the actor factory: `set.at` as
 * the 2D transform of an entity, `set.at3d` through the 3D writer the run holds. Off with the
 * build flag `PREFAB_INIT`.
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

/** Writes the pose of `set.at3d` on the entity at `idx`. */
export type Pose3DWriter = (engine: PoseEngine, idx: number, pose: SpawnPose) => void;

/** The pose of one `init` run. */
export interface SpawnPose {
  /** The last pose call of `init`: 0 none, 2 `set.at`, 3 `set.at3d`. */
  pose: 0 | 2 | 3;
  x: number;
  y: number;
  z: number;
  /** Radians, of `set.at`. */
  rotation: number;
  /** The quaternion of `set.at3d`. */
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  /** `null` when this run can write no 3D pose: `set.at3d` then throws. */
  write3d: Pose3DWriter | null;
}

/** A node the entity already holds moves: a second add would replace it and drop its parent. */
function writeNode(engine: PoseEngine, idx: number, x: number, y: number, rotation: number): void {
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
function deferNode(engine: PoseEngine, idx: number, x: number, y: number, rotation: number): void {
  afterPendingEntityOps(engine, () => writeNode(engine, idx, x, y, rotation));
}

/**
 * Write the pose of `run` on `id`. Nothing without `set.at` or `set.at3d`. Inside an open chunk
 * loop a new entity exists only once the loop ends, so the write waits behind its queued create.
 *
 * @param reuse - `id` is a live entity taken again, as a pool does: the write is immediate.
 */
export function writeSpawnPose(
  engine: PoseEngine,
  id: EntityId,
  run: SpawnPose | null,
  reuse: boolean,
): void {
  if (!PREFAB_INIT || run === null || run.pose === 0) return;
  if (run.pose === 3) {
    run.write3d?.(engine, entityIndex(id), run);
    return;
  }
  const write = !reuse && isChunkLoopOpen(engine) ? deferNode : writeNode;
  write(engine, entityIndex(id), run.x, run.y, run.rotation);
}
