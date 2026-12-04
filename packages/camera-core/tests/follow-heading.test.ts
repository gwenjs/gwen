// packages/camera-core/tests/follow-heading.test.ts
/**
 * @file The pole threshold of `headingOffset3D`: a target whose facing direction has a horizontal
 * length `h` below `1e-6` has no heading, so the offset is not turned. The engine path cannot
 * pin it: a quaternion stored in the world carries a rounding error of the same size as `h`.
 * Here the quaternion is built in float64, with a yaw of PI/2 and a pitch that leaves `h`.
 */
import { describe, expect, it } from "vitest";
import { quatFromAxisAngle, quatMultiply } from "@gwenjs/math";
import { headingOffset3D } from "../src/follow-heading.js";

/** A yaw of PI/2 (turns `(0, 3, 6)` to `(6, 3, 0)`), tilted up until the horizontal length of the facing direction is `h`. */
function facingWithHorizontalLength(h: number) {
  const yaw = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, Math.PI / 2);
  const pitch = quatFromAxisAngle({ x: 1, y: 0, z: 0 }, Math.acos(h));
  return quatMultiply(yaw, pitch);
}

function turned(h: number): number[] {
  const out = new Float64Array(3);
  const q = facingWithHorizontalLength(h);
  headingOffset3D(out, q.x, q.y, q.z, q.w, 0, 3, 6);
  return Array.from(out);
}

describe("headingOffset3D — the pole threshold", () => {
  const NO_HEADING = [
    { case: "0 (exactly up)", h: 0 },
    { case: "1e-7", h: 1e-7 },
    { case: "9.9e-7 (just below 1e-6)", h: 9.9e-7 },
  ] as const;

  it.each(NO_HEADING)(
    "headingOffset3D leaves the offset (0, 3, 6) unturned for a facing direction of horizontal length $case",
    ({ h }) => {
      const [x, y, z] = turned(h);

      expect(x).toBeCloseTo(0);
      expect(y).toBeCloseTo(3);
      expect(z).toBeCloseTo(6);
    },
  );

  const HEADING = [
    { case: "1.01e-6 (just above 1e-6)", h: 1.01e-6 },
    { case: "2e-6", h: 2e-6 },
  ] as const;

  it.each(HEADING)(
    "headingOffset3D turns the offset (0, 3, 6) to (6, 3, 0) for a yaw of PI/2 and a facing direction of horizontal length $case",
    ({ h }) => {
      const [x, y, z] = turned(h);

      expect(x).toBeCloseTo(6);
      expect(y).toBeCloseTo(3);
      expect(z).toBeCloseTo(0);
    },
  );
});
