/** Writes body objects as the words of `physics3d_build_bodies`. */
import * as at from "../../src/plugin/body-record";

const ALL = 0xffff_ffff;
export const COLLIDER = {
  kind: 0,
  a: 0,
  b: 0,
  c: 0,
  x: 0,
  y: 0,
  z: 0,
  friction: 0.5,
  restitution: 0,
  density: 1,
  membership: ALL,
  filter: ALL,
  flags: 0,
};
export const BODY = {
  kind: 1,
  mass: 0,
  gravityScale: 1,
  linearDamping: 0,
  angularDamping: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  iterations: 0,
};

type Vec = readonly [number, number, number];
export type Collider = Partial<typeof COLLIDER>;
export type Body = Partial<typeof BODY> & {
  slot: number;
  pose?: Vec;
  /** A quaternion `[x, y, z, w]`, read with `pose`. Default: not turned. */
  rotation?: readonly [number, number, number, number];
  spin?: Vec;
  ccd?: boolean | undefined;
  fixedRotation?: boolean;
  colliders?: readonly Collider[];
  /** The count written, when it is not the number of `colliders`. */
  colliderCount?: number;
};

export function encode(bodies: readonly Body[]): Uint32Array {
  const parts = bodies.reduce((sum, body) => sum + (body.colliders?.length ?? 0), 0);
  const words = new Uint32Array(bodies.length * at.BODY_WORDS + parts * at.COLLIDER_WORDS);
  const floats = new Float32Array(words.buffer);
  let base = 0;
  const word = (index: number, value: number) => void (words[base + index] = value);
  const float = (index: number, value: number) => void (floats[base + index] = value);
  for (const body of bodies) {
    const b = { ...BODY, ...body };
    const ccd = b.ccd === undefined ? 0 : at.BODY_FLAG_CCD_SET;
    const posed = b.pose ? at.BODY_FLAG_POSE : 0;
    const fixed = b.fixedRotation ? at.BODY_FLAG_FIXED_ROTATION : 0;
    word(at.BODY_SLOT, b.slot);
    word(at.BODY_KIND, b.kind);
    word(at.BODY_FLAGS, posed | fixed | ccd | (b.ccd ? at.BODY_FLAG_CCD_ON : 0));
    word(at.BODY_COLLIDERS, b.colliderCount ?? b.colliders?.length ?? 0);
    // An absent pose is written as NaN: position and rotation are not read.
    const absent = [Number.NaN, Number.NaN, Number.NaN, Number.NaN] as const;
    const [x, y, z] = b.pose ?? absent;
    const [qx, qy, qz, qw] = b.pose ? (b.rotation ?? [0, 0, 0, 1]) : absent;
    float(at.BODY_X, x);
    float(at.BODY_Y, y);
    float(at.BODY_Z, z);
    float(at.BODY_ROTATION_X, qx);
    float(at.BODY_ROTATION_Y, qy);
    float(at.BODY_ROTATION_Z, qz);
    float(at.BODY_ROTATION_W, qw);
    float(at.BODY_MASS, b.mass);
    float(at.BODY_GRAVITY_SCALE, b.gravityScale);
    float(at.BODY_LINEAR_DAMPING, b.linearDamping);
    float(at.BODY_ANGULAR_DAMPING, b.angularDamping);
    float(at.BODY_VX, b.vx);
    float(at.BODY_VY, b.vy);
    float(at.BODY_VZ, b.vz);
    float(at.BODY_ANGULAR_X, b.spin?.[0] ?? 0);
    float(at.BODY_ANGULAR_Y, b.spin?.[1] ?? 0);
    float(at.BODY_ANGULAR_Z, b.spin?.[2] ?? 0);
    word(at.BODY_SOLVER_ITERATIONS, b.iterations);
    base += at.BODY_WORDS;
    for (const part of b.colliders ?? []) {
      const c = { ...COLLIDER, ...part };
      word(at.COLLIDER_KIND, c.kind);
      word(at.COLLIDER_FLAGS, c.flags);
      float(at.COLLIDER_A, c.a);
      float(at.COLLIDER_B, c.b);
      float(at.COLLIDER_C, c.c);
      float(at.COLLIDER_OFFSET_X, c.x);
      float(at.COLLIDER_OFFSET_Y, c.y);
      float(at.COLLIDER_OFFSET_Z, c.z);
      float(at.COLLIDER_FRICTION, c.friction);
      float(at.COLLIDER_RESTITUTION, c.restitution);
      float(at.COLLIDER_DENSITY, c.density);
      word(at.COLLIDER_MEMBERSHIP, c.membership);
      word(at.COLLIDER_FILTER, c.filter);
      base += at.COLLIDER_WORDS;
    }
  }
  return words;
}
