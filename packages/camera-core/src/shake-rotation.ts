// packages/camera-core/src/shake-rotation.ts
/**
 * @file Scalar math of the shake: the pushed rotation and the world offset. Both write into a
 * caller-owned `Float64Array` and allocate nothing, so the frame path stays free of garbage.
 */

/**
 * Write into `out[0..2]` the Euler YXZ angles of `q_base * q_shake`, the angles
 * `writeViewMatrix` reads (`packages/renderer-core/src/write-camera-views.ts:89`).
 * Both inputs are YXZ Euler angles in radians, as in `quatFromEuler`
 * (`packages/math/src/quat.ts:51`). The shake turns the camera about its own axes for any base
 * pose. The extraction follows `quatToEuler` (`packages/math/src/quat.ts:279`), plus a singular
 * case: when `|sin pitch| >= 0.9999999` (a pitch within about 4.5e-4 rad of +-PI/2) the pitch is
 * set to +-PI/2, the roll to 0, and the whole turn goes in yaw. At exactly +-PI/2 the orientation
 * is kept; elsewhere in that band it differs from `q_base * q_shake` by up to about 4.5e-4 rad.
 */
export function composeShakeRotation(
  out: Float64Array,
  baseX: number,
  baseY: number,
  baseZ: number,
  shakeX: number,
  shakeY: number,
  shakeZ: number,
): void {
  const cbx = Math.cos(baseX * 0.5);
  const sbx = Math.sin(baseX * 0.5);
  const cby = Math.cos(baseY * 0.5);
  const sby = Math.sin(baseY * 0.5);
  const cbz = Math.cos(baseZ * 0.5);
  const sbz = Math.sin(baseZ * 0.5);
  const ax = sbx * cby * cbz + cbx * sby * sbz;
  const ay = cbx * sby * cbz - sbx * cby * sbz;
  const az = cbx * cby * sbz - sbx * sby * cbz;
  const aw = cbx * cby * cbz + sbx * sby * sbz;

  const csx = Math.cos(shakeX * 0.5);
  const ssx = Math.sin(shakeX * 0.5);
  const csy = Math.cos(shakeY * 0.5);
  const ssy = Math.sin(shakeY * 0.5);
  const csz = Math.cos(shakeZ * 0.5);
  const ssz = Math.sin(shakeZ * 0.5);
  const bx = ssx * csy * csz + csx * ssy * ssz;
  const by = csx * ssy * csz - ssx * csy * ssz;
  const bz = csx * csy * ssz - ssx * ssy * csz;
  const bw = csx * csy * csz + ssx * ssy * ssz;

  const x = aw * bx + ax * bw + ay * bz - az * by;
  const y = aw * by - ax * bz + ay * bw + az * bx;
  const z = aw * bz + ax * by - ay * bx + az * bw;
  const w = aw * bw - ax * bx - ay * by - az * bz;

  const sinX = Math.max(-1, Math.min(1, 2 * (w * x - y * z)));
  if (Math.abs(sinX) < 0.9999999) {
    out[0] = Math.asin(sinX);
    out[1] = Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
    out[2] = Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z));
  } else {
    out[0] = sinX > 0 ? Math.PI / 2 : -Math.PI / 2;
    out[1] = Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z));
    out[2] = 0;
  }
}

/**
 * Write into `out[0..2]` the world offset `dx * right + dy * up`, where `right` and `up` are the
 * first two columns of the rotation of the Euler YXZ angles `(rotX, rotY, rotZ)`: the camera axes.
 */
export function rotateShakeOffset(
  out: Float64Array,
  rotX: number,
  rotY: number,
  rotZ: number,
  dx: number,
  dy: number,
): void {
  const cx = Math.cos(rotX);
  const sx = Math.sin(rotX);
  const cy = Math.cos(rotY);
  const sy = Math.sin(rotY);
  const cz = Math.cos(rotZ);
  const sz = Math.sin(rotZ);
  out[0] = dx * (cy * cz + sy * sx * sz) + dy * (-cy * sz + sy * sx * cz);
  out[1] = dx * (cx * sz) + dy * (cx * cz);
  out[2] = dx * (-sy * cz + cy * sx * sz) + dy * (sy * sz + cy * sx * cz);
}
