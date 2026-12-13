import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createPhysics3DRig, type Physics3DRig } from "./g4-rig";
import { useKinematicBody } from "../../src/composables/use-kinematic-body.js";

describe("useKinematicBody (physics3d)", () => {
  let rig: Physics3DRig;

  beforeEach(async () => {
    rig = await createPhysics3DRig();
  });

  afterEach(async () => {
    await rig.dispose();
  });

  // The kinematic body makes its own body, so the actor gets none first. advance() runs the real frame.
  async function mount<T>(setup: () => T) {
    return rig.inActor(setup, { body: false });
  }

  /** The recorded setKinematicPosition call `n`. */
  function moved(n: number) {
    const call = rig.calls.setKinematicPosition[n];
    if (call === undefined) throw new Error(`expected setKinematicPosition call ${n}`);
    return call.args;
  }

  it('calls createBody with kind: "kinematic"', async () => {
    const { entity } = await mount(() => useKinematicBody());
    expect(rig.calls.createBody).toHaveLength(1);
    const [id, options] = rig.calls.createBody[0]?.args ?? [];
    expect(id).toBe(entity);
    expect(options).toMatchObject({ kind: "kinematic" });
  });

  it("bodyId equals the bodyId of the handle the service created", async () => {
    const { result: handle } = await mount(() => useKinematicBody());
    const created = rig.calls.createBody[0]?.result;
    expect(created?.kind).toBe("kinematic");
    expect(typeof handle.bodyId).toBe("number");
    expect(handle.bodyId).toBe(created?.bodyId);
  });

  it("active is true initially", async () => {
    expect((await mount(() => useKinematicBody())).result.active).toBe(true);
  });

  it("velocity getter returns {x:0, y:0, z:0} initially", async () => {
    expect((await mount(() => useKinematicBody())).result.velocity).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("angularVelocity getter returns {x:0, y:0, z:0} initially", async () => {
    expect((await mount(() => useKinematicBody())).result.angularVelocity).toEqual({
      x: 0,
      y: 0,
      z: 0,
    });
  });

  it("setVelocity stores values returned by velocity getter", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    h.setVelocity(1, 2, 3);
    expect(h.velocity).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("setAngularVelocity stores values returned by angularVelocity getter", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    h.setAngularVelocity(0.1, 0.2, 0.3);
    expect(h.angularVelocity).toEqual({ x: 0.1, y: 0.2, z: 0.3 });
  });

  it("setAngularVelocity is a no-op when fixedRotation: true", async () => {
    const { result: h } = await mount(() => useKinematicBody({ fixedRotation: true }));
    h.setAngularVelocity(1, 2, 3);
    expect(h.angularVelocity).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("onBeforeUpdate integrates position via setKinematicPosition", async () => {
    const { entity, result: h } = await mount(() =>
      useKinematicBody({ initialPosition: { x: 1, y: 0, z: 0 } }),
    );
    h.setVelocity(2, 0, 0);
    await rig.engine.advance(0.5);
    const [id, position, rotation] = moved(0);
    expect(id).toBe(entity);
    expect(position).toEqual({ x: 2, y: 0, z: 0 }); // x = 1 + 2 * 0.5 = 2
    expect(rotation).toMatchObject({ w: 1 });
  });

  it("onBeforeUpdate is a no-op when body is inactive", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    h.setVelocity(1, 1, 1);
    h.disable();
    await rig.engine.advance(0.1);
    expect(rig.calls.setKinematicPosition).toHaveLength(0);
  });

  it("onBeforeUpdate is a no-op when dt <= 0", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    h.setVelocity(1, 1, 1);
    await rig.engine.advance(0);
    expect(rig.calls.setKinematicPosition).toHaveLength(0);
  });

  it("onBeforeUpdate is a no-op when dt is NaN", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    h.setVelocity(1, 1, 1);
    await rig.engine.advance(NaN);
    expect(rig.calls.setKinematicPosition).toHaveLength(0);
  });

  it("onBeforeUpdate integrates quaternion rotation when setAngularVelocity is called", async () => {
    const { result: h } = await mount(
      () => useKinematicBody({ initialRotation: { x: 0, y: 0, z: 0, w: 1 } }), // identity
    );
    h.setAngularVelocity(1, 0, 0); // 1 rad/s around X axis
    await rig.engine.advance(1.0);

    const q = moved(0)[2];
    if (q === undefined) throw new Error("expected a rotation argument");
    // First-order integration: x should be > 0 after rotating around X
    expect(q.x).toBeGreaterThan(0);
    expect(q.y).toBeCloseTo(0, 5);
    expect(q.z).toBeCloseTo(0, 5);
    // Quaternion must remain unit length
    const len = Math.sqrt(q.x ** 2 + q.y ** 2 + q.z ** 2 + q.w ** 2);
    expect(len).toBeCloseTo(1, 5);
  });

  it("onBeforeUpdate preserves rotation when fixedRotation: true", async () => {
    const { result: h } = await mount(() =>
      useKinematicBody({ fixedRotation: true, initialRotation: { x: 0, y: 0, z: 0, w: 1 } }),
    );
    // setAngularVelocity is a no-op for fixedRotation bodies
    h.setAngularVelocity(1, 1, 1);
    await rig.engine.advance(1.0);

    expect(moved(0)[2]).toEqual({ x: 0, y: 0, z: 0, w: 1 }); // rotation must not change
  });

  it("moveTo calls setKinematicPosition with provided position and quaternion", async () => {
    const { entity, result: h } = await mount(() => useKinematicBody());
    h.moveTo(3, 4, 5, 0, 0, 0.707, 0.707);
    expect(moved(0)).toEqual([entity, { x: 3, y: 4, z: 5 }, { x: 0, y: 0, z: 0.707, w: 0.707 }]);
  });

  it("moveTo defaults quaternion to identity when omitted", async () => {
    const { entity, result: h } = await mount(() => useKinematicBody());
    h.moveTo(1, 2, 3);
    expect(moved(0)).toEqual([entity, { x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 0, w: 1 }]);
  });

  it("moveTo is a no-op when body is inactive", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    h.disable();
    h.moveTo(9, 9, 9);
    expect(rig.calls.setKinematicPosition).toHaveLength(0);
  });

  it("disable() calls removeBody and sets active to false", async () => {
    const { entity, result: h } = await mount(() => useKinematicBody());
    h.disable();
    expect(rig.calls.removeBody.map((call) => call.args)).toEqual([[entity]]);
    expect(h.active).toBe(false);
  });

  it("enable() after disable recreates the body and sets active to true", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    h.disable();
    const createdBefore = rig.calls.createBody.length;
    h.enable();
    expect(rig.calls.createBody).toHaveLength(createdBefore + 1);
    expect(h.active).toBe(true);
  });

  it("disable() twice is a no-op on the second call", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    h.disable();
    const removedBefore = rig.calls.removeBody.length;
    h.disable();
    expect(rig.calls.removeBody).toHaveLength(removedBefore);
  });

  it("enable() twice is a no-op on the second call", async () => {
    const { result: h } = await mount(() => useKinematicBody());
    const createdBefore = rig.calls.createBody.length;
    h.enable();
    expect(rig.calls.createBody).toHaveLength(createdBefore);
  });

  it("passes initialPosition and initialRotation to createBody", async () => {
    const { entity } = await mount(() =>
      useKinematicBody({
        initialPosition: { x: 1, y: 2, z: 3 },
        initialRotation: { x: 0, y: 0, z: 0, w: 1 },
      }),
    );
    const [id, options] = rig.calls.createBody[0]?.args ?? [];
    expect(id).toBe(entity);
    expect(options).toMatchObject({
      kind: "kinematic",
      initialPosition: { x: 1, y: 2, z: 3 },
      initialRotation: { x: 0, y: 0, z: 0, w: 1 },
    });
  });
});
