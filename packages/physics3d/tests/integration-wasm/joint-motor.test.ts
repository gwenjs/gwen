/**
 * The motors of the 3D slider and hinge on the real engine, by `useJoint` and by the service.
 * Rig of `crates/gwen-core/tests/physics3d_joint.rs`: a fixed base and a load of 1 kg, both at the
 * origin, in a world of its own for each way. Real WASM, 60 Hz.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useJoint, type UseJointHandle } from "../../src/composables/use-joint";
import type { Physics3DAPI } from "../../src/types/api";
import type { RevoluteJointOpts } from "../../src/types/joints";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

type Kind = "prismatic" | "revolute";
type Motor = Pick<UseJointHandle, "setMotorVelocity" | "setMotorPosition">;

const WAYS = ["useJoint", "service"] as const;
const X = { x: 1, y: 0, z: 0 };
const Y = { x: 0, y: 1, z: 0 };
const Z = { x: 0, y: 0, z: 1 };

function byService(physics: Physics3DAPI, kind: Kind, opts: RevoluteJointOpts): Motor {
  const id =
    kind === "prismatic" ? physics.addPrismaticJoint(opts) : physics.addRevoluteJoint(opts);
  return {
    setMotorVelocity: (velocity, maxForce) => physics.setJointMotorVelocity(id, velocity, maxForce),
    setMotorPosition: (target, stiffness, damping) =>
      physics.setJointMotorPosition(id, target, stiffness, damping),
  };
}

async function rig(way: (typeof WAYS)[number], kind: Kind, axis: typeof X, gravityY = 0) {
  const world = await openActorWorld(gravityY);
  const { engine, physics, advance } = world;
  const base = engine.createEntity();
  const load = engine.createEntity();
  physics.createBody(base, { kind: "fixed" });
  physics.createBody(load, { mass: 1 });
  // A hinge needs an inertia to turn; a slider needs no collider.
  if (kind === "revolute") physics.addCollider(load, { shape: { type: "sphere", radius: 0.5 } });
  const opts = { bodyA: base, bodyB: load, axis };
  const motor: Motor =
    way === "useJoint"
      ? engine.run(() => useJoint({ type: kind, ...opts }))
      : byService(physics, kind, opts);
  const state = () => physics.getBodyState(load);
  return { physics, advance, load, motor, state };
}

function near(value: number | undefined, expected: number, within: number, what: string) {
  const got = value ?? Number.NaN;
  const said = `${what}: ${got}, expected ${expected} within ${within}`;
  expect(Math.abs(got - expected), said).toBeLessThanOrEqual(within);
}

describe("3D joint motors on the real engine", () => {
  afterEach(disposeActorWorlds);

  it("a slider velocity motor moves its body along its axis at 1 m/s", async () => {
    for (const way of WAYS) {
      const { motor, advance, state } = await rig(way, "prismatic", X);
      motor.setMotorVelocity(1, 100);
      await advance(60);
      near(state()?.linearVelocity.x, 1, 1e-3, `${way}: speed`);
      near(state()?.position.x, 1, 2e-2, `${way}: travel`);
    }
  });

  it("a slider position motor brings its body 2 m along its axis", async () => {
    for (const way of WAYS) {
      const { motor, advance, state } = await rig(way, "prismatic", X);
      motor.setMotorPosition(2, 100, 20);
      await advance(300);
      near(state()?.position.x, 2, 1e-2, way);
    }
  });

  it("a hinge position motor ends at its target angle", async () => {
    for (const way of WAYS) {
      const { motor, advance, state } = await rig(way, "revolute", Z);
      motor.setMotorPosition(2, 100, 20);
      await advance(120);
      const turn = state()?.rotation;
      const angle = turn === undefined ? undefined : 2 * Math.atan2(turn.z, turn.w);
      near(angle, 1.999_692, 1e-3, way);
    }
  });

  it("a vertical slider lifts only with a maxForce above the weight", async () => {
    // The load weighs 10 N.
    for (const way of WAYS) {
      const weak = await rig(way, "prismatic", Y, -10);
      weak.motor.setMotorVelocity(1, 9);
      await weak.advance(60);
      near(weak.state()?.linearVelocity.y, -1, 1e-2, `${way}: 9 N`);

      const strong = await rig(way, "prismatic", Y, -10);
      strong.motor.setMotorVelocity(1, 11);
      await strong.advance(60);
      near(strong.state()?.linearVelocity.y, 1, 1e-3, `${way}: 11 N`);
    }
  });

  it("a slider motor of speed 0 holds a load that falls without it", async () => {
    for (const way of WAYS) {
      const held = await rig(way, "prismatic", Y, -10);
      held.motor.setMotorVelocity(0, 20);
      await held.advance(300);
      near(held.state()?.position.y, 0, 1e-3, `${way}: held`);

      const free = await rig(way, "prismatic", Y, -10);
      await free.advance(300);
      expect(free.state()?.position.y, `${way}: no motor`).toBeLessThan(-60);
    }
  });

  it("a sleeping body starts to move when its motor is set", async () => {
    const calls: [string, (motor: Motor) => void][] = [
      ["velocity", (motor) => motor.setMotorVelocity(1, 100)],
      ["position", (motor) => motor.setMotorPosition(1, 100, 20)],
    ];
    for (const way of WAYS) {
      for (const [name, call] of calls) {
        const { physics, motor, advance, load, state } = await rig(way, "prismatic", X);
        await advance(1);
        physics.setBodySleeping(load, true);
        expect(physics.isBodySleeping(load), `${way} ${name}: asleep`).toBe(true);
        call(motor);
        await advance(30);
        expect(state()?.position.x, `${way} ${name}: travel`).toBeGreaterThan(0.3);
      }
    }
  });

  it("a slow slider motor still pushes after 300 frames", async () => {
    // Slower than the sleep threshold of the engine.
    for (const way of WAYS) {
      const { motor, advance, state } = await rig(way, "prismatic", X);
      motor.setMotorVelocity(0.1, 100);
      await advance(300);
      near(state()?.position.x, 0.5, 5e-3, way);
    }
  });
});
