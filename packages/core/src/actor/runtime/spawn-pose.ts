/**
 * @file Writes the spawn pose of an entity, after its rows and before the actor factory: `set.at3d`
 * of `init` and the place over it through the 3D writer the run holds, else the 2D transform of
 * the place of `placeActor` / `useChildren().add`, else of `set.at`. A pool reuse with none of
 * them puts the 2D node at 0,0. The build flag `PREFAB_INIT` turns the pose of `init` off, not the
 * place.
 */

import type { GwenPluginEngine, SpawnPlace } from "@gwenjs/schema";

import { transformBridge } from "../../bridge/transform-bridge";
import { entityIndex, type EntityId } from "../../engine/engine-api";
import { afterPendingEntityOps } from "../../engine/engine-entities";
import { isChunkLoopOpen } from "../../engine/engine-internals";
import type {
  GwenEngineEcsFacet,
  GwenEngineHooksFacet,
  GwenEngineStatsFacet,
} from "../../engine/types/engine";
import { PREFAB_INIT } from "./define-prefab";
import { _applyTransformOpts } from "./place-write";

/** The engine a spawn pose is written on. */
export type PoseEngine = GwenPluginEngine &
  GwenEngineHooksFacet &
  GwenEngineStatsFacet &
  Pick<GwenEngineEcsFacet, "getPlacementBridge">;

/** Writes the pose of `set.at3d` on the entity `id`, each field of `place` over it. */
export type Pose3DWriter = (
  engine: PoseEngine,
  id: EntityId,
  pose: SpawnPose,
  place?: SpawnPlace,
) => void;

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

/** A slot taken again with no pose: its 2D node goes to 0,0, unrotated. None is added. */
function resetNode(engine: PoseEngine, idx: number): void {
  const owner = engine.tryInject("wasm:bridge");
  if (owner === undefined) return;
  const bridge = transformBridge(owner);
  if (bridge.hasEntityTransform(idx) !== true) return;
  bridge.setEntityLocalPosition(idx, 0, 0);
  bridge.setEntityLocalRotation(idx, 0);
}

/**
 * The closure lives here, not in `writeSpawnPose`: it holds numbers, not the run, which the next
 * spawn reuses.
 */
function deferNode(engine: PoseEngine, idx: number, x: number, y: number, rotation: number): void {
  afterPendingEntityOps(engine, () => writeNode(engine, idx, x, y, rotation));
}

/**
 * Write the spawn pose of `id`. Without `place`, `set.at` or `set.at3d`, a spawn writes nothing
 * and a reuse puts the 2D node at 0,0. Inside an open chunk loop a new entity exists only once the
 * loop ends, so the write waits behind its queued create.
 *
 * @param reuse - `id` is a live entity taken again, as a pool does: the write is immediate and a
 *   node it holds moves. The pool then writes the `scale` and the `parent` of `place`.
 * @param place - `at` and `rotation` beat the pose of `init`, field by field; `scale` and `parent`
 *   are its own. With `set.at3d` it goes to the 3D node, and the entity gets no 2D node.
 * @throws {GwenError} `CORE:INVALID_PARENT` when the parent of `place` cannot take the entity.
 */
export function writeSpawnPose(
  engine: PoseEngine,
  id: EntityId,
  run: SpawnPose | null,
  reuse: boolean,
  place?: SpawnPlace,
): void {
  if (PREFAB_INIT && run !== null && run.pose === 3) {
    run.write3d?.(engine, id, run, place);
    return;
  }
  if (place !== undefined) {
    // With `PREFAB_INIT` off there is no run, and the place stands alone.
    const base = run?.pose === 2 ? run : undefined;
    if (!reuse) {
      _applyTransformOpts(engine, engine.getPlacementBridge(), id, place, base);
      return;
    }
    const at = place.at;
    const x = at === undefined ? (base?.x ?? 0) : at[0];
    const y = at === undefined ? (base?.y ?? 0) : at[1];
    writeNode(engine, entityIndex(id), x, y, place.rotation ?? base?.rotation ?? 0);
    return;
  }
  if (!PREFAB_INIT || run === null || run.pose !== 2) {
    if (reuse) resetNode(engine, entityIndex(id));
    return;
  }
  const write = !reuse && isChunkLoopOpen(engine) ? deferNode : writeNode;
  write(engine, entityIndex(id), run.x, run.y, run.rotation);
}
