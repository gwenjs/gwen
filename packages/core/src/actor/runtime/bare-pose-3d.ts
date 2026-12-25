/**
 * @file The 3D node of an actor with no prefab, placed with a three-number `at` on an engine with a
 * 3D transform: the pose of `set.at3d` over identity, and no 2D node. The entity is noted, so that a
 * later life of a pool keeps none of that pose.
 *
 * Every call sits under `__GWEN_ACTOR_PLACE_3D__` and `__GWEN_ACTOR_WITHOUT_PREFAB__`, written out
 * at the call: an imported constant is not folded by the game build, so the path would stay in a
 * bundle with a flag off.
 */

import type { SpawnPlace } from "@gwenjs/schema";

import type { EntityId } from "../../engine/engine-api";
import { unwrapEngine } from "../../engine/engine-local";
import { entityGeneration, entityIndex } from "../../types/entity";
import { isMarkerPrefab } from "./actor-marker";
import type { AnyPrefab } from "./define-prefab";
import type { PoseEngine, SpawnPose } from "./spawn-pose";
import { movePose3D, pose3DWriter } from "./spawn-pose-3d";

/** The pose each field of the place is written over. */
const IDENTITY: SpawnPose = {
  pose: 3,
  x: 0,
  y: 0,
  z: 0,
  rotation: 0,
  qx: 0,
  qy: 0,
  qz: 0,
  qw: 1,
  write3d: null,
};

/** Per engine, the entities placed here: generation by index. */
const noted = /* @__PURE__ */ new WeakMap<object, Map<number, number>>();

function note(engine: PoseEngine, id: EntityId): void {
  const key = unwrapEngine(engine);
  let entities = noted.get(key);
  if (entities === undefined) noted.set(key, (entities = new Map()));
  entities.set(entityIndex(id), entityGeneration(id));
}

/** True when `place` puts an entity of `prefab` here. False on an engine with no 3D transform. */
export function placesBare3D(
  engine: PoseEngine,
  prefab: AnyPrefab,
  place: SpawnPlace | undefined,
): boolean {
  return place?.at?.length === 3 && isMarkerPrefab(prefab) && pose3DWriter(engine) !== null;
}

/**
 * The 3D node of a new entity, as `write3D` writes it.
 * @throws {GwenError} `CORE:INVALID_PARENT` when the parent of `place` has no 3D node.
 */
export function writeBare3D(engine: PoseEngine, id: EntityId, place: SpawnPlace | undefined): void {
  pose3DWriter(engine)?.(engine, id, IDENTITY, place);
  note(engine, id);
}

/**
 * A slot a pool takes again. With three numbers its 3D node takes the place, and `true` comes back.
 * Else a node this path gave before goes to identity, at scale 1. `place.parent` is not read.
 */
export function reuseBare3D(
  engine: PoseEngine,
  id: EntityId,
  prefab: AnyPrefab,
  place: SpawnPlace | undefined,
): boolean {
  const idx = entityIndex(id);
  if (placesBare3D(engine, prefab, place)) {
    movePose3D(engine, idx, IDENTITY, place);
    note(engine, id);
    return true;
  }
  if (noted.get(unwrapEngine(engine))?.get(idx) === entityGeneration(id)) {
    movePose3D(engine, idx, IDENTITY);
  }
  return false;
}
