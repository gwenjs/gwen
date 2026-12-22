/**
 * @file The parent a place gives a pooled slot. It lasts one life: the next reuse detaches the
 * slot. WASM tells no parent back, so the pool notes which slots got one.
 */

import { GwenError } from "@gwenjs/schema";

import { transformBridge } from "../../../bridge/transform-bridge";
import type { EntityId } from "../../../engine/engine-api";
import { afterPendingEntityOps, isAliveAfterPendingOps } from "../../../engine/engine-entities";
import { isChunkLoopOpen } from "../../../engine/engine-internals";
import { CoreErrorCodes } from "../../../errors.generated";
import { entityIndex } from "../../../types/entity";
import { writeParent } from "../place-write";
import type { PoseEngine } from "../spawn-pose";
import { parentBridge3D, refuseParent3D } from "../spawn-pose-3d";

/** `u32::MAX`: the parent index that detaches. */
const DETACH = 0xffff_ffff;

function hasNode2D(engine: PoseEngine, idx: number): boolean {
  const owner = engine.tryInject("wasm:bridge");
  return owner !== undefined && transformBridge(owner).hasEntityTransform(idx) === true;
}

function hasNode3D(engine: PoseEngine, idx: number): boolean {
  return parentBridge3D(engine)?.transform3dHas(idx) === true;
}

/** The life that ends may have used the other kind of node. */
function detach(engine: PoseEngine, idx: number): void {
  if (hasNode2D(engine, idx)) writeParent(engine.getPlacementBridge(), idx, DETACH);
  if (hasNode3D(engine, idx)) parentBridge3D(engine)?.transform3dSetParent(idx, DETACH);
}

function attach(engine: PoseEngine, idx: number, parentIdx: number, deep: boolean): void {
  if (deep) {
    parentBridge3D(engine)?.transform3dSetParent(idx, parentIdx);
    return;
  }
  const bridge = engine.getPlacementBridge();
  // Under a parent with no node, WASM drops a parented node from the roots and never updates it.
  if (!hasNode2D(engine, parentIdx)) writeParent(bridge, idx, DETACH);
  writeParent(bridge, idx, parentIdx);
}

/** The place parents of one pool on one engine. */
export function createReuseParents() {
  /** Entity indexes whose current life has a parent from a place. */
  const placed = new Set<number>();
  /** The queued attach of each slot index. A later reuse, or an undo, drops it. */
  const queued = new Map<number, object>();

  /** Throws `CORE:INVALID_PARENT` for a dead, recycled or self parent, or one with no 3D node. */
  function refuse(engine: PoseEngine, id: EntityId, parent: EntityId, deep: boolean): void {
    if (entityIndex(parent) !== entityIndex(id)) {
      if (deep) {
        refuseParent3D(engine, id, parent);
        return;
      }
      if (isAliveAfterPendingOps(engine, parent)) return;
    }
    throw new GwenError(
      CoreErrorCodes.INVALID_PARENT,
      `Entity ${entityIndex(id)} cannot be placed under entity ${entityIndex(parent)}, which is destroyed or is itself.`,
    );
  }

  /** The first life of `id`: `spawn` wrote its place. */
  function spawned(id: EntityId, parent: boolean): void {
    if (parent) placed.add(entityIndex(id));
    else placed.delete(entityIndex(id));
  }

  /** The reuse of `id` is undone: its queued attach does nothing. */
  function cancel(id: EntityId): void {
    queued.delete(entityIndex(id));
  }

  /** Not in `write`: a function whose variables a closure captures allocates at every call. */
  function deferAttach(engine: PoseEngine, idx: number, parentIdx: number, deep: boolean): void {
    const ticket = {};
    queued.set(idx, ticket);
    afterPendingEntityOps(engine, () => {
      if (queued.get(idx) === ticket) engine.run(() => attach(engine, idx, parentIdx, deep));
    });
  }

  /**
   * The parent of a reuse, after its pose. A previous place parent goes at once. A `parent` with no
   * node yet, queued by an open chunk loop, is attached when the loop ends, so every parent goes first.
   */
  function write(
    engine: PoseEngine,
    id: EntityId,
    parent: EntityId | undefined,
    deep: boolean,
  ): void {
    const idx = entityIndex(id);
    queued.delete(idx);
    if (placed.has(idx)) detach(engine, idx);
    if (parent === undefined) {
      placed.delete(idx);
      return;
    }
    placed.add(idx);
    const parentIdx = entityIndex(parent);
    const hasNode = deep ? hasNode3D : hasNode2D;
    if (isChunkLoopOpen(engine) && !(engine.isAlive(parent) && hasNode(engine, parentIdx))) {
      detach(engine, idx);
      deferAttach(engine, idx, parentIdx, deep);
      return;
    }
    attach(engine, idx, parentIdx, deep);
  }

  return { refuse, spawned, cancel, write };
}
