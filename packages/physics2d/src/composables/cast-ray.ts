/**
 * @file castRay() — the 2D ray cast, and the one function that calls a 2D cast and reads it.
 */
import { ownerOf, ownsBody } from "@gwenjs/physics-core";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";
import type { Vec2 } from "@gwenjs/math";

import { Physics2DErrorCodes } from "../errors";
import { bodySeams, type BodySeam } from "../internal/body-owner.js";
import { failExport } from "../plugin/wasm-errors";
import type { CastRayOpts, Physics2DAPI, RaycastResult } from "../types/index";

/** `u32::MAX`: no collider id in the answer, no entity to ignore in the query. */
const NONE = 0xffff_ffff;
const DEFAULT_METRES = 100;

/** The view on the query words and their answer, one per engine. A view boxes no number. */
const views = /* @__PURE__ */ new WeakMap<BodySeam, DataView>();

export function seamOf(physics: Physics2DAPI): BodySeam {
  const seam = bodySeams.get(physics);
  if (seam === undefined) {
    throw new GwenError(Physics2DErrorCodes.NOT_INITIALIZED, "no physics2d plugin made it.");
  }
  return seam;
}

export function emptyResult(): RaycastResult {
  return {
    hit: false,
    entity: undefined,
    colliderId: undefined,
    distance: 0,
    normal: { x: 0, y: 0 },
    point: { x: 0, y: 0 },
  };
}

export function miss(out: RaycastResult): RaycastResult {
  out.hit = false;
  out.entity = undefined;
  out.colliderId = undefined;
  out.distance = 0;
  out.normal.x = 0;
  out.normal.y = 0;
  out.point.x = 0;
  out.point.y = 0;
  return out;
}

/** The view on `buffer`, made again when the linear memory has grown. */
export function viewOf(seam: BodySeam, buffer: ArrayBufferLike): DataView {
  let view = views.get(seam);
  if (view === undefined || view.buffer !== buffer) {
    view = new DataView(buffer);
    views.set(seam, view);
  }
  return view;
}

/**
 * One ray, or one swept shape, in the world of the last step, written into `out`. The numbers are
 * written in the query words of the engine, and the export takes whole numbers and booleans: a
 * cast allocates nothing. Objects come in, not their numbers, which V8 can box on a call.
 * `shape` holds the kind, the two half sizes and the angle of a shape cast. A dev build writes in
 * `noted` the origin, direction and `maxDist` of the cast, for `physics2d:debug`.
 */
export function cast(
  seam: BodySeam,
  origin: Vec2,
  direction: Vec2,
  reach: Pick<CastRayOpts, "maxDist">,
  groups: number,
  ignore: EntityId | undefined,
  solid: boolean,
  out: RaycastResult,
  shape?: Float64Array,
  noted?: Float64Array,
): RaycastResult {
  const skipped = ignore !== undefined && ownsBody(seam.st, ignore) ? entityIndex(ignore) : NONE;
  const pb = seam.surface.exports;
  const memory = seam.surface.memory;
  if (memory === null) return miss(out);
  let address: number;
  try {
    // The shape first, as a getter read below may cast another one, in the same array. Then every
    // number is read before the first write: that cast writes in the same words.
    // Not `shape?.[0]`: a value that can be `undefined` is boxed.
    let kind = 0;
    let a = 0;
    let b = 0;
    let angle = 0;
    if (shape !== undefined) {
      kind = shape[0] ?? 0;
      a = shape[1] ?? 0;
      b = shape[2] ?? 0;
      angle = shape[3] ?? 0;
    }
    const { x, y } = origin;
    const { x: dx, y: dy } = direction;
    const maxDist = reach.maxDist ?? DEFAULT_METRES * seam.cfg.pixelsPerMeter;
    let at = pb.physics_get_query_buffer_ptr() >>> 0;
    const view = viewOf(seam, memory.buffer);
    if (shape !== undefined) {
      // `a`, `b`, then the origin as for a ray, then `angle`.
      view.setFloat32(at, a, true);
      view.setFloat32(at + 4, b, true);
      view.setFloat32(at + 16, angle, true);
      at += 8;
    }
    view.setFloat32(at, x, true);
    view.setFloat32(at + 4, y, true);
    // The angle of a shape sits between its origin and its direction.
    at += shape === undefined ? 8 : 12;
    view.setFloat32(at, dx, true);
    view.setFloat32(at + 4, dy, true);
    view.setFloat32(at + 8, maxDist, true);
    address =
      shape === undefined
        ? pb.physics_cast_ray(groups, skipped, solid)
        : pb.physics_cast_shape(kind, groups, skipped);
    if (__GWEN_DEV__) {
      if (noted !== undefined) {
        noted[0] = x;
        noted[1] = y;
        noted[2] = dx;
        noted[3] = dy;
        noted[4] = maxDist;
      }
    }
  } catch (err) {
    const called = shape === undefined ? "physics_cast_ray" : "physics_cast_shape";
    return failExport(seam.st, called, err);
  }
  if (address === 0) return miss(out);
  // Seven words: slot, collider id, distance, normal, point. The call may have grown the memory.
  const view = viewOf(seam, memory.buffer);
  const hit = address >>> 0;
  const collider = view.getUint32(hit + 4, true);
  out.hit = true;
  out.entity = ownerOf(seam.st, view.getUint32(hit, true));
  out.colliderId = collider === NONE ? undefined : collider;
  out.distance = view.getFloat32(hit + 8, true);
  out.normal.x = view.getFloat32(hit + 12, true);
  out.normal.y = view.getFloat32(hit + 16, true);
  out.point.x = view.getFloat32(hit + 20, true);
  out.point.y = view.getFloat32(hit + 24, true);
  return out;
}

/**
 * Casts one ray in the world of the last physics step, and gives its closest hit. Sensors are
 * hit too: leave them out with `groups`.
 *
 * @param physics - The service of `usePhysics2D()`.
 * @param options - Origin, direction, distance, groups, ignored entity and `solid`.
 * @param out - Filled and returned when given: the call then allocates nothing.
 * @returns The answer. On a miss `hit` is `false` and every other field is reset.
 * @throws {GwenError} `PHYSICS2D:INVALID_QUERY` for a bad origin, direction or `maxDist`.
 *
 * @example
 * ```typescript
 * const physics = usePhysics2D()
 * const hit = castRay(physics, { origin: { x: 0, y: 0 }, direction: { x: 1, y: 0 }, maxDist: 500 })
 * if (hit.hit) console.log(hit.entity, hit.distance)
 * ```
 */
export function castRay(
  physics: Physics2DAPI,
  options: CastRayOpts,
  out: RaycastResult = emptyResult(),
): RaycastResult {
  const seam = seamOf(physics);
  // Not `layers.whole`: its closure would allocate. A refused cast takes no bit.
  const taken = seam.layers.taken;
  try {
    return cast(
      seam,
      options.origin,
      options.direction,
      options,
      seam.maskOf(options.groups),
      options.ignore,
      options.solid ?? true,
      out,
    );
  } catch (error) {
    seam.layers.freeAfter(taken);
    throw error;
  }
}
