/**
 * @file useKinematicBody() — registers a kinematic 3D physics body for the current actor.
 *
 * A kinematic body participates in collision detection and pushes dynamic bodies
 * out of its path, but is **never displaced by forces or gravity**. Its position
 * is driven entirely by {@link KinematicBodyHandle.setVelocity} +
 * `onBeforeUpdate` integration, or by explicit {@link KinematicBodyHandle.moveTo} calls.
 */
import { onBeforeUpdate } from "#gwen/system";
import { onDisable, onReset, useEntityId } from "#gwen/actor";
import type { KinematicBodyOptions } from "@gwenjs/physics-core";
import type { Quat, Vec3 } from "@gwenjs/math";
import type { KinematicBodyHandle } from "../types/bodies";

import { usePhysics3D } from "../composables";
import { useDeclaredBody } from "./body-pose";

/**
 * Registers the current actor's entity as a kinematic 3D physics body.
 *
 * Must be called inside a `defineActor()` factory function or any active
 * engine context (`defineSystem()`, `engine.run()`).
 * One body per actor, built when the factory ends or at a first use. A pool reuse keeps it.
 *
 * @param options - Initial position, rotation, and rotation lock configuration.
 * @returns A {@link KinematicBodyHandle} for controlling position and velocity.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const VehicleActor = defineActor(VehiclePrefab, () => {
 *   const body = useKinematicBody({ fixedRotation: false })
 *   useBoxCollider({ w: 2, h: 1, d: 4 })
 *
 *   onUpdate(() => {
 *     body.setVelocity(input.x * SPEED, 0, input.z * SPEED)
 *     body.setAngularVelocity(0, input.steer * TURN_SPEED, 0)
 *   })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useKinematicBody(options: KinematicBodyOptions<"3d"> = {}): KinematicBodyHandle {
  const physics = usePhysics3D();
  const entityId = useEntityId("useKinematicBody");
  // The body takes no rotation lock: the composable keeps it.
  const { fixedRotation: _fixedRotation = false, ...start } = options;

  const body = useDeclaredBody(physics, entityId, "useKinematicBody", {
    ...start,
    kind: "kinematic",
  });
  const { record, ready } = body;

  let _vx = 0,
    _vy = 0,
    _vz = 0;
  let _wx = 0,
    _wy = 0,
    _wz = 0;
  // A pool release ends the life: the next acquire starts still. `onReset` may set a velocity again.
  onDisable(() => {
    _vx = _vy = _vz = 0;
    _wx = _wy = _wz = 0;
  });

  // And again at the reuse: a released actor may have set one since.
  onReset(() => void (_vx = _vy = _vz = _wx = _wy = _wz = 0));

  onBeforeUpdate((dt: number) => {
    // A disabled body is removed: the read finds none.
    if (!Number.isFinite(dt) || dt <= 0) return;
    const state = physics.getBodyState(entityId);
    if (!state) return;

    const { position: p, rotation: r } = state;

    let rotation: Quat;
    if (!_fixedRotation && (_wx !== 0 || _wy !== 0 || _wz !== 0)) {
      // First-order quaternion integration: dq = 0.5 * [wx,wy,wz,0] * q * dt
      const hdt = 0.5 * dt;
      const nqx = r.x + hdt * (_wx * r.w + _wy * r.z - _wz * r.y);
      const nqy = r.y + hdt * (-_wx * r.z + _wy * r.w + _wz * r.x);
      const nqz = r.z + hdt * (_wx * r.y - _wy * r.x + _wz * r.w);
      const nqw = r.w + hdt * (-_wx * r.x - _wy * r.y - _wz * r.z);
      const len = Math.sqrt(nqx * nqx + nqy * nqy + nqz * nqz + nqw * nqw);
      if (len > 0) {
        rotation = { x: nqx / len, y: nqy / len, z: nqz / len, w: nqw / len };
      } else {
        rotation = r; // degenerate — preserve last valid orientation
      }
    } else {
      rotation = r;
    }

    physics.setKinematicPosition(
      entityId,
      { x: p.x + _vx * dt, y: p.y + _vy * dt, z: p.z + _vz * dt },
      rotation,
    );
  });

  return {
    get bodyId() {
      return body.bodyId();
    },
    get active() {
      return record.active;
    },
    get velocity(): Vec3 {
      return { x: _vx, y: _vy, z: _vz };
    },
    get angularVelocity(): Vec3 {
      return { x: _wx, y: _wy, z: _wz };
    },

    moveTo(x: number, y: number, z: number, qx = 0, qy = 0, qz = 0, qw = 1): void {
      if (!ready()) return;
      physics.setKinematicPosition(entityId, { x, y, z }, { x: qx, y: qy, z: qz, w: qw });
    },

    setVelocity(vx: number, vy: number, vz: number): void {
      _vx = vx;
      _vy = vy;
      _vz = vz;
    },

    setAngularVelocity(wx: number, wy: number, wz: number): void {
      if (_fixedRotation) return;
      _wx = wx;
      _wy = wy;
      _wz = wz;
    },

    enable(): void {
      record.enable();
    },

    disable(): void {
      body.disable();
    },
  };
}
