/**
 * @fileoverview Collision event reading (WASM ring buffer) and local AABB detection.
 */

import type { InternalCollisionEvent3D } from "./bridge";
import { EVENT_STRIDE_3D, MAX_EVENTS_3D } from "./constants";
import { computeColliderAABB, aabbOverlap } from "./physics3d-utils";
import type { PluginContext } from "./plugin-context";
import type { Physics3DBodyHandle } from "../types/bodies";
import { uncheckedAt } from "@gwenjs/kit";

// ─── AABB collision detection (local mode) ────────────────────────────────────

/** True when `body` left `slot`. Its owner is kept for the dispatch, whatever steps ran since. */
function leftSlot(ctx: PluginContext, slot: number, body: Physics3DBodyHandle): boolean {
  if (ctx.bodyByEntity.get(slot) === body) return false;
  ctx.removedOwners.set(slot, body.entityId);
  return true;
}

/**
 * Axis-Aligned Bounding Box collision pair detection.
 * Runs O(N²) — acceptable for fallback mode with fewer than 200 bodies.
 *
 * Compares the current overlapping pairs against the previous frame to
 * produce `started` / ended transition events.
 */
export function detectLocalCollisions(ctx: PluginContext): InternalCollisionEvent3D[] {
  const currentKeys: PluginContext["previousLocalContactKeys"] = new Map();
  const previous = ctx.previousLocalContactKeys;
  const changed = ctx.ownerChangedSinceStep;
  type PairRecord = {
    slotA: number;
    slotB: number;
    colliderIdA: number | undefined;
    colliderIdB: number | undefined;
    sensor: boolean;
    key: string;
  };
  const currentPairs: PairRecord[] = [];
  // Refill the pre-allocated slot buffer to avoid a per-frame spread allocation.
  ctx._slotsBuffer.length = 0;
  for (const key of ctx.bodyByEntity.keys()) ctx._slotsBuffer.push(key);
  const slots = ctx._slotsBuffer;

  for (let i = 0; i < slots.length; i++) {
    const slotA = uncheckedAt(slots, i);
    const stateA = ctx.stateByEntity.get(slotA);
    const collidersA = ctx.localColliders.get(slotA);
    const bodyA = ctx.bodyByEntity.get(slotA);
    if (!bodyA || !stateA || !collidersA || collidersA.length === 0) continue;

    for (let j = i + 1; j < slots.length; j++) {
      const slotB = uncheckedAt(slots, j);
      const stateB = ctx.stateByEntity.get(slotB);
      const collidersB = ctx.localColliders.get(slotB);
      const bodyB = ctx.bodyByEntity.get(slotB);
      if (!bodyB || !stateB || !collidersB || collidersB.length === 0) continue;

      for (const colA of collidersA) {
        const aabbA = computeColliderAABB(stateA.position, colA);
        for (const colB of collidersB) {
          const aabbB = computeColliderAABB(stateB.position, colB);
          if (!aabbOverlap(aabbA, aabbB)) continue;
          const cIdA = colA.colliderId;
          const cIdB = colB.colliderId;
          const key = `${slotA}:${cIdA ?? -1}:${slotB}:${cIdB ?? -1}`;
          if (currentKeys.has(key)) continue;
          const held = previous.get(key);
          const same = held?.[0] === bodyA && held[1] === bodyB;
          // A body changed since the step is found after the next one.
          if (!same && (changed.has(slotA) || changed.has(slotB))) continue;
          const sensor = colA.isSensor === true || colB.isSensor === true;
          currentKeys.set(key, same ? held : [bodyA, bodyB, sensor]);
          currentPairs.push({ slotA, slotB, colliderIdA: cIdA, colliderIdB: cIdB, sensor, key });
        }
      }
    }
  }

  const events: InternalCollisionEvent3D[] = [];

  // Newly overlapping pairs → contact started
  for (const pair of currentPairs) {
    if (previous.get(pair.key) !== currentKeys.get(pair.key)) {
      events.push({
        slotA: pair.slotA,
        slotB: pair.slotB,
        aColliderId: pair.colliderIdA,
        bColliderId: pair.colliderIdB,
        started: true,
        sensor: pair.sensor,
      });
    }
  }

  // Pairs that no longer overlap, or whose body was replaced → contact ended, before the starts
  for (const [prevKey, held] of previous) {
    if (currentKeys.get(prevKey) !== held) {
      const parts = prevKey.split(":");
      const slotA = parseInt(parts[0] ?? "0", 10);
      const rawCIdA = parseInt(parts[1] ?? "-1", 10);
      const slotB = parseInt(parts[2] ?? "0", 10);
      const rawCIdB = parseInt(parts[3] ?? "-1", 10);
      events.unshift({
        slotA,
        slotB,
        aColliderId: rawCIdA === -1 ? undefined : rawCIdA,
        bColliderId: rawCIdB === -1 ? undefined : rawCIdB,
        started: false,
        aRemoved: leftSlot(ctx, slotA, held[0]),
        bRemoved: leftSlot(ctx, slotB, held[1]),
        sensor: held[2],
      });
    }
  }

  ctx.previousLocalContactKeys = currentKeys;
  return events;
}

// ─── WASM collision event reading ──────────────────────────────────────────────

/**
 * Dev only. Warns once per engine when the WASM buffer refused events. `view` is the event view of
 * this frame, read before the consume.
 */
export function warnDroppedEvents(ctx: PluginContext, view: DataView): void {
  if (__GWEN_DEV__) {
    // The `u32` right after the events is the number of refused ones. A shorter view has none.
    const at = MAX_EVENTS_3D * EVENT_STRIDE_3D;
    if (ctx.droppedEventsWarned || view.byteLength < at + 4) return;
    const lost = view.getUint32(at, true);
    if (lost === 0) return;
    ctx.droppedEventsWarned = true;
    ctx.log.warn(
      `[PHYSICS3D:COLLISION_EVENTS_DROPPED] Events lost: ${lost}. One physics step stores at ` +
        `most ${MAX_EVENTS_3D} collision events: let fewer pairs start or stop touching in the ` +
        "same step.",
    );
  }
}

/**
 * Live WASM collision bytes for this frame.
 *
 * Event layout (60 bytes per slot):
 * [slotA u32 LE][slotB u32 LE][flags u32 LE][colliderIdA u32 LE][colliderIdB u32 LE]
 * [normal 3 x f32 LE][point 3 x f32 LE][velocity 3 x f32 LE][side u8][otherSide u8][2 zero bytes]
 * flags bit 0: 1 = contact started, 0 = contact ended.
 * This does not consume the buffer. The adapter copies, then consumes.
 *
 * @returns The live view and its event count, or `undefined` when this frame has none.
 */
export function readWasmEventView(
  ctx: PluginContext,
): { readonly view: DataView; readonly count: number } | undefined {
  const core = ctx.coreBridge;
  if (core === null) return undefined;
  const pb = core.exports;
  const memory = ctx.bridgeRuntime?.memory ?? null;
  if (!memory) return undefined;

  const count = Math.min(pb.physics3d_get_collision_event_count(), MAX_EVENTS_3D);
  if (count === 0) return undefined;

  const engine = ctx._engine;
  if (engine === null) return undefined;
  const ptr = pb.physics3d_get_collision_events_ptr();
  const available = memory.buffer.byteLength - ptr;
  if (available <= 0) return undefined;
  if (ctx.collisionEvents === null) {
    ctx.collisionEvents = engine.memory.view({
      name: "physics3d:collision-events",
      type: "dataview",
      ...(__GWEN_DEV__ ? { rereadsArray: true } : {}),
      ptr: () => ctx.coreBridge?.exports.physics3d_get_collision_events_ptr() ?? 0,
      length: () => {
        const livePb = ctx.coreBridge?.exports;
        const live = ctx.bridgeRuntime?.memory ?? null;
        const livePtr = livePb?.physics3d_get_collision_events_ptr() ?? 0;
        if (live === null) return 0;
        const liveAvailable = live.buffer.byteLength - livePtr;
        // Dev reads the refused count too, right after the events.
        const cap = MAX_EVENTS_3D * EVENT_STRIDE_3D + (__GWEN_DEV__ ? 4 : 0);
        if (liveAvailable <= 0) return 0;
        return liveAvailable > cap ? cap : liveAvailable;
      },
    });
  }
  const events = ctx.collisionEvents;
  if (events === null) return undefined;
  return { view: events.array, count };
}
