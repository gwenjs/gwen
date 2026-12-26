/** The 2D `useJoint` of the public entry, on a real engine. 1 unit per metre, +Y up. */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { disposeWorlds } from "../support/build-world";
import { HINGE, openJoints, useBall } from "../support/joint";

afterEach(disposeWorlds);

describe("useJoint of the entry", () => {
  it("entry pendulum", async () => {
    expect(Object.keys(physics2d)).toContain("useJoint");
    const w = await openJoints();
    const pivot = await w.ball("still");
    const weight = await w.spawn(() => {
      const { id } = useBall("dynamic");
      physics2d.useJoint({ ...HINGE, bodyA: pivot, bodyB: id });
    }, [2, 0]);
    const arms: number[] = [];
    const heights: number[] = [];
    for (let frame = 0; frame < 60; frame += 1) {
      await w.advance(1);
      arms.push(Math.hypot(w.x(weight) - w.x(pivot), w.y(weight) - w.y(pivot)));
      heights.push(w.y(weight));
    }
    expect(Math.min(...heights)).toBeLessThan(-1.5);
    expect(Math.max(...arms)).toBeLessThan(2.05);
    expect(Math.min(...arms)).toBeGreaterThan(1.95);
  });
});
