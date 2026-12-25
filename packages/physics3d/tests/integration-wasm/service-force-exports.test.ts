/**
 * Every write call of the 3D service reaches a WASM export with its arguments. A method of the
 * service with no row here fails the test: a call that does nothing on the real WASM shows.
 */
import { afterEach, describe, expect, it } from "vitest";

import { entityIndex } from "@gwenjs/schema";
import type { Physics3DWasmBridge } from "../../src/plugin/bridge";
import { kindToU8 } from "../../src/plugin/physics3d-utils";
import { box, disposeActorWorlds, openActorWorld, square } from "../support/actor-world";

afterEach(disposeActorWorlds);

interface Write {
  /** Runs the call of the row. */
  readonly call: () => unknown;
  /** The export the call must reach. */
  readonly reaches: keyof Physics3DWasmBridge;
  /** The arguments of that export, or `NOT_REACHED` for a call that must stop the export. */
  readonly args: readonly unknown[] | typeof NOT_REACHED;
}

const NOT_REACHED = "not reached";
const xyz = { x: 1, y: 2, z: 3 };

describe("the 3D service on the real WASM", () => {
  it("each service write call reaches its export", async () => {
    const world = await openActorWorld(0);
    const { physics, engine } = world;
    const body = (x: number, kind: "dynamic" | "kinematic" = "dynamic") => {
      const id = engine.createEntity();
      physics.createBody(id, { kind, initialPosition: { x, y: 0, z: 0 } });
      return id;
    };
    const a = body(0);
    const b = body(10);
    const turned = body(20);
    const doomed = body(30);
    const k = body(40, "kinematic");
    const bare = engine.createEntity();
    physics.addCollider(a, { ...box(), colliderId: 3 });
    physics.addCollider(a, { shape: { type: "mesh", ...square() }, colliderId: 9 });
    const ends = { bodyA: a, bodyB: b };
    const hinge = physics.addRevoluteJoint(ends);
    const loose = physics.addFixedJoint(ends);
    const [sa, sb, sk] = [entityIndex(a), entityIndex(b), entityIndex(k)];
    const zero6 = [0, 0, 0, 0, 0, 0];
    const some = expect.any(Number);

    const { vertices, indices } = square();
    const positions = new Float32Array([60, 0, 0]);
    const halfExtents = new Float32Array([0.5, 0.5, 0.5]);
    const grid = new Uint8Array(1);
    const slots = new Uint32Array([sk]);
    const [vx, vy, vz] = [new Float32Array(1), new Float32Array(1), new Float32Array(1)];
    const ray = { direction: { x: 0, y: -1, z: 0 } };
    const ball = { type: "sphere", radius: 1 } as const;
    const cast = [0, 0, 0, 0, -1, 0, 100, some, some, true, 4294967295];
    const sweep = { ...ray, shape: ball };
    const around = { origin: () => ({ x: 0, y: 0, z: 0 }), shape: ball };
    /** Registers a slot, drops it when `drop` is given, then runs the step that reads it. */
    const stepped = <H>(register: () => H, drop?: (handle: H) => void) => {
      const handle = register();
      drop?.(handle);
      physics.step(1 / 60);
      if (drop === undefined) return handle;
      return undefined;
    };
    let rays: ReturnType<typeof physics.registerRaycastSlot> | undefined;
    let sweeps: ReturnType<typeof physics.registerShapeCastSlot> | undefined;
    let overlaps: ReturnType<typeof physics.registerOverlapSlot> | undefined;

    /** A read changes nothing: it has no export to prove here. */
    const read = "read";
    // In this order: a row may use what a row above made.
    const rows: Record<keyof typeof physics, Write | typeof read> = {
      isReady: read,
      variant: read,
      hasBody: read,
      getBodyKind: read,
      getBodyState: read,
      getLinearVelocity: read,
      getAngularVelocity: read,
      getGravityScale: read,
      isBodySleeping: read,
      getSensorState: read,
      getCollisionContacts: read,
      getCollisionEventMetrics: read,
      getBodySnapshot: read,
      getBodyCount: read,
      isDebugEnabled: read,
      findPath3D: read,
      castRay: read,
      castShape: read,
      overlapShape: read,
      projectPoint: read,
      _getBvhLoadState: read,
      step: { call: () => physics.step(1 / 60), reaches: "physics3d_step", args: [1 / 60] },
      createBody: {
        call: () =>
          physics.createBody(bare, {
            mass: 2,
            linearDamping: 0.5,
            angularDamping: 0.25,
            initialPosition: { x: 50, y: 1, z: 2 },
          }),
        reaches: "physics3d_add_body",
        args: [entityIndex(bare), 50, 1, 2, kindToU8("dynamic"), 2, 0.5, 0.25],
      },
      removeBody: {
        call: () => physics.removeBody(doomed),
        reaches: "physics3d_remove_body",
        args: [entityIndex(doomed)],
      },
      setBodyKind: {
        call: () => physics.setBodyKind(turned, "kinematic"),
        reaches: "physics3d_set_body_kind",
        args: [entityIndex(turned), kindToU8("kinematic")],
      },
      setBodyState: {
        call: () =>
          physics.setBodyState(b, {
            position: { x: 10, y: 2, z: 3 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            linearVelocity: { x: 4, y: 5, z: 6 },
            angularVelocity: { x: 7, y: 8, z: 9 },
          }),
        reaches: "physics3d_set_body_state",
        args: [sb, 10, 2, 3, 0, 0, 0, 1, 4, 5, 6, 7, 8, 9],
      },
      applyImpulse: {
        call: () => physics.applyImpulse(a, xyz),
        reaches: "physics3d_apply_impulse",
        args: [sa, 1, 2, 3],
      },
      applyAngularImpulse: {
        call: () => physics.applyAngularImpulse(a, xyz),
        reaches: "physics3d_apply_angular_impulse",
        args: [sa, 1, 2, 3],
      },
      applyTorque: {
        call: () => physics.applyTorque(a, xyz),
        reaches: "physics3d_add_torque",
        args: [sa, 1, 2, 3],
      },
      setLinearVelocity: {
        call: () => physics.setLinearVelocity(a, xyz),
        reaches: "physics3d_set_linear_velocity",
        args: [sa, 1, 2, 3, 0],
      },
      setAngularVelocity: {
        call: () => physics.setAngularVelocity(a, xyz),
        reaches: "physics3d_set_angular_velocity",
        args: [sa, 1, 2, 3, 0],
      },
      setKinematicPosition: {
        call: () => physics.setKinematicPosition(k, xyz),
        reaches: "physics3d_set_kinematic_position",
        args: [sk, 1, 2, 3, 0, 0, 0, 1],
      },
      bulkStepKinematics: {
        call: () => physics.bulkStepKinematics(slots, vx, vy, vz, 0.5),
        reaches: "physics3d_bulk_step_kinematics",
        args: [slots, vx, vy, vz, 0.5],
      },
      bulkStepKinematicRotations: {
        call: () => physics.bulkStepKinematicRotations(slots, vx, vy, vz, 0.5),
        reaches: "physics3d_bulk_step_kinematic_rotations",
        args: [slots, vx, vy, vz, 0.5],
      },
      addCollider: {
        call: () =>
          physics.addCollider(b, {
            shape: { type: "box", halfX: 0.5, halfY: 1, halfZ: 2 },
            offsetX: 1,
            offsetY: 2,
            offsetZ: 3,
            friction: 0.5,
            restitution: 0.25,
            colliderId: 21,
          }),
        reaches: "physics3d_add_box_collider",
        args: [sb, 0.5, 1, 2, 1, 2, 3, false, 0.5, 0.25, some, some, 21],
      },
      removeCollider: {
        call: () => physics.removeCollider(a, 3),
        reaches: "physics3d_remove_collider",
        args: [sa, 3],
      },
      rebuildMeshCollider: {
        call: () => physics.rebuildMeshCollider(a, 9, vertices, indices),
        reaches: "physics3d_rebuild_mesh_collider",
        args: [sa, 9, vertices, indices, 0, 0, 0, false, some, some, some, some],
      },
      bulkSpawnStaticBoxes: {
        call: () => physics.bulkSpawnStaticBoxes({ positions, halfExtents }),
        reaches: "physics3d_bulk_spawn_static_boxes",
        args: [expect.any(Uint32Array), positions, halfExtents, 0.5, 0, some, some],
      },
      addCompoundCollider: {
        call: () => physics.addCompoundCollider(b, { shapes: [{ type: "sphere", radius: 0.5 }] }),
        reaches: "physics3d_add_compound_collider",
        args: [sb, expect.any(Float32Array), some, some],
      },
      updateSensorState: {
        call: () => physics.updateSensorState(a, 4, true, 2),
        reaches: "physics3d_update_sensor_state",
        args: [sa, 4, true, 2],
      },
      addFixedJoint: {
        call: () => physics.addFixedJoint({ ...ends, anchorA: xyz }),
        reaches: "physics3d_add_fixed_joint",
        args: [sa, sb, 1, 2, 3, 0, 0, 0],
      },
      addRevoluteJoint: {
        call: () => physics.addRevoluteJoint({ ...ends, limits: [-1, 1] }),
        reaches: "physics3d_add_revolute_joint",
        args: [sa, sb, ...zero6, 0, 1, 0, true, -1, 1],
      },
      addPrismaticJoint: {
        call: () => physics.addPrismaticJoint({ ...ends, axis: xyz }),
        reaches: "physics3d_add_prismatic_joint",
        args: [sa, sb, ...zero6, 1, 2, 3, false, 0, 0],
      },
      addBallJoint: {
        call: () => physics.addBallJoint({ ...ends, anchorB: xyz }),
        reaches: "physics3d_add_ball_joint",
        args: [sa, sb, 0, 0, 0, 1, 2, 3],
      },
      addSpringJoint: {
        call: () => physics.addSpringJoint({ ...ends, restLength: 1, stiffness: 2, damping: 3 }),
        reaches: "physics3d_add_spring_joint",
        args: [sa, sb, ...zero6, 1, 2, 3],
      },
      removeJoint: {
        call: () => physics.removeJoint(loose),
        reaches: "physics3d_remove_joint",
        args: [loose],
      },
      setJointMotorVelocity: {
        call: () => physics.setJointMotorVelocity(hinge, 1, 2),
        reaches: "physics3d_set_joint_motor_velocity",
        args: [hinge, 1, 2],
      },
      setJointMotorPosition: {
        call: () => physics.setJointMotorPosition(hinge, 1, 2, 3),
        reaches: "physics3d_set_joint_motor_position",
        args: [hinge, 1, 2, 3],
      },
      setJointEnabled: {
        call: () => physics.setJointEnabled(hinge, false),
        reaches: "physics3d_set_joint_enabled",
        args: [hinge, false],
      },
      addForce: {
        call: () => physics.addForce(a, xyz),
        reaches: "physics3d_add_force",
        args: [sa, 1, 2, 3],
      },
      addTorque: {
        call: () => physics.addTorque(a, xyz),
        reaches: "physics3d_add_torque",
        args: [sa, 1, 2, 3],
      },
      addForceAtPoint: {
        call: () => physics.addForceAtPoint(a, xyz, { x: 4, y: 5, z: 6 }),
        reaches: "physics3d_add_force_at_point",
        args: [sa, 1, 2, 3, 4, 5, 6],
      },
      setGravityScale: {
        call: () => physics.setGravityScale(a, 0.5),
        reaches: "physics3d_set_gravity_scale",
        args: [sa, 0.5],
      },
      lockTranslations: {
        call: () => physics.lockTranslations(a, true, false, true),
        reaches: "physics3d_lock_translations",
        args: [sa, true, false, true],
      },
      lockRotations: {
        call: () => physics.lockRotations(a, false, true, false),
        reaches: "physics3d_lock_rotations",
        args: [sa, false, true, false],
      },
      setBodySleeping: {
        call: () => physics.setBodySleeping(a, true),
        reaches: "physics3d_set_body_sleeping",
        args: [sa, true],
      },
      wakeAll: { call: () => physics.wakeAll(), reaches: "physics3d_wake_all", args: [] },
      initNavGrid3D: {
        call: () =>
          physics.initNavGrid3D({
            grid,
            width: 1,
            height: 1,
            depth: 1,
            cellSize: 1,
            origin: xyz,
          }),
        reaches: "physics3d_init_navgrid_3d",
        args: [grid, 1, 1, 1, 1, 1, 2, 3],
      },
      addCharacterController: {
        call: () => physics.addCharacterController(k),
        reaches: "physics3d_add_character_controller",
        args: [sk, 0.35, 45, 0.02, 0.2, true, true],
      },
      removeCharacterController: {
        call: () => physics.removeCharacterController(k),
        reaches: "physics3d_remove_character_controller",
        args: [sk],
      },
      // A slot has no export of its own: the step after it runs its query, or stops running it.
      registerRaycastSlot: {
        call: () => (rays = stepped(() => physics.registerRaycastSlot(ray))),
        reaches: "physics3d_cast_ray",
        args: cast,
      },
      unregisterRaycastSlot: {
        call: () => {
          if (rays) physics.unregisterRaycastSlot(rays);
          physics.step(1 / 60);
        },
        reaches: "physics3d_cast_ray",
        args: NOT_REACHED,
      },
      registerShapeCastSlot: {
        call: () => (sweeps = stepped(() => physics.registerShapeCastSlot(sweep))),
        reaches: "physics3d_cast_shape",
        args: expect.any(Array),
      },
      unregisterShapeCastSlot: {
        call: () => {
          if (sweeps) physics.unregisterShapeCastSlot(sweeps);
          physics.step(1 / 60);
        },
        reaches: "physics3d_cast_shape",
        args: NOT_REACHED,
      },
      registerOverlapSlot: {
        call: () => (overlaps = stepped(() => physics.registerOverlapSlot(around))),
        reaches: "physics3d_overlap_shape",
        args: expect.any(Array),
      },
      unregisterOverlapSlot: {
        call: () => {
          if (overlaps) physics.unregisterOverlapSlot(overlaps);
          physics.step(1 / 60);
        },
        reaches: "physics3d_overlap_shape",
        args: NOT_REACHED,
      },
    };
    const writes = Object.entries(rows).flatMap(([name, row]) =>
      row === read ? [] : [{ name, ...row }],
    );

    /** The calls the exports of the rows got. Each export is noted and then run. */
    const got: { readonly name: string; readonly args: unknown[] }[] = [];
    for (const name of new Set(writes.map((row) => row.reaches))) {
      const real: unknown = world.wasm[name];
      if (typeof real !== "function") continue; // Its row fails: nothing is noted for it.
      Object.defineProperty(world.wasm, name, {
        configurable: true,
        value: (...args: unknown[]): unknown => {
          got.push({ name, args });
          const result: unknown = real.apply(world.wasm, args);
          return result;
        },
      });
    }
    const reached = writes.map((row) => {
      got.length = 0;
      row.call();
      return [row.name, got.find((call) => call.name === row.reaches)?.args ?? NOT_REACHED];
    });

    expect(Object.keys(rows).sort()).toEqual(Object.keys(physics).sort());
    expect(Object.fromEntries(reached)).toEqual(
      Object.fromEntries(writes.map((row) => [row.name, row.args])),
    );
  });
});
