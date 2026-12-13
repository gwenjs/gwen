/**
 * @file useSphereCollider() composable tests.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { physicsRig, type PhysicsRig } from "../support/g5-physics-rig";
import { useSphereCollider } from "../../src/composables/use-sphere-collider.js";

describe("useSphereCollider", () => {
  let rig: PhysicsRig;

  beforeEach(async () => {
    rig = await physicsRig();
  });

  afterEach(async () => {
    await rig.stop();
  });

  it("calls addBallCollider with the correct radius", async () => {
    const { entityId } = await rig.mount(() => useSphereCollider({ radius: 16 }));
    expect(rig.log.addBallCollider).toContainEqual([entityId, 16, expect.anything()]);
  });

  it("returns colliderId equal to the bodyHandle", async () => {
    expect((await rig.mount(() => useSphereCollider({ radius: 8 }))).result.colliderId).toBe(99);
  });

  it("isSensor defaults to false", async () => {
    expect((await rig.mount(() => useSphereCollider({ radius: 8 }))).result.isSensor).toBe(false);
  });

  it("passes isSensor: true to addBallCollider", async () => {
    const { result } = await rig.mount(() => useSphereCollider({ radius: 10, isSensor: true }));
    expect(rig.log.addBallCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ isSensor: true }),
    ]);
    expect(result.isSensor).toBe(true);
  });

  it("passes offsetX/offsetY to addBallCollider, not to addRigidBody", async () => {
    const { entityId } = await rig.mount(() =>
      useSphereCollider({ radius: 10, offsetX: 2, offsetY: 4 }),
    );
    expect(rig.log.addRigidBody).toContainEqual([entityId, "fixed"]);
    expect(rig.log.addBallCollider).toContainEqual([
      entityId,
      10,
      expect.objectContaining({ offsetX: 2, offsetY: 4 }),
    ]);
  });

  it("passes no offset to addBallCollider when none is given", async () => {
    const { entityId } = await rig.mount(() => useSphereCollider({ radius: 10 }));
    expect(rig.log.addRigidBody).toContainEqual([entityId, "fixed"]);
    expect(rig.log.addBallCollider).toContainEqual([entityId, 10, {}]);
  });

  it("passes layer/mask to addBallCollider", async () => {
    await rig.mount(() => useSphereCollider({ radius: 10, layer: 1, mask: 6 }));
    expect(rig.log.addBallCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ layer: 1, mask: 6 }),
    ]);
  });

  it("creates a fixed body", async () => {
    await rig.mount(() => useSphereCollider({ radius: 5 }));
    expect(rig.log.addRigidBody).toContainEqual([expect.anything(), "fixed"]);
  });

  it("never calls addBoxCollider", async () => {
    await rig.mount(() => useSphereCollider({ radius: 5 }));
    expect(rig.log.addBoxCollider).toHaveLength(0);
  });
});
