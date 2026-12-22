/**
 * @file Writes the pose of `set.at3d` as a 3D transform: on a new entity, where a node the entity
 * already holds keeps its pose, and on a slot a pool takes again, where it moves. Off with the
 * build flag `__GWEN_POSE3D__`, so a physics2d build holds no 3D op.
 */

import { transform3dBridge } from "../../bridge/transform3d-bridge";
import { afterPendingEntityOps } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import type { Pose3DWriter, PoseEngine, SpawnPose } from "./spawn-pose";

/** Undefined in tests and plain Node: on. */
const POSE3D: boolean = typeof __GWEN_POSE3D__ !== "undefined" ? __GWEN_POSE3D__ : true;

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
  if (!POSE3D) return null;
  return engine.tryInject("wasm:bridge")?.variant === "physics2d" ? null : write3D;
}

/**
 * The write of a pool reuse, at once even with a chunk loop open: the entity exists. The node takes
 * the pose at scale `1,1,1`, marked as a teleport. An entity with no node gets one. @internal
 */
export function movePose3D(engine: PoseEngine, idx: number, pose: SpawnPose): void {
  if (!POSE3D) return;
  const owner = engine.tryInject("wasm:bridge");
  if (owner === undefined) return;
  const bridge = transform3dBridge(owner);
  // One write per value, not an add then the setters: each fraction that crosses allocates.
  if (bridge.transform3dHas(idx) !== true) {
    bridge.transform3dAdd(idx, pose.x, pose.y, pose.z, pose.qx, pose.qy, pose.qz, pose.qw, 1, 1, 1);
    return;
  }
  bridge.transform3dSetPosition(idx, pose.x, pose.y, pose.z);
  bridge.transform3dSetRotation(idx, pose.qx, pose.qy, pose.qz, pose.qw);
  bridge.transform3dSetScale(idx, 1, 1, 1);
  bridge.transform3dMarkTeleport(idx);
}
