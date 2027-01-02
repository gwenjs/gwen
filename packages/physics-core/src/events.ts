/**
 * Reads packed collision events out of a WASM buffer into a caller-owned pool.
 */

/** Where a started contact was. Seen from A. All zero for an ended one. */
export interface PackedHit {
  /**
   * The side of A that B is on: 1 top, 2 bottom, 3 left, 4 right; 5 front and 6 back in 3D.
   * 3D: in the frame of A's body, front +Z, so left is +X.
   */
  side: number;
  /** The side of B that A is on. 2D: the opposite of `side`. 3D: in the frame of B. */
  otherSide: number;
  /** Unit length, from A to B; `normalZ` is 0 in 2D. */
  normalX: number;
  normalY: number;
  normalZ: number;
  /** Where they touch, in world units. */
  pointX: number;
  pointY: number;
  pointZ: number;
  /** Velocity of B minus that of A at the point, world units per second. */
  velocityX: number;
  velocityY: number;
  velocityZ: number;
}

/** One event in the reader pool. Slot indices stay off the public contact. */
export interface InternalCollisionEvent {
  slotA: number;
  slotB: number;
  aColliderId?: number | undefined;
  bColliderId?: number | undefined;
  started: boolean;
  /** The collider of side A was removed before the step. */
  aRemoved?: boolean | undefined;
  bRemoved?: boolean | undefined;
  /** One of the two colliders is a sensor: said for the start and for the end of the pair. */
  sensor?: boolean | undefined;
  /**
   * World space, unit length, from A to B; `z` is 0 in 2D. All zero for a sensor pair and an
   * ended contact. For the callback of an actor, toward me is `+n` when it is B and `-n` when
   * it is A. `undefined` when the layout has no normal.
   */
  normal?: { x: number; y: number; z: number } | undefined;
  /** Sensor pairs included, whose normal is here. `undefined` when the layout has none. */
  hit?: PackedHit | undefined;
}

/**
 * Byte layout of one event. The adapter picks the row that matches its struct.
 * - `{ stride: 16, idWidth: 2 }`: flags `u32` at +8, collider ids `u16` at +12 and +14.
 * - `{ stride: 20, idWidth: 4 }`: collider ids `u32` at +8 and +12, flags `u8` at +16.
 * - `{ stride: 20, idWidth: 4, flagsAt: 8 }`: flags `u32` at +8, collider ids `u32` at +12 and +16.
 * - `{ stride: 28, idWidth: 4 }`: as the first 20 row, then the normal as two `f32` at +20 and +24.
 * - `{ stride: 32, idWidth: 4, flagsAt: 8 }`: as the 20 row with `flagsAt`, then the normal as
 *   three `f32` at +20, +24 and +28.
 * - `{ stride: 44, idWidth: 4 }`: as the 28 row, with the side `u8` at +17, the point as two
 *   `f32` at +28 and the velocity as two `f32` at +36.
 * - `{ stride: 60, idWidth: 4, flagsAt: 8 }`: as the 32 row, then the point as three `f32` at
 *   +32, the velocity as three `f32` at +44, and the sides of A and of B as `u8` at +56 and +57.
 *
 * An absent collider id is `0xffff` for `idWidth` 2 and `0xffffffff` for `idWidth` 4.
 */
export type CollisionEventLayout =
  | { readonly stride: 16; readonly idWidth: 2 }
  | { readonly stride: 20; readonly idWidth: 4; readonly flagsAt?: 8 }
  | { readonly stride: 28; readonly idWidth: 4 }
  | { readonly stride: 32; readonly idWidth: 4; readonly flagsAt: 8 }
  | { readonly stride: 44; readonly idWidth: 4 }
  | { readonly stride: 60; readonly idWidth: 4; readonly flagsAt: 8 };

const ABSENT_U16 = 0xffff;
const ABSENT_U32 = 0xffffffff;
/** The side of B for the side of A, in 2D. 0 stays 0. */
const OPPOSITE = [0, 2, 1, 4, 3];

function readColliderId(view: DataView, offset: number, idWidth: 2 | 4): number | undefined {
  const raw = idWidth === 2 ? view.getUint16(offset, true) : view.getUint32(offset, true);
  const absent = idWidth === 2 ? ABSENT_U16 : ABSENT_U32;
  if (raw === absent) return undefined;
  return raw;
}

/**
 * The hit of the row at `base`, in the object of the pool entry. `deep` is the stride 60 row, else
 * the 44 one.
 */
function readHit(view: DataView, base: number, event: InternalCollisionEvent, deep: boolean): void {
  const hit = (event.hit ??= {
    side: 0,
    otherSide: 0,
    normalX: 0,
    normalY: 0,
    normalZ: 0,
    pointX: 0,
    pointY: 0,
    pointZ: 0,
    velocityX: 0,
    velocityY: 0,
    velocityZ: 0,
  });
  const point = base + (deep ? 32 : 28);
  const velocity = base + (deep ? 44 : 36);
  hit.side = view.getUint8(base + (deep ? 56 : 17));
  hit.otherSide = deep ? view.getUint8(base + 57) : (OPPOSITE[hit.side] ?? 0);
  hit.normalX = view.getFloat32(base + 20, true);
  hit.normalY = view.getFloat32(base + 24, true);
  hit.normalZ = deep ? view.getFloat32(base + 28, true) : 0;
  hit.pointX = view.getFloat32(point, true);
  hit.pointY = view.getFloat32(point + 4, true);
  hit.pointZ = deep ? view.getFloat32(point + 8, true) : 0;
  hit.velocityX = view.getFloat32(velocity, true);
  hit.velocityY = view.getFloat32(velocity + 4, true);
  hit.velocityZ = deep ? view.getFloat32(velocity + 8, true) : 0;
}

/**
 * Fill `pool` from `view` and return how many events were written.
 *
 * Every field of an entry is written at each read and none is deleted: an absent one is `undefined`.
 * Stride 16 has flags `u32` at +8 and ids `u16` at +12/+14.
 * An id of `0xffff` is absent.
 * Stride 44 is the live 2D layout (ids `u32` at +8/+12, flags `u8` at +16, normal at +20); 28
 * is its first part. Its `normal` is zero for a sensor pair: `hit` holds the real one.
 * Stride 60 is the live 3D layout (flags `u32` at +8, ids `u32` at +12/+16, normal at +20);
 * 32 is its first part. Its `normal` is zero for a sensor pair too.
 * Their `normal` and `hit` objects are made once per pool entry, then written again. Stride 20 is one of
 * them without the normal: the 2D one, or the 3D one with `flagsAt: 8`.
 * An id of `0xffffffff` is absent.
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
    layout.stride === 16 ||
    layout.stride === 32 ||
    layout.stride === 60 ||
    (layout.stride === 20 && layout.flagsAt === 8);
  const idsAt = flagsFirst ? 12 : 8;
  for (let index = 0; index < count; index += 1) {
    const event = pool[index];
    if (event === undefined) return index;
    const base = index * stride;
    const flags = flagsFirst ? view.getUint32(base + 8, true) : view.getUint8(base + 16);
    event.slotA = view.getUint32(base, true);
    event.slotB = view.getUint32(base + 4, true);
    event.aColliderId = readColliderId(view, base + idsAt, idWidth);
    event.bColliderId = readColliderId(view, base + idsAt + idWidth, idWidth);
    event.started = (flags & 1) === 1;
    event.aRemoved = (flags & 2) === 0 ? undefined : true;
    event.bRemoved = (flags & 4) === 0 ? undefined : true;
    event.sensor = (flags & 8) === 0 ? undefined : true;
    if (stride === 28 || stride === 32 || stride === 44 || stride === 60) {
      const normal = (event.normal ??= { x: 0, y: 0, z: 0 });
      // A sensor pair with a hit has its normal there only.
      const hidden = (stride === 44 || stride === 60) && event.sensor === true;
      normal.x = hidden ? 0 : view.getFloat32(base + 20, true);
      normal.y = hidden ? 0 : view.getFloat32(base + 24, true);
      // A 2D row writes 0: a pool entry can have held a 3D one.
      normal.z = (stride === 32 || stride === 60) && !hidden ? view.getFloat32(base + 28, true) : 0;
    } else event.normal = undefined;
    if (stride === 44 || stride === 60) readHit(view, base, event, stride === 60);
    else event.hit = undefined;
  }
  return count;
}
