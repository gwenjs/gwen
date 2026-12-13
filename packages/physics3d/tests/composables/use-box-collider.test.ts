import { describe, it, expect, afterEach } from "vitest";
import { useBoxCollider } from "../../src/composables/use-box-collider.js";
import { closeWorlds, openWorld } from "./g3-world";

const LAYERS = { player: 0, a: 1 };

describe("useBoxCollider", () => {
  afterEach(closeWorlds);

  it("calls addCollider with correct box shape for w:2, h:4, d:3", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() => useBoxCollider({ w: 2, h: 4, d: 3 }));
    const [call] = world.callsOf("addCollider");
    expect(call?.entityId).toBe(id);
    expect(call?.options.shape).toEqual({ type: "box", halfX: 1, halfY: 2, halfZ: 1.5 });
  });

  it("d defaults to w when omitted: w:2, h:4 → halfZ = 1 (w/2)", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() => useBoxCollider({ w: 2, h: 4 }));
    const [call] = world.callsOf("addCollider");
    expect(call?.entityId).toBe(id);
    expect(call?.options.shape).toEqual({ type: "box", halfX: 1, halfY: 2, halfZ: 1 });
  });

  it("handle.colliderId is a number", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawnOnStaticBody(() => useBoxCollider({ w: 1, h: 1 }));
    expect(typeof handle.colliderId).toBe("number");
  });

  it("handle.remove() calls removeCollider with the same colliderId", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawnOnStaticBody(() => useBoxCollider({ w: 1, h: 1 }));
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
      useBoxCollider({ w: 2, h: 2, isSensor: true, material: "ice" }),
    );
    const [call] = world.callsOf("addCollider");
    expect(call?.entityId).toBe(id);
    expect(call?.options).toMatchObject({ isSensor: true, material: "ice" });
  });

  it("passes offset values to addCollider", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() =>
      useBoxCollider({ w: 1, h: 1, offsetX: 0.5, offsetY: 1.0, offsetZ: -0.5 }),
    );
    const [call] = world.callsOf("addCollider");
    expect(call?.entityId).toBe(id);
    expect(call?.options).toMatchObject({ offsetX: 0.5, offsetY: 1.0, offsetZ: -0.5 });
  });

  it("passes layer and mask to addCollider", async () => {
    const world = await openWorld();
    const { id } = world.spawnOnStaticBody(() => {
      useBoxCollider({ w: 1, h: 1, layer: 2, mask: 1 });
      useBoxCollider({ w: 1, h: 1 });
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
      useBoxCollider({ w: 1, h: 1, layer: "player", mask: ["a", 4] });
      useBoxCollider({ w: 1, h: 1, layer: 0, mask: [] });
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
      useBoxCollider({ w: 1, h: 1, restitution: 0, friction: 0 });
      useBoxCollider({ w: 1, h: 1, material: "rubber", restitution: 0.7, friction: 2 });
      useBoxCollider({ w: 1, h: 1 });
    });
    const [zero, rubber, omitted] = world.callsOf("addCollider");
    expect(zero?.entityId).toBe(id);
    expect(zero?.options).toMatchObject({ restitution: 0, friction: 0 });
    expect(rubber?.options).toMatchObject({ material: "rubber", restitution: 0.7, friction: 2 });
    expect(omitted?.options).not.toHaveProperty("restitution");
    expect(omitted?.options).not.toHaveProperty("friction");
  });
});
