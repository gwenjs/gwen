/** What the joint guide says of a 2D joint, on the real WASM. */
import { afterEach, describe, expect, it } from "vitest";

import { useActor } from "#gwen/actor";
import * as physics2d from "@gwenjs/physics2d";
import { disposeWorlds, openEngine } from "../support/build-world";
import { HINGE, openJoints } from "../support/joint";
import { DoorActor, PostActor, spawnDoor } from "../support/joint-door";

afterEach(disposeWorlds);

/** The upper limit of the guide door. */
const OPEN = Math.PI / 2;

describe("the 2D joint guide", () => {
  it("the guide door stops at its limit", async () => {
    expect(Object.keys(physics2d)).toContain("useJoint");
    const { handle } = await openEngine(64);
    const { engine } = handle;
    // The default scale, 50 units per metre, and the view from above of the guide.
    await engine.use(physics2d.Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
    await engine.use(PostActor.plugin);
    await engine.use(DoorActor.plugin);
    const door = engine.run(() => spawnDoor(200, 200));
    const physics = engine.inject("physics2d");
    const angles = async (frames: number): Promise<number[]> => {
      const seen: number[] = [];
      for (let frame = 0; frame < frames; frame += 1) {
        await handle.advance(1, 1 / 60);
        seen.push(physics.getPosition(door)?.rotation ?? Number.NaN);
      }
      return seen;
    };
    // Without its motor the door stays shut.
    expect(Math.max(...(await angles(300)))).toBeLessThan(OPEN - 0.05);
    engine.run(() => useActor(DoorActor).get()?.open());
    const opened = await angles(300);
    expect(Math.max(...opened)).toBeLessThan(OPEN + 0.05);
    expect(Math.min(...opened.slice(120))).toBeGreaterThan(OPEN - 0.05);
    const at = physics.getPosition(door) ?? { x: Number.NaN, y: Number.NaN };
    expect(Math.hypot(at.x - 200, at.y - 200)).toBeCloseTo(50, 0);
  });

  it("position holds, speed 0 drifts", async () => {
    expect(Object.keys(physics2d)).toContain("useJoint");
    const w = await openJoints(-10);
    // Two circles of radius 0.5, each 2 away from its hinge.
    const hung = async (y: number) => {
      const pivot = await w.ball("still", [0, y]);
      const load = await w.ball("dynamic", [2, y]);
      const hinge = w.engine.run(() => physics2d.useJoint({ ...HINGE, bodyA: pivot, bodyB: load }));
      return { hinge, angle: () => Math.atan2(w.y(load) - y, w.x(load)) };
    };
    const held = await hung(0);
    const braked = await hung(20);
    held.hinge.setMotorPosition(0, 10_000, 2_000);
    braked.hinge.setMotorVelocity(0, 1e6);
    await w.advance(300);
    expect(Math.abs(held.angle())).toBeLessThan(0.1);
    expect(braked.angle()).toBeLessThan(-0.3);
  });
});
