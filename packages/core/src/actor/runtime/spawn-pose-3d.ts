/**
 * @file Writes the spawn pose of `set.at3d` as the 3D transform of a new entity. A node the entity
 * already holds keeps its pose.
 */

import { transform3dBridge } from "../../bridge/transform3d-bridge";
import { afterPendingEntityOps } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import type { Pose3DWriter, PoseEngine, SpawnPose } from "./spawn-pose";

function writeNode(
  engine: PoseEngine,
  idx: number,
  x: number,
  y: number,
  z: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
): void {
  const owner = engine.tryInject("wasm:bridge");
  if (owner === undefined) return;
  transform3dBridge(owner).transform3dAdd(idx, x, y, z, qx, qy, qz, qw, 1, 1, 1);
}

/** The closure holds numbers, not the run, which the next spawn reuses. */
function deferNode(engine: PoseEngine, idx: number, pose: SpawnPose): void {
  const { x, y, z, qx, qy, qz, qw } = pose;
  afterPendingEntityOps(engine, () => writeNode(engine, idx, x, y, z, qx, qy, qz, qw));
}

/** Inside an open chunk loop the entity exists only once the loop ends. */
const write3D: Pose3DWriter = (engine, idx, pose) => {
  if (isChunkLoopOpen(engine)) {
    deferNode(engine, idx, pose);
    return;
  }
  writeNode(engine, idx, pose.x, pose.y, pose.z, pose.qx, pose.qy, pose.qz, pose.qw);
};

/** The 3D writer of `engine`, or `null` when it has no 3D transform (physics2d). @internal */
export function pose3DWriter(engine: PoseEngine): Pose3DWriter | null {
  return engine.tryInject("wasm:bridge")?.variant === "physics2d" ? null : write3D;
}
