/**
 * Reads packed collision events out of a WASM buffer into a caller-owned pool.
 */

/** One event in the reader pool. Slot indices stay off the public contact. */
export interface InternalCollisionEvent {
  slotA: number;
  slotB: number;
  aColliderId?: number;
  bColliderId?: number;
  started: boolean;
  /** The collider of side A was removed before the step. */
  aRemoved?: boolean;
  bRemoved?: boolean;
  /** One of the two colliders is a sensor: said for the start and for the end of the pair. */
  sensor?: boolean;
  /**
   * World space, unit length, from A to B; `z` is 0 in 2D. All zero for a sensor pair and an
   * ended contact. For the callback of an actor, toward me is `+n` when it is B and `-n` when
   * it is A. Absent when the layout has no normal.
   */
  normal?: { x: number; y: number; z: number };
}

/**
 * Byte layout of one event. The adapter picks the row that matches its struct.
 * - `{ stride: 16, idWidth: 2 }`: flags `u32` at +8, collider ids `u16` at +12 and +14.
 * - `{ stride: 20, idWidth: 4 }`: collider ids `u32` at +8 and +12, flags `u8` at +16.
 * - `{ stride: 20, idWidth: 4, flagsAt: 8 }`: flags `u32` at +8, collider ids `u32` at +12 and +16.
 * - `{ stride: 28, idWidth: 4 }`: as the first 20 row, then the normal as two `f32` at +20 and +24.
 * - `{ stride: 32, idWidth: 4, flagsAt: 8 }`: as the 20 row with `flagsAt`, then the normal as
 *   three `f32` at +20, +24 and +28.
 *
 * An absent collider id is `0xffff` for `idWidth` 2 and `0xffffffff` for `idWidth` 4.
 */
export type CollisionEventLayout =
  | { readonly stride: 16; readonly idWidth: 2 }
  | { readonly stride: 20; readonly idWidth: 4; readonly flagsAt?: 8 }
  | { readonly stride: 28; readonly idWidth: 4 }
  | { readonly stride: 32; readonly idWidth: 4; readonly flagsAt: 8 };

const ABSENT_U16 = 0xffff;
const ABSENT_U32 = 0xffffffff;

function readColliderId(view: DataView, offset: number, idWidth: 2 | 4): number | undefined {
  const raw = idWidth === 2 ? view.getUint16(offset, true) : view.getUint32(offset, true);
  const absent = idWidth === 2 ? ABSENT_U16 : ABSENT_U32;
  if (raw === absent) return undefined;
  return raw;
}

function assignId(event: InternalCollisionEvent, side: "a" | "b", id: number | undefined): void {
  if (side === "a") {
    if (id === undefined) delete event.aColliderId;
    else event.aColliderId = id;
    return;
  }
  if (id === undefined) delete event.bColliderId;
  else event.bColliderId = id;
}

/**
 * Fill `pool` from `view` and return how many events were written.
 *
 * Stride 16 has flags `u32` at +8 and ids `u16` at +12/+14.
 * An id of `0xffff` is absent and the field is removed.
 * Stride 28 is the live 2D layout (ids `u32` at +8/+12, flags `u8` at +16, normal at +20).
 * Stride 32 is the live 3D layout (flags `u32` at +8, ids `u32` at +12/+16, normal at +20).
 * Their `normal` object is made once per pool entry, then written again. Stride 20 is one of
 * them without the normal: the 2D one, or the 3D one with `flagsAt: 8`.
 * An id of `0xffffffff` is absent and the field is removed.
 * `count` 0 writes nothing. A `count` past `pool.length` stops at the pool.
 */
export function readCollisionEvents(
  view: DataView,
  count: number,
  pool: InternalCollisionEvent[],
  layout: CollisionEventLayout,
): number {
  const stride = layout.stride;
  const idWidth = layout.idWidth;
  const flagsFirst =
    layout.stride === 16 || layout.stride === 32 || (layout.stride === 20 && layout.flagsAt === 8);
  const idsAt = flagsFirst ? 12 : 8;
  for (let index = 0; index < count; index += 1) {
    const event = pool[index];
    if (event === undefined) return index;
    const base = index * stride;
    const flags = flagsFirst ? view.getUint32(base + 8, true) : view.getUint8(base + 16);
    event.slotA = view.getUint32(base, true);
    event.slotB = view.getUint32(base + 4, true);
    assignId(event, "a", readColliderId(view, base + idsAt, idWidth));
    assignId(event, "b", readColliderId(view, base + idsAt + idWidth, idWidth));
    event.started = (flags & 1) === 1;
    if ((flags & 2) === 0) delete event.aRemoved;
    else event.aRemoved = true;
    if ((flags & 4) === 0) delete event.bRemoved;
    else event.bRemoved = true;
    if ((flags & 8) === 0) delete event.sensor;
    else event.sensor = true;
    if (stride === 28 || stride === 32) {
      const normal = (event.normal ??= { x: 0, y: 0, z: 0 });
      normal.x = view.getFloat32(base + 20, true);
      normal.y = view.getFloat32(base + 24, true);
      // A 2D row writes 0: a pool entry can have held a 3D one.
      normal.z = stride === 32 ? view.getFloat32(base + 28, true) : 0;
    } else delete event.normal;
  }
  return count;
}
