// packages/camera-core/src/shake.ts
/**
 * @file The shake defaults table and the validation of `addCameraShake` arguments.
 *
 * The prefabs, `addCameraShake` and `useCamera().shake` read `SHAKE_DEFAULTS`. Not exported from
 * the package entry.
 */

import { CameraInvalidShakeOptionsError } from "./errors.js";
import type { ShakeOpts } from "./types.js";

/**
 * Starting fields of a `CameraShake` by projection. `decay` is trauma lost per second.
 * Orthographic `maxX`/`maxY` are screen pixels; perspective ones are world units. The angles are
 * radians; an orthographic camera applies only `maxRoll`.
 */
export const SHAKE_DEFAULTS = {
  orthographic: { trauma: 0, decay: 1, maxX: 20, maxY: 20, maxPitch: 0, maxYaw: 0, maxRoll: 0 },
  perspective: {
    trauma: 0,
    decay: 1,
    maxX: 0,
    maxY: 0,
    maxPitch: 0.03,
    maxYaw: 0.03,
    maxRoll: 0.03,
  },
} as const;

/** The `CameraShake` fields a call sets. A field the call does not name is left out. */
export interface ShakeFields {
  decay?: number;
  maxX?: number;
  maxY?: number;
  maxPitch?: number;
  maxYaw?: number;
  maxRoll?: number;
}

const NON_NEGATIVE = "a finite number of 0 or more";
const POSITIVE = "a finite number above 0";
const ANGLE = `a finite number from 0 to PI (${Math.PI})`;

function check(ok: boolean, field: string, value: number, rule: string): number {
  if (!ok) throw new CameraInvalidShakeOptionsError(field, value, rule);
  return value;
}

function nonNegative(field: string, value: number): number {
  return check(Number.isFinite(value) && value >= 0, field, value, NON_NEGATIVE);
}

function angle(field: string, value: number): number {
  return check(Number.isFinite(value) && value >= 0 && value <= Math.PI, field, value, ANGLE);
}

/**
 * Validate the arguments of `addCameraShake` and return the fields they set. Writes nothing.
 * Order of checks: `intensity`, `decay`, `maxOffset`, `maxAngle`; the first failure throws
 * `CameraInvalidShakeOptionsError`.
 */
export function parseShakeOptions(intensity: number, opts: ShakeOpts | undefined): ShakeFields {
  nonNegative("intensity", intensity);
  const fields: ShakeFields = {};
  if (opts === undefined) return fields;
  const { decay, maxOffset, maxAngle } = opts;
  if (decay !== undefined) {
    fields.decay = check(Number.isFinite(decay) && decay > 0, "decay", decay, POSITIVE);
  }
  if (typeof maxOffset === "number") {
    fields.maxX = fields.maxY = nonNegative("maxOffset", maxOffset);
  } else if (maxOffset !== undefined) {
    fields.maxX = nonNegative("maxOffset.x", maxOffset.x);
    fields.maxY = nonNegative("maxOffset.y", maxOffset.y);
  }
  if (typeof maxAngle === "number") {
    fields.maxPitch = fields.maxYaw = fields.maxRoll = angle("maxAngle", maxAngle);
  } else if (maxAngle !== undefined) {
    fields.maxPitch = angle("maxAngle.pitch", maxAngle.pitch ?? 0);
    fields.maxYaw = angle("maxAngle.yaw", maxAngle.yaw ?? 0);
    fields.maxRoll = angle("maxAngle.roll", maxAngle.roll ?? 0);
  }
  return fields;
}
