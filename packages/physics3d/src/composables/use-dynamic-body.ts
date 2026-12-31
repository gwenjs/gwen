/**
 * @file useDynamicBody() — registers a fully simulated 3D physics body for the current actor.
 */
import { onBeforeUpdate } from "#gwen/system";
import { onDisable, useEntityId } from "#gwen/actor";
import { ForceAccumulator } from "@gwenjs/physics-core";
import type { DynamicBodyOptions } from "@gwenjs/physics-core";
import type { Vec3 } from "@gwenjs/math";
import type { DynamicBodyHandle } from "../types/bodies";
import { usePhysics3D } from "../composables";
import { useDeclaredBody } from "./body-pose";

/** Zero vector returned when body is inactive. Reused to avoid allocation. */
const ZERO_VEC3: Vec3 = Object.freeze({ x: 0, y: 0, z: 0 });

/**
 * Registers the current actor's entity as a fully simulated 3D physics body.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `engine.run()`, or a plugin lifecycle hook).
 * One body per actor, built when the factory ends or at a first use. A pool reuse keeps it.
 *
 * @param options - Mass (the total, 1 kg with none), damping, gravity, CCD, initial state.
 * @returns A {@link DynamicBodyHandle} for applying forces, reading velocity, and toggling
 *   the body at runtime.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const BallActor = defineActor(BallPrefab, () => {
 *   const body = useDynamicBody({ mass: 2, ccdEnabled: true })
 *   useSphereCollider({ radius: 0.5 })
 *   // jump on spawn
 *   body.applyImpulse(0, 10, 0)
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useDynamicBody(options: DynamicBodyOptions<"3d"> = {}): DynamicBodyHandle {
  const physics = usePhysics3D();
  const entityId = useEntityId("useDynamicBody");

  const body = useDeclaredBody(physics, entityId, "useDynamicBody", {
    ...options,
    kind: "dynamic",
  });
  const { record, ready } = body;

  // One object per body, refilled by each flush: a frame allocates no impulse.
  const impulse = { x: 0, y: 0, z: 0 };
  const forces = new ForceAccumulator(record, (x, y, z) => {
    impulse.x = x;
    impulse.y = y;
    impulse.z = z;
    physics.applyImpulse(entityId, impulse);
  });
  const torques = new ForceAccumulator(record, (x, y, z) => {
    impulse.x = x;
    impulse.y = y;
    impulse.z = z;
    physics.applyAngularImpulse(entityId, impulse);
  });
  // A frame with no force and no torque reads nothing of the body.
  let pushed = false;
  onBeforeUpdate((dt: number) => {
    if (!pushed) return;
    pushed = false;
    forces.flush(dt);
    torques.flush(dt);
  });
  // What no flush has sent does not reach the next life, or the next body.
  const drop = () => {
    forces.flush(0);
    torques.flush(0);
  };
  onDisable(drop);

  return {
    get bodyId() {
      return body.bodyId();
    },
    get active() {
      return record.active;
    },

    enable() {
      record.enable();
    },

    disable() {
      drop();
      body.disable();
    },

    /**
     * Apply a continuous linear force to the body in newtons.
     *
     * Accumulated and applied as one impulse each frame, scaled by dt.
     * Call it every frame to sustain the force. No-op when the body is inactive.
     *
     * @param fx - Force X component in N.
     * @param fy - Force Y component in N.
     * @param fz - Force Z component in N.
     */
    applyForce(fx: number, fy: number, fz: number): void {
      if (!ready()) return;
      pushed = true;
      forces.add(fx, fy, fz);
    },

    /**
     * Apply an instantaneous linear impulse to the body in N·s.
     *
     * @param ix - Impulse X component in N·s.
     * @param iy - Impulse Y component in N·s.
     * @param iz - Impulse Z component in N·s.
     */
    applyImpulse(ix: number, iy: number, iz: number): void {
      if (ready()) physics.applyImpulse(entityId, { x: ix, y: iy, z: iz });
    },

    /**
     * Apply a continuous torque to the body in N·m.
     *
     * Accumulated and applied as one angular impulse, torque × dt of the update that called it.
     * Call it in `onUpdate` to sustain the turn. No-op when the body is inactive.
     *
     * @param tx - Torque X component in N·m.
     * @param ty - Torque Y component in N·m.
     * @param tz - Torque Z component in N·m.
     */
    applyTorque(tx: number, ty: number, tz: number): void {
      if (!ready()) return;
      pushed = true;
      torques.add(tx, ty, tz);
    },

    /**
     * Set the linear velocity of the body directly in m/s.
     *
     * @param vx - Velocity X component in m/s.
     * @param vy - Velocity Y component in m/s.
     * @param vz - Velocity Z component in m/s.
     */
    setVelocity(vx: number, vy: number, vz: number): void {
      if (ready()) physics.setLinearVelocity(entityId, { x: vx, y: vy, z: vz });
    },

    /**
     * Current linear velocity in m/s.
     * Returns a zero vector when the body is inactive.
     */
    get velocity(): Vec3 {
      return (ready() && physics.getLinearVelocity(entityId)) || ZERO_VEC3;
    },

    /**
     * Current angular velocity in rad/s.
     * Returns a zero vector when the body is inactive.
     */
    get angularVelocity(): Vec3 {
      return (ready() && physics.getAngularVelocity(entityId)) || ZERO_VEC3;
    },
  };
}
