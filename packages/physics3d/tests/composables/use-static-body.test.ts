import { describe, it, expect, afterEach } from "vitest";
import { useStaticBody } from "../../src/composables/use-static-body.js";
import { closeWorlds, openWorld } from "./g3-world";

describe("useStaticBody", () => {
  afterEach(closeWorlds);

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

  it("handle.disable() when already disabled is a no-op", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useStaticBody());
    handle.disable();
    const before = world.callsOf("removeBody").length;
    handle.disable();
    expect(world.callsOf("removeBody")).toHaveLength(before);
  });
});
