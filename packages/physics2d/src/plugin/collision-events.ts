import type { GwenPluginEngine } from "@gwenjs/schema";
import { readCollisionEvents as readPackedCollisionEvents } from "@gwenjs/physics-core";
import type {
  CollisionContact,
  InternalCollisionEvent,
  InternalCollisionEventsBatch,
} from "../types/index";
import { PHYSICS2D_WASM_EVENT_STRIDE } from "../types/index";
import { resolveOwner } from "./entity-owner";
import type { P2State } from "./plugin-context";
import type { Physics2DSurface } from "./wasm-surface";

export const EVENT_STRIDE = PHYSICS2D_WASM_EVENT_STRIDE;
const MAX_EVENTS = 1024;

/** Dev only. Warns once per engine when the WASM buffer refused `lost` events. */
function warnDroppedEvents(st: P2State, lost: number): void {
  if (__GWEN_DEV__) {
    if (lost === 0 || st.droppedEventsWarned === true) return;
    st.droppedEventsWarned = true;
    st.log.warn(
      `[PHYSICS2D:COLLISION_EVENTS_DROPPED] Events lost: ${lost}. One physics step stores at ` +
        `most ${MAX_EVENTS} collision events: let fewer pairs start or stop touching in the ` +
        "same step.",
    );
  }
}

export function resolveContacts(
  st: P2State,
  events: ReadonlyArray<InternalCollisionEvent>,
): CollisionContact[] {
  const out: CollisionContact[] = [];
  for (const ev of events) {
    const entityA = resolveOwner(st, ev.slotA, ev.aRemoved, !ev.started);
    const entityB = resolveOwner(st, ev.slotB, ev.bRemoved, !ev.started);
    if (entityA === undefined || entityB === undefined) continue;
    out.push({
      entityA,
      entityB,
      ...(ev.aColliderId !== undefined ? { aColliderId: ev.aColliderId } : {}),
      ...(ev.bColliderId !== undefined ? { bColliderId: ev.bColliderId } : {}),
      started: ev.started,
    });
  }
  return out;
}

/** A batch with no events: nothing to read, or nothing to read it from. */
function emptyCollisionBatch(): InternalCollisionEventsBatch {
  return {
    frame: 0,
    count: 0,
    droppedSinceLastRead: 0,
    droppedCritical: 0,
    droppedNonCritical: 0,
    coalesced: false,
    events: [],
  };
}

/** The core surface of the engine now current, or undefined when none is or none was started. */
function liveSurface(
  st: P2State,
  physicsCoreByEngine: WeakMap<GwenPluginEngine, { readonly surface: Physics2DSurface }>,
): Physics2DSurface | undefined {
  return st.currentEngine === null ? undefined : physicsCoreByEngine.get(st.currentEngine)?.surface;
}

/**
 * Reads pending collision events from the static WASM buffer.
 */
export function readCollisionEvents(
  st: P2State,
  physicsCoreByEngine: WeakMap<GwenPluginEngine, { readonly surface: Physics2DSurface }>,
  max?: number,
): InternalCollisionEventsBatch {
  if (st.cachedCollisionBatch && max === undefined) return st.cachedCollisionBatch;

  const core = liveSurface(st, physicsCoreByEngine);
  if (core === undefined || !core.memory) return emptyCollisionBatch();
  const pb = core.exports;
  const count = pb.physics_get_collision_event_count();
  const visibleCount = max !== undefined && max >= 0 ? Math.min(max, count) : count;
  const length = (): number => {
    const liveCore = liveSurface(st, physicsCoreByEngine);
    if (liveCore === undefined || liveCore.memory === null) return 0;
    const bytes =
      liveCore.memory.buffer.byteLength - liveCore.exports.physics_get_collision_events_ptr();
    return Math.max(0, Math.min(bytes, MAX_EVENTS * EVENT_STRIDE));
  };
  if (visibleCount > 0) {
    if (st.collisionEvents === null && st.currentEngine !== null) {
      st.collisionEvents = st.currentEngine.memory.view({
        name: "physics2d:collision-events",
        type: "dataview",
        ptr: () => {
          const liveCore = liveSurface(st, physicsCoreByEngine);
          return liveCore === undefined ? 0 : liveCore.exports.physics_get_collision_events_ptr();
        },
        length,
        ...(__GWEN_DEV__ ? { rereadsArray: true } : {}),
      });
    }
    if (st.collisionEvents === null || length() <= 0) return emptyCollisionBatch();
    const eventsView = st.collisionEvents.array;

    st.pooledCollisionEvents.length = visibleCount;
    for (let i = 0; i < visibleCount; i++) {
      st.pooledCollisionEvents[i] ??= {
        slotA: 0,
        slotB: 0,
        started: false,
      } satisfies InternalCollisionEvent;
    }
    readPackedCollisionEvents(eventsView, visibleCount, st.pooledCollisionEvents, {
      stride: EVENT_STRIDE,
      idWidth: 4,
    });
  } else {
    st.pooledCollisionEvents.length = visibleCount;
  }

  const metrics = pb.physics_consume_event_metrics();
  const batch: InternalCollisionEventsBatch = {
    frame: metrics[0] ?? 0,
    count: visibleCount,
    droppedSinceLastRead: (metrics[1] ?? 0) + (metrics[2] ?? 0),
    droppedCritical: metrics[1] ?? 0,
    droppedNonCritical: metrics[2] ?? 0,
    coalesced: metrics[3] === 1,
    events: st.pooledCollisionEvents,
  };

  if (__GWEN_DEV__) warnDroppedEvents(st, batch.droppedSinceLastRead);
  if (max === undefined) st.cachedCollisionBatch = batch;
  return batch;
}
