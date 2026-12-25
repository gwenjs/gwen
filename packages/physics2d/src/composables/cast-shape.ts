/**
 * @file castShape() — the 2D shape cast.
 */
import type { CastShapeOpts, Physics2DAPI, RaycastResult } from "../types/index";
import { cast, DEFAULT_METRES, emptyResult, seamOf } from "./cast-ray";

/**
 * Moves a shape along a direction in the world of the last physics step, and gives its closest
 * hit. Sensors are hit too: leave them out with `groups`. A shape that overlaps or touches a
 * collider at the start hits it at distance 0, with a normal of `(0, 0)` and `origin` as point.
 *
 * @param physics - The service of `usePhysics2D()`.
 * @param options - Shape, `angle` and the options of `castRay`, without `solid`.
 * @param out - Filled and returned when given: the call then allocates no answer.
 * @returns The answer. On a miss `hit` is `false` and every other field is reset.
 * @throws {GwenError} `PHYSICS2D:INVALID_COLLIDER` for a size that is negative or not a number.
 * @throws {GwenError} `PHYSICS2D:INVALID_QUERY` for a bad origin, angle, direction or `maxDist`.
 * @throws {GwenError} `PHYSICS2D:UNKNOWN_LAYER` for a layer name the plugin does not declare.
 *
 * @example
 * ```typescript
 * const physics = usePhysics2D()
 * const shape = { type: "box", w: 16, h: 32 } as const
 * const hit = castShape(physics, { shape, origin: { x: 0, y: 0 }, direction: { x: 1, y: 0 } })
 * if (hit.hit) console.log(hit.entity, hit.distance)
 * ```
 */
export function castShape(
  physics: Physics2DAPI,
  options: CastShapeOpts,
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
    true,
    out,
    options.shape,
    options.angle,
  );
}
