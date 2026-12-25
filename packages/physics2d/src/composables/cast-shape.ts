/**
 * @file castShape() — the 2D shape cast.
 */
import type { CastShapeOpts, Physics2DAPI, RaycastResult } from "../types/index";
import { cast, DEFAULT_METRES, emptyResult, seamOf } from "./cast-ray";

/** The `kind` codes of `physics_set_collider_shape`. */
const BOX = 0;
const BALL = 1;
const CAPSULE = 2;

/** The kind, the half sizes and the angle of the cast in hand, as `cast` reads them. */
const shapeArgs = /* @__PURE__ */ new Float64Array(4);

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
  const { origin, direction, ignore } = options;
  const maxDist = options.maxDist ?? DEFAULT_METRES * seam.cfg.pixelsPerMeter;
  const groups = seam.maskOf(options.groups, "groups");
  shapeArgs[3] = options.angle ?? 0;
  // Keep `options.shape` in each branch: through one variable, V8 reads `w` with the layouts of
  // every shape the `type` test saw, and boxes the number.
  if (options.shape.type === "box") {
    shapeArgs[0] = BOX;
    shapeArgs[1] = options.shape.w / 2;
    shapeArgs[2] = options.shape.h / 2;
  } else if (options.shape.type === "sphere") {
    shapeArgs[0] = BALL;
    shapeArgs[1] = options.shape.radius;
    shapeArgs[2] = 0;
  } else {
    shapeArgs[0] = CAPSULE;
    shapeArgs[1] = options.shape.radius;
    // As `useCapsuleCollider`: `height` is the total one, and a low capsule is a ball.
    shapeArgs[2] = Math.max(0, options.shape.height / 2 - options.shape.radius);
  }
  return cast(seam, origin, direction, maxDist, groups, ignore, true, out, shapeArgs);
}
