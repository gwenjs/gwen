import { describe, it, expect, afterEach } from "vitest";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider.js";
import { closeWorlds, openWorld } from "./g3-world";

const LAYERS = { player: 0, a: 1 };

describe("useCapsuleCollider", () => {
  afterEach(closeWorlds);

  it("calls addCollider with shape: { type: capsule, radius: 0.5, halfHeight: 1 }", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() => useCapsuleCollider({ radius: 0.5, height: 2 }));
    const [call] = world.callsOf("addCollider");
    expect(call?.entityId).toBe(id);
    expect(call?.options.shape).toEqual({ type: "capsule", radius: 0.5, halfHeight: 1 });
  });

  it("halfHeight = height / 2", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() => useCapsuleCollider({ radius: 0.3, height: 1.8 }));
    const [call] = world.callsOf("addCollider");
    expect(call?.entityId).toBe(id);
    expect(call?.options.shape).toEqual({ type: "capsule", radius: 0.3, halfHeight: 0.9 });
  });

  it("handle.colliderId is a number", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawnOnStaticBody(() =>
      useCapsuleCollider({ radius: 0.5, height: 2 }),
    );
    expect(typeof handle.colliderId).toBe("number");
  });

  it("handle.remove() calls removeCollider with the correct colliderId", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawnOnStaticBody(() =>
      useCapsuleCollider({ radius: 0.5, height: 2 }),
    );
    const cid = handle.colliderId;
    handle.remove();
    const [call] = world.callsOf("removeCollider");
    expect(call?.entityId).toBe(id);
    expect(call?.colliderId).toBe(cid);
    expect(world.callsOf("addCollider")[0]?.options.colliderId).toBe(cid);
  });

  it("passes isSensor and material to addCollider", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() =>
      useCapsuleCollider({ radius: 0.5, height: 2, isSensor: true, material: "metal" }),
    );
    const [call] = world.callsOf("addCollider");
    expect(call?.entityId).toBe(id);
    expect(call?.options).toMatchObject({ isSensor: true, material: "metal" });
  });

  it("passes layer and mask to addCollider", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() => {
      useCapsuleCollider({ radius: 0.5, height: 2, layer: 2, mask: 1 });
      useCapsuleCollider({ radius: 0.5, height: 2 });
    });
    const [first, second] = world.callsOf("addCollider");
    expect(first?.entityId).toBe(id);
    expect(first?.options).toMatchObject({ layer: 2, mask: 1 });
    expect(second?.options).not.toHaveProperty("layer");
    expect(second?.options).not.toHaveProperty("mask");
  });

  it("accepts a layer name, an array and layer 0", async () => {
    const world = await openWorld({ layers: LAYERS });
    const { id } = world.spawnOnStaticBody(() => {
      useCapsuleCollider({ radius: 0.5, height: 2, layer: "player", mask: ["a", 4] });
      useCapsuleCollider({ radius: 0.5, height: 2, layer: 0, mask: [] });
    });
    const [named, zero] = world.callsOf("addCollider");
    expect(named?.entityId).toBe(id);
    expect(named?.options).toMatchObject({ layer: "player", mask: ["a", 4] });
    expect(zero?.entityId).toBe(id);
    expect(zero?.options).toMatchObject({ layer: 0, mask: [] });
  });

  it("passes restitution and friction to addCollider, an explicit 0 included, and leaves them out when omitted", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() => {
      useCapsuleCollider({ radius: 0.5, height: 1, restitution: 0, friction: 0 });
      useCapsuleCollider({
        radius: 0.5,
        height: 1,
        material: "rubber",
        restitution: 0.7,
        friction: 2,
      });
      useCapsuleCollider({ radius: 0.5, height: 1 });
    });
    const [zero, rubber, omitted] = world.callsOf("addCollider");
    expect(zero?.entityId).toBe(id);
    expect(zero?.options).toMatchObject({ restitution: 0, friction: 0 });
    expect(rubber?.options).toMatchObject({ material: "rubber", restitution: 0.7, friction: 2 });
    expect(omitted?.options).not.toHaveProperty("restitution");
    expect(omitted?.options).not.toHaveProperty("friction");
  });
});
