// packages/camera-core/src/follow-heading.ts
/**
 * @file The follow offset in the heading of the target: scalar math that writes into a
 * caller-owned `Float64Array` and allocates nothing, so the frame path stays free of garbage.
 *
 * The heading of a 3D target is its yaw, read from the direction it faces (`q * (0, 0, -1)`:
 * forward is -Z, `packages/math/src/quat.ts:106`). The heading of a 2D target is its `rotation`.
 * Pitch, roll and scale never turn the offset. Not exported from the package entry.
 */

/** Below this length the facing direction has no heading: it points straight up or down. */
const POLE = 1e-6;

/**
 * Write into `out[0..2]` the offset `(ox, oy, oz)` turned about the y axis by the yaw of the
 * quaternion `(qx, qy, qz, qw)`: yaw 0 leaves it, yaw PI/2 turns `(0, 0, 6)` into `(6, 0, 0)`.
 *
 * With `f = q * (0, 0, -1)` and `h = hypot(f.x, f.z)`, `sin = -f.x / h` and `cos = -f.z / h` are
 * `sin` and `cos` of `atan2(-f.x, -f.z)` with no trig call, and exact at the four cardinal
 * headings. A target that faces straight up or down (`h < 1e-6`) has no heading: the offset is
 * not turned, never NaN.
 */
export function headingOffset3D(
  out: Float64Array,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  ox: number,
  oy: number,
  oz: number,
): void {
  const sideways = 2 * (qx * qz + qw * qy); // -f.x
  const forwards = 1 - 2 * (qx * qx + qy * qy); // -f.z
  const length = Math.sqrt(sideways * sideways + forwards * forwards);
  const pole = length < POLE;
  const sin = pole ? 0 : sideways / length;
  const cos = pole ? 1 : forwards / length;
  out[0] = ox * cos + oz * sin;
  out[1] = oy;
  out[2] = -ox * sin + oz * cos;
}

/**
 * Write into `out[0..2]` the offset `(ox, oy, oz)` turned in the xy plane by `rotation` radians:
 * `(0, 10)` at PI/2 becomes `(-10, 0)`. `oz` is kept.
 */
export function headingOffset2D(
  out: Float64Array,
  rotation: number,
  ox: number,
  oy: number,
  oz: number,
): void {
  const sin = Math.sin(rotation);
  const cos = Math.cos(rotation);
  out[0] = ox * cos - oy * sin;
  out[1] = ox * sin + oy * cos;
  out[2] = oz;
}
