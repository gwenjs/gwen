// packages/camera-core/tests/shake-rotation.test.ts
/**
 * @file `composeShakeRotation`: the pushed rotation is `q_base * q_shake`, written back as the
 * Euler YXZ angles the renderer reads.
 *
 * Signature the implementation must have (`packages/camera-core/src/shake-rotation.ts`):
 *
 *   composeShakeRotation(out: Float64Array, baseX: number, baseY: number, baseZ: number,
 *                        shakeX: number, shakeY: number, shakeZ: number): void
 *
 * It writes the pushed angles x, y, z into `out[0..2]`. Every expected number below comes from a
 * matrix derivation by hand, not from the code under test.
 */

import { describe, expect, it } from "vitest";
import { composeShakeRotation } from "../src/shake-rotation.js";

describe("composeShakeRotation", () => {
  it("an identity base gives the shake angles back", () => {
    const out = new Float64Array(3);
    composeShakeRotation(out, 0, 0, 0, 0.1, 0.2, 0.3);

    expect(out[0]).toBeCloseTo(0.1, 10);
    expect(out[1]).toBeCloseTo(0.2, 10);
    expect(out[2]).toBeCloseTo(0.3, 10);
  });

  it("a base yaw of PI/2 with a shake pitch p turns the camera by p about its own x axis", () => {
    const out = new Float64Array(3);
    // q_base * q_shake = Ry(PI/2) * Rx(0.3). That product is already a YXZ Euler composition
    // (yaw first, then pitch, no roll), so the angles are (0.3, PI/2, 0).
    composeShakeRotation(out, 0, Math.PI / 2, 0, 0.3, 0, 0);

    expect(out[0]).toBeCloseTo(0.3, 10);
    expect(out[1]).toBeCloseTo(Math.PI / 2, 10);
    expect(out[2]).toBeCloseTo(0, 10);
  });

  it("a shake yaw turns a pitched camera about its own up axis, not about the world y axis", () => {
    const out = new Float64Array(3);
    // R = Rx(b) * Ry(a), c = cos b, s = sin b. Multiplying out gives
    //   row 0 = [cos a, 0, sin a], row 1 = [s sin a, c, -s cos a], row 2 = [-c sin a, s, c cos a].
    // The YXZ form Ry(y) Rx(x) Rz(z) has R[1][2] = -sin x, R[0][2] = sin y cos x,
    // R[2][2] = cos y cos x, R[1][0] = cos x sin z, R[1][1] = cos x cos z. So
    //   x = asin(s cos a), y = atan2(sin a, c cos a), z = atan2(s sin a, c).
    // For b = PI/4 and a = 0.2:
    composeShakeRotation(out, Math.PI / 4, 0, 0, 0, 0.2, 0);

    expect(out[0]).toBeCloseTo(0.765658284366, 9);
    expect(out[1]).toBeCloseTo(0.279187901045, 9);
    expect(out[2]).toBeCloseTo(0.196115743426, 9);
  });

  it("a shake yaw on a camera pitched at 1.4 rad uses the same product, not an Euler sum", () => {
    const out = new Float64Array(3);
    // Same derivation as above with b = 1.4 and a = 0.2. An Euler sum would give (1.4, 0.2, 0).
    composeShakeRotation(out, 1.4, 0, 0, 0, 0.2, 0);

    expect(out[0]).toBeCloseTo(1.308535693804, 9);
    expect(out[1]).toBeCloseTo(0.873031733821, 9);
    expect(out[2]).toBeCloseTo(0.855853582263, 9);
  });

  it("a shake roll on a pitched camera is the plain sum, because Rx(b) Rz(r) is already a YXZ composition", () => {
    const out = new Float64Array(3);
    composeShakeRotation(out, Math.PI / 4, 0, 0, 0, 0, 0.2);

    expect(out[0]).toBeCloseTo(Math.PI / 4, 10);
    expect(out[1]).toBeCloseTo(0, 10);
    expect(out[2]).toBeCloseTo(0.2, 10);
  });

  it("each call overwrites the three output slots", () => {
    const out = new Float64Array(3);
    composeShakeRotation(out, 0, 0, 0, 0.1, 0.2, 0.3);
    composeShakeRotation(out, 0, 0, 0, 0, 0, 0);

    expect(out[0]).toBeCloseTo(0, 12);
    expect(out[1]).toBeCloseTo(0, 12);
    expect(out[2]).toBeCloseTo(0, 12);
  });

  it("at a base pitch of PI/2 yaw and roll merge into one yaw, and the orientation is kept", () => {
    const out = new Float64Array(3);
    // Rx(PI/2) Rz(r) = Ry(-r) Rx(PI/2): turning about the camera z axis, then looking straight up,
    // is a turn about the world y axis. So Ry(a) Rx(PI/2) Rz(r) = Ry(a - r) Rx(PI/2), which is
    // the YXZ angles (PI/2, a - r, 0), not the base split (PI/2, a, r).
    composeShakeRotation(out, Math.PI / 2, 0.3, 0.5, 0, 0, 0);

    expect(out[0]).toBeCloseTo(Math.PI / 2, 10);
    expect(out[1]).toBeCloseTo(-0.2, 10);
    expect(out[2]).toBeCloseTo(0, 10);
  });

  it("a base yaw with a shake roll is Ry(a) Rz(c), a YXZ composition with no pitch", () => {
    const out = new Float64Array(3);
    // R = Ry(a) Rz(c) is the YXZ form with x = 0, so the angles are (0, a, c). The quaternion
    // product is (cos a/2 + j sin a/2)(cos c/2 + k sin c/2), whose i part is sin a/2 sin c/2.
    composeShakeRotation(out, 0, 0.4, 0, 0, 0, 0.3);

    expect(out[0]).toBeCloseTo(0, 10);
    expect(out[1]).toBeCloseTo(0.4, 10);
    expect(out[2]).toBeCloseTo(0.3, 10);
  });

  it("a base roll with a shake yaw turns the rolled camera about its own up axis", () => {
    const out = new Float64Array(3);
    // R = Rz(c) Ry(a), c = 0.7 and a = 0.5, has rows [cos c cos a, -sin c, cos c sin a],
    // [sin c cos a, cos c, sin c sin a], [-sin a, 0, cos a]. With R[1][2] = -sin x,
    // R[0][2] = sin y cos x, R[2][2] = cos y cos x, R[1][0] = cos x sin z, R[1][1] = cos x cos z:
    //   x = asin(-sin c sin a), y = atan2(cos c sin a, cos a), z = atan2(sin c cos a, cos c).
    composeShakeRotation(out, 0, 0, 0.7, 0, 0.5, 0);

    expect(out[0]).toBeCloseTo(-0.313988320546, 9);
    expect(out[1]).toBeCloseTo(0.395786372398, 9);
    expect(out[2]).toBeCloseTo(0.636538713434, 9);
  });

  it("a base roll with a shake pitch turns the rolled camera about its own x axis", () => {
    const out = new Float64Array(3);
    // R = Rz(c) Rx(p), c = 0.7 and p = 0.5, has rows [cos c, -sin c cos p, sin c sin p],
    // [sin c, cos c cos p, -cos c sin p], [0, sin p, cos p]. With the same readout as above:
    //   x = asin(cos c sin p), y = atan2(sin c sin p, cos p), z = atan2(sin c, cos c cos p).
    composeShakeRotation(out, 0, 0, 0.7, 0.5, 0, 0);

    expect(out[0]).toBeCloseTo(0.375443182274, 9);
    expect(out[1]).toBeCloseTo(0.338400035038, 9);
    expect(out[2]).toBeCloseTo(0.76487963067, 9);
  });
});
