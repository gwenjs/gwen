/**
 * Real physics2d WASM. `setLinearDamping` makes a moving body's speed decay,
 * an undamped twin keeps its speed, and damping 0 stops the decay.
 */
import { describe, expect, it } from "vitest";

import type { EntityId } from "../../src/index.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI } from "../../../physics2d/src/types";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const DT = 1 / 60;
const LAUNCH_SPEED = 10;
const DAMPING = 5;

interface Bodies {
  physics: Physics2DAPI;
  free: EntityId;
  damped: EntityId;
}

/** Two bodies with no collider, launched at the same speed. Nothing can touch them. */
async function openBodies(handle: RealEngineHandle): Promise<Bodies> {
  await handle.engine.use(
    Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: 0 }, maxEntities: 32 }),
  );
  const physics = handle.engine.inject("physics2d");
  const free = handle.engine.createEntity();
  const damped = handle.engine.createEntity();
  const launch = { gravityScale: 0, mass: 1, initialVelocity: { vx: LAUNCH_SPEED, vy: 0 } };
  physics.addRigidBody(free, "dynamic", 0, 0, launch);
  physics.addRigidBody(damped, "dynamic", 0, 10, launch);
  return { physics, free, damped };
}

function speed(physics: Physics2DAPI, id: EntityId): number {
  const velocity = physics.getLinearVelocity(id);
  if (velocity === null) {
    throw new Error("expected a body");
  }
  return velocity.x;
}

describe("physics2d setLinearDamping on the real wasm", () => {
  it("setLinearDamping(5) on a moving body makes its speed fall below an undamped twin after 30 steps", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
    try {
      const { physics, free, damped } = await openBodies(handle);
      physics.setLinearDamping(damped, DAMPING);
      await handle.advance(30, DT);
      const freeSpeed = speed(physics, free);
      const dampedSpeed = speed(physics, damped);
      expect(freeSpeed).toBeCloseTo(LAUNCH_SPEED, 3);
      expect(dampedSpeed).toBeLessThan(LAUNCH_SPEED / 2);
      expect(dampedSpeed).toBeGreaterThan(0);
    } finally {
      await handle.dispose();
    }
  });

  it("a damped body is slower at every checkpoint: 10, 20 and 30 steps", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
    try {
      const { physics, damped } = await openBodies(handle);
      physics.setLinearDamping(damped, DAMPING);
      await handle.advance(10, DT);
      const at10 = speed(physics, damped);
      await handle.advance(10, DT);
      const at20 = speed(physics, damped);
      await handle.advance(10, DT);
      const at30 = speed(physics, damped);
      expect(at10).toBeGreaterThan(at20);
      expect(at20).toBeGreaterThan(at30);
      expect(at30).toBeGreaterThan(0);
    } finally {
      await handle.dispose();
    }
  });

  it("setLinearDamping(0) after a damped phase stops the decay", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
    try {
      const { physics, damped } = await openBodies(handle);
      physics.setLinearDamping(damped, DAMPING);
      await handle.advance(10, DT);
      const decayed = speed(physics, damped);
      physics.setLinearDamping(damped, 0);
      await handle.advance(10, DT);
      const afterReset = speed(physics, damped);
      expect(decayed).toBeLessThan(LAUNCH_SPEED);
      expect(afterReset).toBeCloseTo(decayed, 3);
    } finally {
      await handle.dispose();
    }
  });
});
