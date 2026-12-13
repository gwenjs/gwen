/**
 * @fileoverview Continuous forces, gravity scale, axis locks, and sleep control.
 */

import type { Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type { Physics3DAPI } from "../types/api";
import { guardOwned } from "./entity-owner";
import type { PluginContext } from "./plugin-context";
import { mapPhysics3DError } from "./wasm-errors";
import { liveWasmBridge } from "../internal/unchecked";

export function createForcesAndConstraints(
  ctx: PluginContext,
): Pick<
  Physics3DAPI,
  | "addForce"
  | "addTorque"
  | "addForceAtPoint"
  | "setGravityScale"
  | "getGravityScale"
  | "lockTranslations"
  | "lockRotations"
  | "setBodySleeping"
  | "isBodySleeping"
  | "wakeAll"
> {
  return {
    addForce(entityId: EntityId, force: Partial<Vec3>): void {
      const slot = guardOwned(ctx, entityId, "addForce");
      if (slot === undefined) return;
      if (ctx.backendMode === "wasm") {
        try {
          liveWasmBridge(ctx.wasmBridge).physics3d_add_force(
            slot,
            force.x ?? 0,
            force.y ?? 0,
            force.z ?? 0,
          );
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_add_force");
        }
        return;
      }
      const acc = ctx.localForces.get(slot) ?? { x: 0, y: 0, z: 0 };
      ctx.localForces.set(slot, {
        x: acc.x + (force.x ?? 0),
        y: acc.y + (force.y ?? 0),
        z: acc.z + (force.z ?? 0),
      });
    },

    addTorque(entityId: EntityId, torque: Partial<Vec3>): void {
      const slot = guardOwned(ctx, entityId, "addTorque");
      if (slot === undefined) return;
      if (ctx.backendMode === "wasm") {
        try {
          liveWasmBridge(ctx.wasmBridge).physics3d_add_torque(
            slot,
            torque.x ?? 0,
            torque.y ?? 0,
            torque.z ?? 0,
          );
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_add_torque");
        }
        return;
      }
      const acc = ctx.localTorques.get(slot) ?? { x: 0, y: 0, z: 0 };
      ctx.localTorques.set(slot, {
        x: acc.x + (torque.x ?? 0),
        y: acc.y + (torque.y ?? 0),
        z: acc.z + (torque.z ?? 0),
      });
    },

    addForceAtPoint(entityId: EntityId, force: Partial<Vec3>, point: Partial<Vec3>): void {
      const slot = guardOwned(ctx, entityId, "addForceAtPoint");
      if (slot === undefined) return;
      if (ctx.backendMode === "wasm") {
        try {
          liveWasmBridge(ctx.wasmBridge).physics3d_add_force_at_point(
            slot,
            force.x ?? 0,
            force.y ?? 0,
            force.z ?? 0,
            point.x ?? 0,
            point.y ?? 0,
            point.z ?? 0,
          );
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_add_force_at_point");
        }
        return;
      }
      const acc = ctx.localForces.get(slot) ?? { x: 0, y: 0, z: 0 };
      ctx.localForces.set(slot, {
        x: acc.x + (force.x ?? 0),
        y: acc.y + (force.y ?? 0),
        z: acc.z + (force.z ?? 0),
      });
    },

    setGravityScale(entityId: EntityId, scale: number): void {
      const slot = guardOwned(ctx, entityId, "setGravityScale");
      if (slot === undefined) return;
      if (ctx.backendMode === "wasm") {
        try {
          liveWasmBridge(ctx.wasmBridge).physics3d_set_gravity_scale(slot, scale);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_set_gravity_scale");
        }
        return;
      }
      ctx.localGravityScales.set(slot, scale);
    },

    getGravityScale(entityId: EntityId): number {
      const slot = guardOwned(ctx, entityId, "getGravityScale");
      if (slot === undefined) return 1;
      if (ctx.backendMode === "wasm") {
        try {
          return liveWasmBridge(ctx.wasmBridge).physics3d_get_gravity_scale(slot);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_get_gravity_scale");
        }
      }
      return ctx.localGravityScales.get(slot) ?? 1.0;
    },

    lockTranslations(entityId: EntityId, x: boolean, y: boolean, z: boolean): void {
      const slot = guardOwned(ctx, entityId, "lockTranslations");
      if (slot === undefined) return;
      if (ctx.backendMode === "wasm") {
        try {
          liveWasmBridge(ctx.wasmBridge).physics3d_lock_translations(slot, x, y, z);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_lock_translations");
        }
        return;
      }
      const cur = ctx.localAxisLocks.get(slot) ?? {
        tx: false,
        ty: false,
        tz: false,
        rx: false,
        ry: false,
        rz: false,
      };
      ctx.localAxisLocks.set(slot, {
        ...cur,
        tx: x || cur.tx,
        ty: y || cur.ty,
        tz: z || cur.tz,
      });
    },

    lockRotations(entityId: EntityId, x: boolean, y: boolean, z: boolean): void {
      const slot = guardOwned(ctx, entityId, "lockRotations");
      if (slot === undefined) return;
      if (ctx.backendMode === "wasm") {
        try {
          liveWasmBridge(ctx.wasmBridge).physics3d_lock_rotations(slot, x, y, z);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_lock_rotations");
        }
        return;
      }
      const cur = ctx.localAxisLocks.get(slot) ?? {
        tx: false,
        ty: false,
        tz: false,
        rx: false,
        ry: false,
        rz: false,
      };
      ctx.localAxisLocks.set(slot, {
        ...cur,
        rx: x || cur.rx,
        ry: y || cur.ry,
        rz: z || cur.rz,
      });
    },

    setBodySleeping(entityId: EntityId, sleeping: boolean): void {
      const slot = guardOwned(ctx, entityId, "setBodySleeping");
      if (slot === undefined) return;
      if (ctx.backendMode === "wasm") {
        try {
          liveWasmBridge(ctx.wasmBridge).physics3d_set_body_sleeping(slot, sleeping);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_set_body_sleeping");
        }
        return;
      }
      if (sleeping) {
        ctx.localSleeping.add(slot);
      } else {
        ctx.localSleeping.delete(slot);
      }
    },

    isBodySleeping(entityId: EntityId): boolean {
      const slot = guardOwned(ctx, entityId, "isBodySleeping");
      if (slot === undefined) return false;
      if (ctx.backendMode === "wasm") {
        try {
          return liveWasmBridge(ctx.wasmBridge).physics3d_is_body_sleeping(slot);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_is_body_sleeping");
        }
      }
      return ctx.localSleeping.has(slot);
    },

    wakeAll(): void {
      if (ctx.backendMode === "wasm") {
        try {
          liveWasmBridge(ctx.wasmBridge).physics3d_wake_all();
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_wake_all");
        }
        return;
      }
      ctx.localSleeping.clear();
    },
  };
}
