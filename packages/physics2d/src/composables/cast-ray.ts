/**
 * @file castRay() — the 2D ray cast, and the one call that reads the answer of a 2D cast.
 */
import { ownerOf, ownsBody } from "@gwenjs/physics-core";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";
import type { Vec2 } from "@gwenjs/math";

import { Physics2DErrorCodes } from "../errors";
import { bodySeams, type BodySeam } from "../internal/body-owner.js";
import { failExport } from "../plugin/wasm-errors";
import type { CastRayOpts, Physics2DAPI, QueryShape, RaycastResult } from "../types/index";

/** `u32::MAX`: no collider id in the answer, no entity to ignore in the query. */
const NONE = 0xffff_ffff;
export const DEFAULT_METRES = 100;

/** The view on the answer, one per engine. A view reads no element as `undefined`: no boxing. */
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

/**
 * One ray, or one `shape` turned by `angle`, in the world of the last step, written into `out`.
 * Allocates nothing. One function for the calls and the reading, over 460 bytes of bytecode, V8's
 * inlining limit: inlined into a caller, a glue call can be left out of line, and then the numbers
 * of the cast are boxed.
 */
export function cast(
  seam: BodySeam,
  origin: Vec2,
  direction: Vec2,
  maxDist: number,
  groups: number,
  ignore: EntityId | undefined,
  solid: boolean,
  out: RaycastResult,
  shape?: QueryShape,
  angle = 0,
): RaycastResult {
  const skipped = ignore !== undefined && ownsBody(seam.st, ignore) ? entityIndex(ignore) : NONE;
  const pb = seam.surface.exports;
  let address: number;
  try {
    if (shape === undefined) {
      address = pb.physics_cast_ray(
        origin.x,
        origin.y,
        direction.x,
        direction.y,
        maxDist,
        groups,
        skipped,
        solid,
      );
    } else {
      // The `kind` codes and half sizes of `physics_set_collider_shape`.
      let kind = 1;
      let a: number;
      let b = 0;
      if (shape.type === "box") {
        kind = 0;
        a = shape.w / 2;
        b = shape.h / 2;
      } else {
        a = shape.radius;
        if (shape.type === "capsule") {
          kind = 2;
          // As `useCapsuleCollider`: `height` is the total one, and a low capsule is a ball.
          b = Math.max(0, shape.height / 2 - a);
        }
      }
      address = pb.physics_cast_shape(
        kind,
        a,
        b,
        origin.x,
        origin.y,
        angle,
        direction.x,
        direction.y,
        maxDist,
        groups,
        skipped,
      );
    }
  } catch (err) {
    const called = shape === undefined ? "physics_cast_ray" : "physics_cast_shape";
    return failExport(seam.st, called, err);
  }
  const memory = seam.surface.memory;
  if (address === 0 || memory === null) return miss(out);
  // Read after the call, which may grow the memory. Seven words: slot, collider id, distance,
  // normal, point.
  let view = views.get(seam);
  if (view === undefined || view.buffer !== memory.buffer) {
    view = new DataView(memory.buffer);
    views.set(seam, view);
  }
  const at = address >>> 0;
  const collider = view.getUint32(at + 4, true);
  out.hit = true;
  out.entity = ownerOf(seam.st, view.getUint32(at, true));
  out.colliderId = collider === NONE ? undefined : collider;
  out.distance = view.getFloat32(at + 8, true);
  out.normal.x = view.getFloat32(at + 12, true);
  out.normal.y = view.getFloat32(at + 16, true);
  out.point.x = view.getFloat32(at + 20, true);
  out.point.y = view.getFloat32(at + 24, true);
  return out;
}

/**
 * Casts one ray in the world of the last physics step, and gives its closest hit. Sensors are
 * hit too: leave them out with `groups`.
 *
 * @param physics - The service of `usePhysics2D()`.
 * @param options - Origin, direction, distance, layers, ignored entity and `solid`.
 * @param out - Filled and returned when given: the call then allocates nothing.
 * @returns The answer. On a miss `hit` is `false` and every other field is reset.
 * @throws {GwenError} `PHYSICS2D:INVALID_QUERY` for a bad origin, direction or `maxDist`.
 * @throws {GwenError} `PHYSICS2D:UNKNOWN_LAYER` for a layer name the plugin does not declare.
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
  return cast(
    seam,
    options.origin,
    options.direction,
    options.maxDist ?? DEFAULT_METRES * seam.cfg.pixelsPerMeter,
    seam.maskOf(options.groups, "groups"),
    options.ignore,
    options.solid ?? true,
    out,
  );
}
