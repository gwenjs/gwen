import { vi, describe, it, expect, beforeEach } from "vitest";
import { createEntityId } from "@gwenjs/schema";
import type { Physics3DBodyHandle } from "../../src/types.js";

vi.mock("@gwenjs/core/internal", () => ({
  _getActorEntityId: vi.fn(() => 1n),
}));

vi.mock("../../src/composables/collider-id.js", () => ({
  nextColliderId: vi.fn(() => 1),
}));

const mockBodyHandle: Physics3DBodyHandle = {
  bodyId: 1,
  entityId: createEntityId(0, 0),
  kind: "fixed",
  mass: 1,
  linearDamping: 0,
  angularDamping: 0,
};

const mockPhysics3D = {
  createBody: vi.fn(() => mockBodyHandle),
  removeBody: vi.fn(() => true),
  applyImpulse: vi.fn(() => true),
  applyAngularImpulse: vi.fn(() => true),
  applyTorque: vi.fn(() => true),
  setLinearVelocity: vi.fn(() => true),
  getLinearVelocity: vi.fn(() => ({ x: 1, y: 2, z: 3 })),
  getAngularVelocity: vi.fn(() => ({ x: 0.1, y: 0.2, z: 0.3 })),
  addCollider: vi.fn(() => true),
  removeCollider: vi.fn(() => true),
};

vi.mock("../../src/composables.js", () => ({
  usePhysics3D: vi.fn(() => mockPhysics3D),
}));

import { useSphereCollider } from "../../src/composables/use-sphere-collider.js";

describe("useSphereCollider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPhysics3D.addCollider.mockReturnValue(true);
    mockPhysics3D.removeCollider.mockReturnValue(true);
  });

  it("calls addCollider with shape: { type: sphere, radius: 1.5 }", () => {
    useSphereCollider({ radius: 1.5 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({
        shape: { type: "sphere", radius: 1.5 },
      }),
    );
  });

  it("handle.colliderId is a number", () => {
    const handle = useSphereCollider({ radius: 1 });
    expect(typeof handle.colliderId).toBe("number");
  });

  it("handle.remove() calls removeCollider with the correct colliderId", () => {
    const handle = useSphereCollider({ radius: 1 });
    const cid = handle.colliderId;
    handle.remove();
    expect(mockPhysics3D.removeCollider).toHaveBeenCalledWith(1n, cid);
  });

  it("passes isSensor to addCollider", () => {
    useSphereCollider({ radius: 0.5, isSensor: true });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ isSensor: true }),
    );
  });

  it("passes material to addCollider", () => {
    useSphereCollider({ radius: 1, material: "rubber" });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ material: "rubber" }),
    );
  });

  it("passes layer and mask to addCollider", () => {
    useSphereCollider({ radius: 1, layer: 2, mask: 1 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: 2, mask: 1 }),
    );
    mockPhysics3D.addCollider.mockClear();
    useSphereCollider({ radius: 1 });
    const calls: readonly unknown[] = mockPhysics3D.addCollider.mock.calls;
    const first = calls[0];
    if (!Array.isArray(first)) throw new Error("addCollider was not called");
    const passed: unknown = first[1];
    expect(passed).not.toHaveProperty("layer");
    expect(passed).not.toHaveProperty("mask");
  });

  it("accepts a layer name, an array and layer 0", () => {
    useSphereCollider({ radius: 1, layer: "player", mask: ["a", 4] });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: "player", mask: ["a", 4] }),
    );
    mockPhysics3D.addCollider.mockClear();
    useSphereCollider({ radius: 1, layer: 0, mask: [] });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: 0, mask: [] }),
    );
  });

  it("passes restitution and friction to addCollider, an explicit 0 included, and leaves them out when omitted", () => {
    useSphereCollider({ radius: 1, restitution: 0, friction: 0 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ restitution: 0, friction: 0 }),
    );
    useSphereCollider({ radius: 1, material: "rubber", restitution: 0.7, friction: 2 });
    expect(mockPhysics3D.addCollider).toHaveBeenLastCalledWith(
      1n,
      expect.objectContaining({ material: "rubber", restitution: 0.7, friction: 2 }),
    );
    mockPhysics3D.addCollider.mockClear();
    useSphereCollider({ radius: 1 });
    const calls: readonly unknown[] = mockPhysics3D.addCollider.mock.calls;
    const first = calls[0];
    if (!Array.isArray(first)) throw new Error("addCollider was not called");
    const passed: unknown = first[1];
    expect(passed).not.toHaveProperty("restitution");
    expect(passed).not.toHaveProperty("friction");
  });
});
