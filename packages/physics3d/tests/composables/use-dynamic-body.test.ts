import { describe, it, expect, afterEach } from "vitest";
import { useDynamicBody } from "../../src/composables/use-dynamic-body.js";
import { closeWorlds, openWorld } from "./g3-world";

const DT = 0.016;

describe("useDynamicBody", () => {
  afterEach(closeWorlds);

  it("calls createBody with kind: dynamic", async () => {
    const world = await openWorld();
    const { id } = world.spawn(() => useDynamicBody());
    const [call] = world.callsOf("createBody");
    expect(call?.entityId).toBe(id);
    expect(call?.options).toMatchObject({ kind: "dynamic" });
    expect(world.physics.hasBody(id)).toBe(true);
  });

  it("handle.bodyId equals mockBodyHandle.bodyId (42)", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    const [call] = world.callsOf("createBody");
    expect(typeof handle.bodyId).toBe("number");
    expect(handle.bodyId).toBe(call?.result.bodyId);
  });

  it("handle.active is true initially", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    expect(handle.active).toBe(true);
  });

  it("applyImpulse(4,5,6) calls applyImpulse with {x:4, y:5, z:6}", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    handle.applyImpulse(4, 5, 6);
    const [call] = world.callsOf("applyImpulse");
    expect(call?.entityId).toBe(id);
    expect(call?.vector).toEqual({ x: 4, y: 5, z: 6 });
  });

  it("applyTorque(7,8,9) calls applyTorque with {x:7, y:8, z:9}", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    handle.applyTorque(7, 8, 9);
    const [call] = world.callsOf("applyTorque");
    expect(call?.entityId).toBe(id);
    expect(call?.vector).toEqual({ x: 7, y: 8, z: 9 });
  });

  it("setVelocity(1,2,3) calls setLinearVelocity with {x:1, y:2, z:3}", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    handle.setVelocity(1, 2, 3);
    const [call] = world.callsOf("setLinearVelocity");
    expect(call?.entityId).toBe(id);
    expect(call?.vector).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("velocity getter returns {x:1, y:2, z:3} from mock", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    world.physics.setLinearVelocity(id, { x: 1, y: 2, z: 3 });
    expect(handle.velocity).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("angularVelocity getter returns {x:0.1, y:0.2, z:0.3} from mock", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    world.physics.setAngularVelocity(id, { x: 0.1, y: 0.2, z: 0.3 });
    expect(handle.angularVelocity.x).toBeCloseTo(0.1, 6);
    expect(handle.angularVelocity.y).toBeCloseTo(0.2, 6);
    expect(handle.angularVelocity.z).toBeCloseTo(0.3, 6);
  });

  it("velocity returns zero vector when body is inactive", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    world.physics.setLinearVelocity(id, { x: 1, y: 2, z: 3 });
    handle.disable();
    expect(handle.velocity).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("angularVelocity returns zero vector when getAngularVelocity returns undefined", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    world.physics.setAngularVelocity(id, { x: 0.1, y: 0.2, z: 0.3 });
    // The service stores no velocity for an entity without a body.
    world.physics.removeBody(id);
    expect(world.physics.getAngularVelocity(id)).toBeUndefined();
    expect(handle.angularVelocity).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("disable() calls removeBody and sets active to false", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    handle.disable();
    const [call] = world.callsOf("removeBody");
    expect(call?.entityId).toBe(id);
    expect(world.physics.hasBody(id)).toBe(false);
    expect(handle.active).toBe(false);
  });

  it("enable() after disable calls createBody again and sets active to true", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    handle.disable();
    const before = world.callsOf("createBody").length;
    handle.enable();
    const created = world.callsOf("createBody");
    expect(created).toHaveLength(before + 1);
    expect(created[before]?.entityId).toBe(id);
    expect(world.physics.hasBody(id)).toBe(true);
    expect(handle.active).toBe(true);
  });

  it("enable() when already enabled is a no-op", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    const before = world.callsOf("createBody").length;
    handle.enable();
    expect(world.callsOf("createBody")).toHaveLength(before);
  });

  it("disable() when already disabled is a no-op", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    handle.disable();
    const before = world.callsOf("removeBody").length;
    handle.disable();
    expect(world.callsOf("removeBody")).toHaveLength(before);
  });

  it("applyForce is a no-op when body is inactive", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    handle.disable();
    const before = world.callsOf("applyImpulse").length;
    handle.applyForce(1, 2, 3);
    expect(world.callsOf("applyImpulse")).toHaveLength(before);
  });

  it("passes options to createBody (mass, gravityScale, etc.)", async () => {
    const world = await openWorld();
    const { id } = world.spawn(() =>
      useDynamicBody({ mass: 5, gravityScale: 0.5, ccdEnabled: true }),
    );
    const [call] = world.callsOf("createBody");
    expect(call?.entityId).toBe(id);
    expect(call?.options).toMatchObject({
      kind: "dynamic",
      mass: 5,
      gravityScale: 0.5,
      ccdEnabled: true,
    });
  });

  it("applyForce accumulates force×dt into one impulse per frame", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    handle.applyForce(100, 200, 300);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
    await world.advance(DT);
    const impulses = world.callsOf("applyImpulse");
    expect(impulses).toHaveLength(1);
    expect(impulses[0]?.entityId).toBe(id);
    expect(impulses[0]?.vector).toEqual({ x: 100 * DT, y: 200 * DT, z: 300 * DT });
  });

  it("applyForce called several times in a frame sums into one impulse", async () => {
    const world = await openWorld();
    const { id, value: handle } = world.spawn(() => useDynamicBody());
    handle.applyForce(10, 0, 0);
    handle.applyForce(20, 5, 0);
    handle.applyForce(0, 0, 7);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
    await world.advance(DT);
    const impulses = world.callsOf("applyImpulse");
    expect(impulses).toHaveLength(1);
    expect(impulses[0]?.entityId).toBe(id);
    expect(impulses[0]?.vector).toEqual({ x: 30 * DT, y: 5 * DT, z: 7 * DT });
  });

  it("the accumulator is empty after a flush", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    handle.applyForce(4, 5, 6);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
    await world.advance(DT);
    expect(world.callsOf("applyImpulse")).toHaveLength(1);
    await world.advance(DT);
    expect(world.callsOf("applyImpulse")).toHaveLength(1);
  });

  it("applyForce is dropped when the body is disabled before the flush", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    handle.applyForce(100, 200, 300);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
    handle.disable();
    await world.advance(DT);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
    handle.enable();
    await world.advance(DT);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
  });

  it("a zero force never reaches applyImpulse", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    handle.applyForce(0, 0, 0);
    await world.advance(DT);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
  });

  it("two bodies keep separate accumulators", async () => {
    const world = await openWorld();
    const first = world.spawn(() => useDynamicBody());
    const second = world.spawn(() => useDynamicBody());
    first.value.applyForce(100, 0, 0);
    second.value.applyForce(0, 40, 0);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
    await world.advance(DT);
    const impulses = world.callsOf("applyImpulse");
    expect(impulses).toHaveLength(2);
    const byEntity = (id: typeof first.id) => impulses.find((call) => call.entityId === id);
    expect(byEntity(first.id)?.vector).toEqual({ x: 100 * DT, y: 0, z: 0 });
    expect(byEntity(second.id)?.vector).toEqual({ x: 0, y: 40 * DT, z: 0 });
  });

  it("a zero dt flushes nothing and clears the accumulator", async () => {
    const world = await openWorld();
    const { value: handle } = world.spawn(() => useDynamicBody());
    handle.applyForce(10, 20, 30);
    await world.advance(0);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
    await world.advance(DT);
    expect(world.callsOf("applyImpulse")).toHaveLength(0);
  });
});
