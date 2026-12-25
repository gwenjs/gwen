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
    const x = "x" in impulse ? (impulse.x ?? 0) : 0;
    const y = "y" in impulse ? (impulse.y ?? 0) : 0;
    const z = "z" in impulse ? (impulse.z ?? 0) : 0;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return false;
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_apply_impulse(slot, x, y, z);
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_apply_impulse");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    const handle = ctx.bodyByEntity.get(slot);
    if (!state || !handle) return false;
    const invMass = 1 / handle.mass;
    state.linearVelocity = {
      x: state.linearVelocity.x + x * invMass,
      y: state.linearVelocity.y + y * invMass,
      z: state.linearVelocity.z + z * invMass,
    };
    return true;
  };
}

export function createApplyAngularImpulse(ctx: PluginContext): Physics3DAPI["applyAngularImpulse"] {
  return (entityId, impulse) => {
    const slot = guardOwned(ctx, entityId, "applyAngularImpulse");
    if (slot === undefined) return false;
    const x = "x" in impulse ? (impulse.x ?? 0) : 0;
    const y = "y" in impulse ? (impulse.y ?? 0) : 0;
    const z = "z" in impulse ? (impulse.z ?? 0) : 0;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return false;
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_apply_angular_impulse(slot, x, y, z);
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_apply_angular_impulse");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    const handle = ctx.bodyByEntity.get(slot);
    if (!state || !handle) return false;
    const invMass = 1 / handle.mass;
    state.angularVelocity = {
      x: state.angularVelocity.x + x * invMass,
      y: state.angularVelocity.y + y * invMass,
      z: state.angularVelocity.z + z * invMass,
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
    const x = "x" in torque ? (torque.x ?? 0) : 0;
    const y = "y" in torque ? (torque.y ?? 0) : 0;
    const z = "z" in torque ? (torque.z ?? 0) : 0;
    if (ctx.backendMode === "wasm") {
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_add_torque(slot, x, y, z);
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_add_torque");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    if (!state) return false;
    const invMass = 1 / handle.mass;
    state.angularVelocity = {
      x: state.angularVelocity.x + x * invMass,
      y: state.angularVelocity.y + y * invMass,
      z: state.angularVelocity.z + z * invMass,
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
      let x = 0;
      let y = 0;
      let z = 0;
      let keep = 0;
      // `in` comes before each read: once the call has seen vectors of several shapes, V8 boxes a
      // number for a plain read of an axis the vector lacks.
      if ("x" in velocity && velocity.x !== undefined) x = velocity.x;
      else keep |= 1;
      if ("y" in velocity && velocity.y !== undefined) y = velocity.y;
      else keep |= 2;
      if ("z" in velocity && velocity.z !== undefined) z = velocity.z;
      else keep |= 4;
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_set_linear_velocity(slot, x, y, z, keep);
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
      let x = 0;
      let y = 0;
      let z = 0;
      let keep = 0;
      // `in` comes before each read: once the call has seen vectors of several shapes, V8 boxes a
      // number for a plain read of an axis the vector lacks.
      if ("x" in velocity && velocity.x !== undefined) x = velocity.x;
      else keep |= 1;
      if ("y" in velocity && velocity.y !== undefined) y = velocity.y;
      else keep |= 2;
      if ("z" in velocity && velocity.z !== undefined) z = velocity.z;
      else keep |= 4;
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_set_angular_velocity(slot, x, y, z, keep);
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
