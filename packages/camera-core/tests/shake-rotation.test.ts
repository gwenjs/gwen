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
 *
 * Not typechecked: `packages/camera-core/tsconfig.json` includes `src` only. Nothing here
 * compiles only because of that.
 */

import { describe, expect, it } from "vitest";

type Compose = (
  out: Float64Array,
  baseX: number,
  baseY: number,
  baseZ: number,
  shakeX: number,
  shakeY: number,
  shakeZ: number,
) => void;

/** Load the module and its function by name. A missing module or export fails an assertion. */
async function loadCompose(): Promise<Compose> {
  let loadFailure: string | undefined;
  let loaded: unknown;
  try {
    loaded = await import("../src/shake-rotation.js");
  } catch (error) {
    loadFailure = error instanceof Error ? error.message : String(error);
  }
  expect(loadFailure === undefined, "shake-rotation module exists").toBe(true);
  const fn: unknown = Reflect.get(Object(loaded), "composeShakeRotation");
  expect(typeof fn, "composeShakeRotation is exported as a function").toBe("function");
  if (typeof fn !== "function") throw new Error("composeShakeRotation is not a function");
  return (out, ...angles) => {
    Reflect.apply(fn, undefined, [out, ...angles]);
  };
}

describe("composeShakeRotation", () => {
  it("an identity base gives the shake angles back", async () => {
    const compose = await loadCompose();
    const out = new Float64Array(3);
    compose(out, 0, 0, 0, 0.1, 0.2, 0.3);

    expect(out[0]).toBeCloseTo(0.1, 10);
    expect(out[1]).toBeCloseTo(0.2, 10);
    expect(out[2]).toBeCloseTo(0.3, 10);
  });

  it("a base yaw of PI/2 with a shake pitch p turns the camera by p about its own x axis", async () => {
    const compose = await loadCompose();
    const out = new Float64Array(3);
    // q_base * q_shake = Ry(PI/2) * Rx(0.3). That product is already a YXZ Euler composition
    // (yaw first, then pitch, no roll), so the angles are (0.3, PI/2, 0).
    compose(out, 0, Math.PI / 2, 0, 0.3, 0, 0);

    expect(out[0]).toBeCloseTo(0.3, 10);
    expect(out[1]).toBeCloseTo(Math.PI / 2, 10);
    expect(out[2]).toBeCloseTo(0, 10);
  });

  it("a shake yaw turns a pitched camera about its own up axis, not about the world y axis", async () => {
    const compose = await loadCompose();
    const out = new Float64Array(3);
    // R = Rx(b) * Ry(a), c = cos b, s = sin b. Multiplying out gives
    //   row 0 = [cos a, 0, sin a], row 1 = [s sin a, c, -s cos a], row 2 = [-c sin a, s, c cos a].
    // The YXZ form Ry(y) Rx(x) Rz(z) has R[1][2] = -sin x, R[0][2] = sin y cos x,
    // R[2][2] = cos y cos x, R[1][0] = cos x sin z, R[1][1] = cos x cos z. So
    //   x = asin(s cos a), y = atan2(sin a, c cos a), z = atan2(s sin a, c).
    // For b = PI/4 and a = 0.2:
    compose(out, Math.PI / 4, 0, 0, 0, 0.2, 0);

    expect(out[0]).toBeCloseTo(0.765658284366, 9);
    expect(out[1]).toBeCloseTo(0.279187901045, 9);
    expect(out[2]).toBeCloseTo(0.196115743426, 9);
  });

  it("a shake yaw on a camera pitched at 1.4 rad uses the same product, not an Euler sum", async () => {
    const compose = await loadCompose();
    const out = new Float64Array(3);
    // Same derivation as above with b = 1.4 and a = 0.2. An Euler sum would give (1.4, 0.2, 0).
    compose(out, 1.4, 0, 0, 0, 0.2, 0);

    expect(out[0]).toBeCloseTo(1.308535693804, 9);
    expect(out[1]).toBeCloseTo(0.873031733821, 9);
    expect(out[2]).toBeCloseTo(0.855853582263, 9);
  });

  it("a shake roll on a pitched camera is the plain sum, because Rx(b) Rz(r) is already a YXZ composition", async () => {
    const compose = await loadCompose();
    const out = new Float64Array(3);
    compose(out, Math.PI / 4, 0, 0, 0, 0, 0.2);

    expect(out[0]).toBeCloseTo(Math.PI / 4, 10);
    expect(out[1]).toBeCloseTo(0, 10);
    expect(out[2]).toBeCloseTo(0.2, 10);
  });

  it("each call overwrites the three output slots", async () => {
    const compose = await loadCompose();
    const out = new Float64Array(3);
    compose(out, 0, 0, 0, 0.1, 0.2, 0.3);
    compose(out, 0, 0, 0, 0, 0, 0);

    expect(out[0]).toBeCloseTo(0, 12);
    expect(out[1]).toBeCloseTo(0, 12);
    expect(out[2]).toBeCloseTo(0, 12);
  });
});
