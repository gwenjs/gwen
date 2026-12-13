/**
 * @file Bulk-operation behaviour for composables.
 * Wall-clock budgets for the same operations live in `bench/timing-gate.test.ts`.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { physicsRig, type PhysicsRig } from "../support/g5-physics-rig";
import { useDynamicBody } from "../../src/composables/use-dynamic-body.js";
import { useStaticBody } from "../../src/composables/use-static-body.js";

describe("Bulk operations", () => {
  let rig: PhysicsRig;

  beforeEach(async () => {
    rig = await physicsRig();
  });

  afterEach(async () => {
    await rig.stop();
  });

  it("creates 1000 static bodies, one rigid body each", async () => {
    await rig.mount(() => {
      for (let i = 0; i < 1_000; i++) {
        useStaticBody();
      }
    });
    expect(rig.log.addRigidBody).toHaveLength(1_000);
  });

  it("forwards 1000 impulses to the physics service", async () => {
    const { result: body } = await rig.mount(() => useDynamicBody());
    for (let i = 0; i < 1_000; i++) {
      body.applyImpulse(1, 0);
    }
    expect(rig.log.applyImpulse).toHaveLength(1_000);
  });
});
