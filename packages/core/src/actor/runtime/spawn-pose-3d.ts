/**
 * @file Writes the pose of `set.at3d` as a 3D transform: on a new entity, under the fields of its
 * place, where a node the entity already holds keeps its pose, and on a slot a pool takes again,
 * where it moves, or goes back to the origin with no pose. Also the 3D half of `moveTo`. Off with the build flag `__GWEN_POSE3D__`, so a
 * physics2d build holds no 3D op.
 */

import { GwenError, type GwenPluginEngine, type SpawnPlace } from "@gwenjs/schema";

import { transformBridge } from "../../bridge/transform-bridge";
import { transform3dBridge } from "../../bridge/transform3d-bridge";
import type { EntityId } from "../../engine/engine-api";
import { afterPendingEntityOps, isAliveAfterPendingOps } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import { unwrapEngine } from "../../engine/engine-local";
import { CoreErrorCodes } from "../../errors.generated";
import { entityGeneration, entityIndex } from "../../types/entity";
import type { Pose3DWriter, PoseEngine, SpawnPose } from "./spawn-pose";

/** Undefined in tests and plain Node: on. */
const POSE3D: boolean = typeof __GWEN_POSE3D__ !== "undefined" ? __GWEN_POSE3D__ : true;

/** The queued 3D writes per engine, generation by index. A landed one stays true while alive. */
const queued3D = /* @__PURE__ */ new WeakMap<object, Map<number, number>>();

function noteQueued(engine: PoseEngine, id: EntityId): void {
  const key = unwrapEngine(engine);
  let writes = queued3D.get(key);
  if (writes === undefined) queued3D.set(key, (writes = new Map()));
  writes.set(entityIndex(id), entityGeneration(id));
}

/**
 * The slot of a live parent with a 3D node, now or queued. A queued entity is not in WASM, whose
 * slot may hold an older node. Throws `CORE:INVALID_PARENT` for any other parent: WASM ignores a
 * missing node, and the child would be a root.
 */
function parentSlot(engine: PoseEngine, child: EntityId, parent: EntityId): number {
  const idx = entityIndex(parent);
  if (isAliveAfterPendingOps(engine, parent)) {
    if (queued3D.get(unwrapEngine(engine))?.get(idx) === entityGeneration(parent)) return idx;
    const owner = engine.tryInject("wasm:bridge");
    if (engine.isAlive(parent) && owner && transform3dBridge(owner).transform3dHas(idx)) return idx;
  }
  throw new GwenError(
    CoreErrorCodes.INVALID_PARENT,
    `Entity ${entityIndex(child)} cannot be placed under entity ${idx}, which is destroyed or has no 3D transform.`,
  );
}

/** The node `write3D` builds. Reused, so an immediate write allocates nothing. */
const node = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, sx: 1, sy: 1, sz: 1, parent: -1 };

function writeNode(engine: PoseEngine, idx: number, n: typeof node): void {
  const owner = engine.tryInject("wasm:bridge");
  if (owner === undefined) return;
  const bridge = transform3dBridge(owner);
  bridge.transform3dAdd(idx, n.x, n.y, n.z, n.qx, n.qy, n.qz, n.qw, n.sx, n.sy, n.sz);
  if (n.parent >= 0) bridge.transform3dSetParent(idx, n.parent);
}

/** The closure holds a copy: the next spawn reuses `node`. */
function deferNode(engine: PoseEngine, idx: number): void {
  const held = Object.assign({}, node);
  afterPendingEntityOps(engine, () => writeNode(engine, idx, held));
}

/** Writes on `node` the pose of `set.at3d`, each field of `place` over it. */
function fillNode(pose: SpawnPose, place: SpawnPlace | undefined): void {
  const at = place?.at;
  node.x = at ? at[0] : pose.x;
  node.y = at ? at[1] : pose.y;
  node.z = at ? (at[2] ?? 0) : pose.z;
  const angle = place?.rotation;
  const kept = angle === undefined;
  node.qx = kept ? pose.qx : 0;
  node.qy = kept ? pose.qy : 0;
  node.qz = kept ? pose.qz : Math.sin(angle / 2);
  node.qw = kept ? pose.qw : Math.cos(angle / 2);
  const scale = place?.scale ?? 1;
  const flat = typeof scale !== "number";
  node.sx = flat ? scale[0] : scale;
  node.sy = flat ? scale[1] : scale;
  node.sz = flat ? 1 : scale;
}

/**
 * The one 3D node of a spawn: each field of `place` beats the pose of `set.at3d`. A bad parent
 * throws at the call. Inside an open chunk loop the entity exists only once the loop ends.
 */
const write3D: Pose3DWriter = (engine, id, pose, place) => {
  // First: it throws at the call, before `node` is touched.
  node.parent = place?.parent ? parentSlot(engine, id, place.parent.entityId) : -1;
  fillNode(pose, place);
  const idx = entityIndex(id);
  if (isChunkLoopOpen(engine)) {
    noteQueued(engine, id);
    deferNode(engine, idx);
    return;
  }
  writeNode(engine, idx, node);
};

/** The 3D writer of `engine`, or `null` when it has no 3D transform (physics2d). @internal */
export function pose3DWriter(engine: PoseEngine): Pose3DWriter | null {
  if (!POSE3D) return null;
  return engine.tryInject("wasm:bridge")?.variant === "physics2d" ? null : write3D;
}

/**
 * Throws `CORE:INVALID_PARENT` when `parent` is destroyed or has no 3D node, now or queued, as
 * a spawn does. A pool reuse calls it before it writes anything. @internal
 */
export function refuseParent3D(engine: PoseEngine, child: EntityId, parent: EntityId): void {
  if (POSE3D) parentSlot(engine, child, parent);
}

/** The 3D transform of `engine`, for the parent of a pool slot. @internal */
export function parentBridge3D(engine: PoseEngine) {
  if (!POSE3D) return undefined;
  const owner = engine.tryInject("wasm:bridge");
  return owner && transform3dBridge(owner);
}

/**
 * The write of a pool reuse, at once even with a chunk loop open: the entity exists. The node takes
 * the pose, each field of `place` over it, at the scale of `place` or `1,1,1`, marked as a
 * teleport. An entity with no node gets one. `place.parent` is not read. @internal
 */
export function movePose3D(
  engine: PoseEngine,
  idx: number,
  pose: SpawnPose,
  place?: SpawnPlace,
): void {
  if (!POSE3D) return;
  const owner = engine.tryInject("wasm:bridge");
  if (owner === undefined) return;
  const bridge = transform3dBridge(owner);
  fillNode(pose, place);
  const { x, y, z, qx, qy, qz, qw, sx, sy, sz } = node;
  // One write per value, not an add then the setters: each fraction that crosses allocates.
  if (bridge.transform3dHas(idx) !== true) {
    bridge.transform3dAdd(idx, x, y, z, qx, qy, qz, qw, sx, sy, sz);
    return;
  }
  bridge.transform3dSetPosition(idx, x, y, z);
  bridge.transform3dSetRotation(idx, qx, qy, qz, qw);
  bridge.transform3dSetScale(idx, sx, sy, sz);
  bridge.transform3dMarkTeleport(idx);
}

/**
 * A pool slot taken again with no pose: its 3D node goes to 0,0,0 with the identity quaternion,
 * marked as a teleport. The local scale stays. No node: none is added. @internal
 */
export function resetPose3D(engine: PoseEngine, idx: number): void {
  if (!POSE3D) return;
  const owner = engine.tryInject("wasm:bridge");
  if (owner === undefined) return;
  const bridge = transform3dBridge(owner);
  if (bridge.transform3dHas(idx) !== true) return;
  bridge.transform3dSetPosition(idx, 0, 0, 0);
  bridge.transform3dSetRotation(idx, 0, 0, 0, 1);
  bridge.transform3dMarkTeleport(idx);
}

/**
 * Sets the local position of the 3D node of an entity with no 2D node. Rotation, scale and parent
 * stay. An entity with a 2D node, or with no 3D node, is left as it is. @internal
 */
export function movePlaced3D(
  engine: GwenPluginEngine,
  idx: number,
  x: number,
  y: number,
  z: number,
): void {
  if (!POSE3D) return;
  const owner = engine.tryInject("wasm:bridge");
  if (owner === undefined || transformBridge(owner).hasEntityTransform(idx) === true) return;
  // No 3D node: WASM changes nothing.
  transform3dBridge(owner).transform3dSetPosition(idx, x, y, z);
}
