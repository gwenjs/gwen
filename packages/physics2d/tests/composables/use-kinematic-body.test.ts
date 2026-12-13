/**
 * @file useKinematicBody() composable tests.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { physicsRig, type PhysicsRig } from "../support/g5-physics-rig";
import { useKinematicBody } from "../../src/composables/use-kinematic-body.js";

describe("useKinematicBody (physics2d)", () => {
  let rig: PhysicsRig;

  beforeEach(async () => {
    // maxDeltaSeconds 10: advance() caps dt at 0.1 by default, which would hide the dt 0.5 and 1.0 cases.
    rig = await physicsRig({ maxDeltaSeconds: 10, bodyHandle: 77 });
  });

  afterEach(async () => {
    await rig.stop();
  });

  it('calls addRigidBody with type "kinematic"', async () => {
    const { entityId } = await rig.mount(() => useKinematicBody());
    expect(rig.log.addRigidBody).toContainEqual([entityId, "kinematic"]);
  });

  it("does not aim the body when initialPosition is absent", async () => {
    const { entityId } = await rig.mount(() => useKinematicBody());
    // An aim at the origin would send the body there at its first step.
    expect(rig.log.addRigidBody).toContainEqual([entityId, "kinematic"]);
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
  });

  it("aims the body at initialPosition and initialRotation when both are given", async () => {
    // Without initialPosition the same rotation is not aimed at creation.
    await rig.mount(() => useKinematicBody({ initialRotation: 1.5 }));
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
    const { entityId } = await rig.mount(() =>
      useKinematicBody({ initialPosition: { x: 3, y: 4 }, initialRotation: 1.5 }),
    );
    expect(rig.log.addRigidBody.at(-1)).toEqual([entityId, "kinematic", 3, 4]);
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(1);
    expect(rig.log.setKinematicPositionWithAngle).toContainEqual([entityId, 3, 4, 1.5]);
  });

  it("enable() re-adds the body without a pose when initialPosition is absent", async () => {
    const { result: h, entityId } = await rig.mount(() => useKinematicBody());
    h.disable();
    rig.log.addRigidBody.length = 0;
    h.enable();
    expect(rig.log.addRigidBody).toContainEqual([entityId, "kinematic"]);
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
  });

  it("bodyId equals the handle returned by addRigidBody", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    expect(h.bodyId).toBe(77);
  });

  it("active is true initially", async () => {
    expect((await rig.mount(() => useKinematicBody())).result.active).toBe(true);
  });

  it("velocity getter returns {x:0, y:0} initially", async () => {
    expect((await rig.mount(() => useKinematicBody())).result.velocity).toEqual({ x: 0, y: 0 });
  });

  it("angularVelocity getter returns 0 initially", async () => {
    expect((await rig.mount(() => useKinematicBody())).result.angularVelocity).toBe(0);
  });

  it("setVelocity stores values returned by velocity getter", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    h.setVelocity(3, 4);
    expect(h.velocity).toEqual({ x: 3, y: 4 });
  });

  it("setAngularVelocity stores value returned by angularVelocity getter", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    h.setAngularVelocity(1.5);
    expect(h.angularVelocity).toBe(1.5);
  });

  it("setAngularVelocity is a no-op when fixedRotation: true", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody({ fixedRotation: true }));
    h.setAngularVelocity(99);
    expect(h.angularVelocity).toBe(0);
  });

  it("onBeforeUpdate integrates position via setKinematicPositionWithAngle", async () => {
    const { result: h, entityId } = await rig.mount(() => useKinematicBody());
    h.setVelocity(2, 3);
    rig.answers.pose = { x: 1, y: 1, rotation: 0 };
    await rig.engine.advance(0.5); // dt = 0.5s
    expect(rig.log.setKinematicPositionWithAngle).toContainEqual([
      entityId,
      2,
      2.5,
      0, // x=1+2*0.5=2, y=1+3*0.5=2.5, angle=0
    ]);
  });

  it("onBeforeUpdate integrates angle when setAngularVelocity was called", async () => {
    const { result: h, entityId } = await rig.mount(() => useKinematicBody());
    h.setAngularVelocity(2);
    rig.answers.pose = { x: 0, y: 0, rotation: 1 };
    await rig.engine.advance(0.5);
    expect(rig.log.setKinematicPositionWithAngle).toContainEqual([
      entityId,
      0,
      0,
      2, // angle = 1 + 2*0.5 = 2
    ]);
  });

  it("onBeforeUpdate is a no-op when body is inactive", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    h.setVelocity(1, 1);
    h.disable();
    rig.log.setKinematicPositionWithAngle.length = 0;
    await rig.engine.advance(0.1);
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
  });

  it("onBeforeUpdate is a no-op when dt <= 0", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    h.setVelocity(1, 1);
    rig.log.setKinematicPositionWithAngle.length = 0;
    await rig.engine.advance(0);
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
  });

  it("moveTo calls setKinematicPositionWithAngle immediately", async () => {
    const { result: h, entityId } = await rig.mount(() => useKinematicBody());
    h.moveTo(5, 6, 1.2);
    expect(rig.log.setKinematicPositionWithAngle).toContainEqual([entityId, 5, 6, 1.2]);
  });

  it("moveTo defaults angle to 0 when omitted", async () => {
    const { result: h, entityId } = await rig.mount(() => useKinematicBody());
    h.moveTo(1, 2);
    expect(rig.log.setKinematicPositionWithAngle).toContainEqual([entityId, 1, 2, 0]);
  });

  it("moveTo is a no-op when inactive", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    h.disable();
    rig.log.setKinematicPositionWithAngle.length = 0;
    h.moveTo(9, 9);
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
  });

  it("disable() calls removeBody and sets active to false", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    h.disable();
    expect(rig.log.removeBody).toHaveLength(1);
    expect(h.active).toBe(false);
  });

  it("enable() after disable recreates the body", async () => {
    const { result: h, entityId } = await rig.mount(() =>
      useKinematicBody({ initialPosition: { x: 3, y: 4 } }),
    );
    h.disable();
    rig.clear();
    h.enable();
    expect(rig.log.addRigidBody).toContainEqual([entityId, "kinematic", 3, 4]);
    expect(h.active).toBe(true);
  });

  it("disable() twice is a no-op on the second call", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    h.disable();
    rig.clear();
    h.disable();
    expect(rig.log.removeBody).toHaveLength(0);
  });

  it("enable() twice is a no-op on the second call", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    rig.clear();
    h.enable();
    expect(rig.log.addRigidBody).toHaveLength(0);
  });

  it("passes initialPosition to addRigidBody", async () => {
    const { entityId } = await rig.mount(() =>
      useKinematicBody({ initialPosition: { x: 3, y: 4 } }),
    );
    expect(rig.log.addRigidBody).toContainEqual([entityId, "kinematic", 3, 4]);
  });

  it("initialRotation sets the starting angle", async () => {
    const { result: h, entityId } = await rig.mount(() =>
      useKinematicBody({ initialRotation: Math.PI }),
    );
    // No initialPosition: nothing is aimed at creation, the body is aimed once in the first frame.
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
    rig.answers.pose = { x: 5, y: 6, rotation: 0 };
    await rig.engine.advance(0.1);
    expect(rig.log.setKinematicPositionWithAngle[0]).toEqual([entityId, 5, 6, Math.PI]);
    // Once: the next frame only integrates.
    rig.log.setKinematicPositionWithAngle.length = 0;
    await rig.engine.advance(0.1);
    expect(rig.log.setKinematicPositionWithAngle).not.toContainEqual([entityId, 5, 6, Math.PI]);
    // enable() arms it again.
    h.disable();
    h.enable();
    rig.log.setKinematicPositionWithAngle.length = 0;
    await rig.engine.advance(0.1);
    expect(rig.log.setKinematicPositionWithAngle[0]).toEqual([entityId, 5, 6, Math.PI]);
  });

  it("aims initialRotation in a frame with dt 0, before the dt guard", async () => {
    const { entityId } = await rig.mount(() => useKinematicBody({ initialRotation: Math.PI / 2 }));
    rig.answers.pose = { x: 3, y: 4, rotation: 0 };
    // dt 0 is the frame of a paused game (timeScale 0): the dt guard returns, the aim still runs.
    await rig.engine.advance(0);
    expect(rig.log.setKinematicPositionWithAngle).toContainEqual([entityId, 3, 4, Math.PI / 2]);
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(1);
  });

  it("moveTo ignores angle when fixedRotation: true", async () => {
    const { result: h, entityId } = await rig.mount(() =>
      useKinematicBody({ fixedRotation: true }),
    );
    rig.clear();
    h.moveTo(5, 6, 1.2);
    expect(rig.log.setKinematicPositionWithAngle).toContainEqual([entityId, 5, 6, 0]);
  });

  it("onBeforeUpdate is a no-op when dt is NaN", async () => {
    const { result: h } = await rig.mount(() => useKinematicBody());
    h.setVelocity(1, 1);
    rig.log.setKinematicPositionWithAngle.length = 0;
    await rig.engine.advance(NaN);
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
  });

  it("teleport calls teleportBody with the entity and the position and keeps the angle", async () => {
    const { result: h, entityId } = await rig.mount(() =>
      useKinematicBody({ initialPosition: { x: 1, y: 2 }, initialRotation: 1.5 }),
    );
    expect(typeof h.teleport).toBe("function");
    rig.log.setKinematicPositionWithAngle.length = 0;
    h.teleport(7, 8);
    expect(rig.log.teleportBody).toEqual([[entityId, 7, 8]]);
    // An aim through setKinematicPositionWithAngle would set the angle and wait for the next step.
    expect(rig.log.setKinematicPositionWithAngle).toHaveLength(0);
  });
});
