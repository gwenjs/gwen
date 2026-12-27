/**
 * @fileoverview Joint (constraint) creation and management.
 *
 * Supports fixed, revolute, prismatic, ball, and spring joints.
 */

import type { Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type {
  FixedJointOpts,
  RevoluteJointOpts,
  PrismaticJointOpts,
  BallJointOpts,
  SpringJointOpts,
  JointHandle3D,
  JointId,
} from "../types/joints";
import type { Physics3DAPI } from "../types/api";
import { guardOwned } from "./entity-owner";
import {
  emitLocalJointWarning,
  emitMissingBodyWarning,
  makeDummyJoint,
  makeJointHandle,
} from "./plugin-helpers";
import type { PluginContext } from "./plugin-context";
import { Physics3DErrorCodes } from "../errors/codes";
import { callPhysics3DExport, hasPhysics3DCode } from "./wasm-errors";
import { liveWasmBridge } from "../internal/unchecked";

/** Both ends must own their slots. A dead id throws. An unowned live id yields null. */
function jointEnds(
  ctx: PluginContext,
  operation: string,
  bodyA: EntityId,
  bodyB: EntityId,
): { slotA: number; slotB: number } | null {
  const a = guardOwned(ctx, bodyA, operation);
  const b = guardOwned(ctx, bodyB, operation);
  if (a === undefined || b === undefined) return null;
  return { slotA: a, slotB: b };
}

/**
 * The axis of a hinge or a slider: a missing field is 0, and an axis of zeros, or none, is y.
 * Rust reads an axis of zeros as x for a slider, so it never gets one.
 */
function axisOf({ x = 0, y = 0, z = 0 }: Partial<Vec3> = {}): [number, number, number] {
  return [x, x === 0 && y === 0 && z === 0 ? 1 : y, z];
}

/**
 * Create one joint in Rust. A rejected call throws `GwenWasmError`; there is no sentinel id.
 * A bridge that lacks the export throws a `TypeError` that names it.
 */
function wasmJointHandle(
  ctx: PluginContext,
  exportName: string,
  create: () => number,
): JointHandle3D {
  return makeJointHandle(callPhysics3DExport(ctx, exportName, create));
}

export function createJointMethods(
  ctx: PluginContext,
): Pick<
  Physics3DAPI,
  | "addFixedJoint"
  | "addRevoluteJoint"
  | "addPrismaticJoint"
  | "addBallJoint"
  | "addSpringJoint"
  | "removeJoint"
  | "setJointMotorVelocity"
  | "setJointMotorPosition"
  | "setJointEnabled"
> {
  return {
    addFixedJoint(opts: FixedJointOpts): JointHandle3D {
      const ends = jointEnds(ctx, "addFixedJoint", opts.bodyA, opts.bodyB);
      if (!ends) {
        emitMissingBodyWarning(ctx.log);
        return makeDummyJoint();
      }
      const { slotA, slotB } = ends;
      const a = opts.anchorA ?? {};
      const b = opts.anchorB ?? {};

      if (ctx.backendMode === "wasm") {
        // Rust rejects a missing body or a non-finite value: the typed error propagates.
        return wasmJointHandle(ctx, "physics3d_add_fixed_joint", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_add_fixed_joint(
            slotA,
            slotB,
            a.x ?? 0,
            a.y ?? 0,
            a.z ?? 0,
            b.x ?? 0,
            b.y ?? 0,
            b.z ?? 0,
          ),
        );
      }

      emitLocalJointWarning(ctx.log);
      return makeDummyJoint();
    },

    addRevoluteJoint(opts: RevoluteJointOpts): JointHandle3D {
      const ends = jointEnds(ctx, "addRevoluteJoint", opts.bodyA, opts.bodyB);
      if (!ends) {
        emitMissingBodyWarning(ctx.log);
        return makeDummyJoint();
      }
      const { slotA, slotB } = ends;
      const a = opts.anchorA ?? {};
      const b = opts.anchorB ?? {};
      const [axisX, axisY, axisZ] = axisOf(opts.axis);
      const useLimits = opts.limits !== undefined;
      const limitMin = opts.limits?.[0] ?? 0;
      const limitMax = opts.limits?.[1] ?? 0;

      if (ctx.backendMode === "wasm") {
        // Rust rejects a missing body or a non-finite value: the typed error propagates.
        return wasmJointHandle(ctx, "physics3d_add_revolute_joint", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_add_revolute_joint(
            slotA,
            slotB,
            a.x ?? 0,
            a.y ?? 0,
            a.z ?? 0,
            b.x ?? 0,
            b.y ?? 0,
            b.z ?? 0,
            axisX,
            axisY,
            axisZ,
            useLimits,
            limitMin,
            limitMax,
          ),
        );
      }

      emitLocalJointWarning(ctx.log);
      return makeDummyJoint();
    },

    addPrismaticJoint(opts: PrismaticJointOpts): JointHandle3D {
      const ends = jointEnds(ctx, "addPrismaticJoint", opts.bodyA, opts.bodyB);
      if (!ends) {
        emitMissingBodyWarning(ctx.log);
        return makeDummyJoint();
      }
      const { slotA, slotB } = ends;
      const a = opts.anchorA ?? {};
      const b = opts.anchorB ?? {};
      const [axisX, axisY, axisZ] = axisOf(opts.axis);
      const useLimits = opts.limits !== undefined;
      const limitMin = opts.limits?.[0] ?? 0;
      const limitMax = opts.limits?.[1] ?? 0;

      if (ctx.backendMode === "wasm") {
        // Rust rejects a missing body or a non-finite value: the typed error propagates.
        return wasmJointHandle(ctx, "physics3d_add_prismatic_joint", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_add_prismatic_joint(
            slotA,
            slotB,
            a.x ?? 0,
            a.y ?? 0,
            a.z ?? 0,
            b.x ?? 0,
            b.y ?? 0,
            b.z ?? 0,
            axisX,
            axisY,
            axisZ,
            useLimits,
            limitMin,
            limitMax,
          ),
        );
      }

      emitLocalJointWarning(ctx.log);
      return makeDummyJoint();
    },

    addBallJoint(opts: BallJointOpts): JointHandle3D {
      const ends = jointEnds(ctx, "addBallJoint", opts.bodyA, opts.bodyB);
      if (!ends) {
        emitMissingBodyWarning(ctx.log);
        return makeDummyJoint();
      }
      const { slotA, slotB } = ends;
      const a = opts.anchorA ?? {};
      const b = opts.anchorB ?? {};

      if (ctx.backendMode === "wasm") {
        // Rust rejects a missing body or a non-finite value: the typed error propagates.
        return wasmJointHandle(ctx, "physics3d_add_ball_joint", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_add_ball_joint(
            slotA,
            slotB,
            a.x ?? 0,
            a.y ?? 0,
            a.z ?? 0,
            b.x ?? 0,
            b.y ?? 0,
            b.z ?? 0,
          ),
        );
      }

      emitLocalJointWarning(ctx.log);
      return makeDummyJoint();
    },

    addSpringJoint(opts: SpringJointOpts): JointHandle3D {
      const ends = jointEnds(ctx, "addSpringJoint", opts.bodyA, opts.bodyB);
      if (!ends) {
        emitMissingBodyWarning(ctx.log);
        return makeDummyJoint();
      }
      const { slotA, slotB } = ends;
      const a = opts.anchorA ?? {};
      const b = opts.anchorB ?? {};

      if (ctx.backendMode === "wasm") {
        // Rust rejects a missing body or a non-finite value: the typed error propagates.
        return wasmJointHandle(ctx, "physics3d_add_spring_joint", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_add_spring_joint(
            slotA,
            slotB,
            a.x ?? 0,
            a.y ?? 0,
            a.z ?? 0,
            b.x ?? 0,
            b.y ?? 0,
            b.z ?? 0,
            opts.restLength,
            opts.stiffness,
            opts.damping,
          ),
        );
      }

      emitLocalJointWarning(ctx.log);
      return makeDummyJoint();
    },

    removeJoint(id: JointId): void {
      if (ctx.backendMode !== "wasm") return;
      // Idempotent. Rust removes a joint together with either of its bodies, so a TypeScript
      // id registry would go stale. A joint that is already gone satisfies the call.
      try {
        callPhysics3DExport(ctx, "physics3d_remove_joint", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_remove_joint(id),
        );
      } catch (err: unknown) {
        if (hasPhysics3DCode(err, Physics3DErrorCodes.JOINT_NOT_FOUND)) return;
        throw err;
      }
    },

    setJointMotorVelocity(id: JointId, velocity: number, maxForce: number): void {
      if (ctx.backendMode !== "wasm") return;
      callPhysics3DExport(ctx, "physics3d_set_joint_motor_velocity", () =>
        liveWasmBridge(ctx.wasmBridge).physics3d_set_joint_motor_velocity(id, velocity, maxForce),
      );
    },

    setJointMotorPosition(id: JointId, target: number, stiffness: number, damping: number): void {
      if (ctx.backendMode !== "wasm") return;
      callPhysics3DExport(ctx, "physics3d_set_joint_motor_position", () =>
        liveWasmBridge(ctx.wasmBridge).physics3d_set_joint_motor_position(
          id,
          target,
          stiffness,
          damping,
        ),
      );
    },

    setJointEnabled(id: JointId, enabled: boolean): void {
      if (ctx.backendMode !== "wasm") return;
      callPhysics3DExport(ctx, "physics3d_set_joint_enabled", () =>
        liveWasmBridge(ctx.wasmBridge).physics3d_set_joint_enabled(id, enabled),
      );
    },
  };
}
