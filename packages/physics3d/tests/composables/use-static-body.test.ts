import { describe, it, expect, afterEach } from "vitest";
import { useStaticBody } from "../../src/composables/use-static-body.js";
import { closeWorlds, openWorld } from "./g3-world";

/** A fixed body starts at the pose of the actor's 3D node: here a new node at the origin. */
const AT_NODE_ORIGIN = {
  kind: "fixed",
  initialPosition: { x: 0, y: 0, z: 0 },
  initialRotation: { x: 0, y: 0, z: 0, w: 1 },
};

describe("useStaticBody", () => {
  afterEach(closeWorlds);

  it("calls createBody with kind: fixed", async () => {
    const world = await openWorld();
    const { id } = world.spawn(() => useStaticBody());
    const [call] = world.callsOf("createBody");
    expect(call?.entityId).toBe(id);
    expect(call?.options).toEqual(AT_NODE_ORIGIN);
    expect(world.physics.hasBody(id)).toBe(true);
  });

  it("handle.bodyId equals mockBodyHandle.bodyId (99)", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useStaticBody());
    const [call] = world.callsOf("createBody");
    expect(typeof handle.bodyId).toBe("number");
    expect(handle.bodyId).toBe(call?.result.bodyId);
  });

  it("handle.active is true initially", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useStaticBody());
    expect(handle.active).toBe(true);
  });

  it("handle.disable() calls removeBody and sets active to false", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useStaticBody());
    handle.disable();
    const [call] = world.callsOf("removeBody");
    expect(call?.entityId).toBe(id);
    expect(world.physics.hasBody(id)).toBe(false);
    expect(handle.active).toBe(false);
  });

  it("handle.enable() after disable calls createBody again and sets active to true", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useStaticBody());
    handle.disable();
    const before = world.callsOf("createBody").length;
    handle.enable();
    const created = world.callsOf("createBody");
    expect(created).toHaveLength(before + 1);
    expect(created[before]?.entityId).toBe(id);
    expect(created[before]?.options).toEqual(AT_NODE_ORIGIN);
    expect(world.physics.hasBody(id)).toBe(true);
    expect(handle.active).toBe(true);
  });

  it("handle.enable() when already enabled is a no-op", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useStaticBody());
    const before = world.callsOf("createBody").length;
    handle.enable();
    expect(world.callsOf("createBody")).toHaveLength(before);
  });

  it("handle.disable() when already disabled is a no-op", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useStaticBody());
    handle.disable();
    const before = world.callsOf("removeBody").length;
    handle.disable();
    expect(world.callsOf("removeBody")).toHaveLength(before);
  });
});
