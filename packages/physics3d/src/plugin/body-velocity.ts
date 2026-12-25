/**
 * @fileoverview Impulse, torque and velocity calls of the 3D physics bodies.
 *
 * Handles both local (TypeScript) and WASM (Rapier3D) backend modes.
 */

import type { Physics3DAPI } from "../types/api";
import type { PluginContext } from "./plugin-context";
import { mapPhysics3DError } from "./wasm-errors";
import { guardOwned } from "./entity-owner";
import { liveWasmBridge } from "../internal/unchecked";

export function createApplyImpulse(ctx: PluginContext): Physics3DAPI["applyImpulse"] {
  return (entityId, impulse) => {
    const slot = guardOwned(ctx, entityId, "applyImpulse");
    if (slot === undefined) return false;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return false;
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_apply_impulse(
          slot,
          impulse.x ?? 0,
          impulse.y ?? 0,
          impulse.z ?? 0,
        );
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_apply_impulse");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    const handle = ctx.bodyByEntity.get(slot);
    if (!state || !handle) return false;
    const invMass = 1 / handle.mass;
    state.linearVelocity = {
      x: state.linearVelocity.x + (impulse.x ?? 0) * invMass,
      y: state.linearVelocity.y + (impulse.y ?? 0) * invMass,
      z: state.linearVelocity.z + (impulse.z ?? 0) * invMass,
    };
    return true;
  };
}

export function createApplyAngularImpulse(ctx: PluginContext): Physics3DAPI["applyAngularImpulse"] {
  return (entityId, impulse) => {
    const slot = guardOwned(ctx, entityId, "applyAngularImpulse");
    if (slot === undefined) return false;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return false;
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_apply_angular_impulse(
          slot,
          impulse.x ?? 0,
          impulse.y ?? 0,
          impulse.z ?? 0,
        );
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_apply_angular_impulse");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    const handle = ctx.bodyByEntity.get(slot);
    if (!state || !handle) return false;
    const invMass = 1 / handle.mass;
    state.angularVelocity = {
      x: state.angularVelocity.x + (impulse.x ?? 0) * invMass,
      y: state.angularVelocity.y + (impulse.y ?? 0) * invMass,
      z: state.angularVelocity.z + (impulse.z ?? 0) * invMass,
    };
    return true;
  };
}

export function createApplyTorque(ctx: PluginContext): Physics3DAPI["applyTorque"] {
  return (entityId, torque) => {
    const slot = guardOwned(ctx, entityId, "applyTorque");
    if (slot === undefined) return false;
    const handle = ctx.bodyByEntity.get(slot);
    // Rust takes a torque on a fixed body too: the refusal is here.
    if (!handle || handle.kind === "fixed") return false;
    if (ctx.backendMode === "wasm") {
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_add_torque(
          slot,
          torque.x ?? 0,
          torque.y ?? 0,
          torque.z ?? 0,
        );
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_add_torque");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    if (!state) return false;
    const invMass = 1 / handle.mass;
    state.angularVelocity = {
      x: state.angularVelocity.x + (torque.x ?? 0) * invMass,
      y: state.angularVelocity.y + (torque.y ?? 0) * invMass,
      z: state.angularVelocity.z + (torque.z ?? 0) * invMass,
    };
    return true;
  };
}

export function createGetLinearVelocity(ctx: PluginContext): Physics3DAPI["getLinearVelocity"] {
  return (entityId) => {
    const slot = guardOwned(ctx, entityId, "getLinearVelocity");
    if (slot === undefined) return undefined;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return undefined;
      let arr: Float32Array;
      try {
        arr = liveWasmBridge(ctx.wasmBridge).physics3d_get_linear_velocity(slot);
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_get_linear_velocity");
      }
      if (arr.length < 3) return undefined;
      return { x: arr[0] ?? 0, y: arr[1] ?? 0, z: arr[2] ?? 0 };
    }
    const state = ctx.stateByEntity.get(slot);
    return state ? { ...state.linearVelocity } : undefined;
  };
}

export function createSetLinearVelocity(ctx: PluginContext): Physics3DAPI["setLinearVelocity"] {
  return (entityId, velocity) => {
    const slot = guardOwned(ctx, entityId, "setLinearVelocity");
    if (slot === undefined) return false;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return false;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      // The current velocity is read for an axis the caller leaves out only: the read copies it out of WASM into a new array.
      if (velocity.x === undefined || velocity.y === undefined || velocity.z === undefined) {
        let arr: Float32Array;
        try {
          arr = liveWasmBridge(ctx.wasmBridge).physics3d_get_linear_velocity(slot);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_get_linear_velocity");
        }
        cx = arr[0] ?? 0;
        cy = arr[1] ?? 0;
        cz = arr[2] ?? 0;
      }
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_set_linear_velocity(
          slot,
          velocity.x ?? cx,
          velocity.y ?? cy,
          velocity.z ?? cz,
        );
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_set_linear_velocity");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    if (!state) return false;
    state.linearVelocity = {
      x: velocity.x ?? state.linearVelocity.x,
      y: velocity.y ?? state.linearVelocity.y,
      z: velocity.z ?? state.linearVelocity.z,
    };
    return true;
  };
}

export function createGetAngularVelocity(ctx: PluginContext): Physics3DAPI["getAngularVelocity"] {
  return (entityId) => {
    const slot = guardOwned(ctx, entityId, "getAngularVelocity");
    if (slot === undefined) return undefined;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return undefined;
      let arr: Float32Array;
      try {
        arr = liveWasmBridge(ctx.wasmBridge).physics3d_get_angular_velocity(slot);
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_get_angular_velocity");
      }
      if (arr.length < 3) return undefined;
      return { x: arr[0] ?? 0, y: arr[1] ?? 0, z: arr[2] ?? 0 };
    }
    const state = ctx.stateByEntity.get(slot);
    return state ? { ...state.angularVelocity } : undefined;
  };
}

export function createSetAngularVelocity(ctx: PluginContext): Physics3DAPI["setAngularVelocity"] {
  return (entityId, velocity) => {
    const slot = guardOwned(ctx, entityId, "setAngularVelocity");
    if (slot === undefined) return false;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return false;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      // The current velocity is read for an axis the caller leaves out only: the read copies it out of WASM into a new array.
      if (velocity.x === undefined || velocity.y === undefined || velocity.z === undefined) {
        let arr: Float32Array;
        try {
          arr = liveWasmBridge(ctx.wasmBridge).physics3d_get_angular_velocity(slot);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_get_angular_velocity");
        }
        cx = arr[0] ?? 0;
        cy = arr[1] ?? 0;
        cz = arr[2] ?? 0;
      }
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_set_angular_velocity(
          slot,
          velocity.x ?? cx,
          velocity.y ?? cy,
          velocity.z ?? cz,
        );
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_set_angular_velocity");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    if (!state) return false;
    state.angularVelocity = {
      x: velocity.x ?? state.angularVelocity.x,
      y: velocity.y ?? state.angularVelocity.y,
      z: velocity.z ?? state.angularVelocity.z,
    };
    return true;
  };
}
