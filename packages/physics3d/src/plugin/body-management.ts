/**
 * @fileoverview Rigid body creation, removal, and state management.
 *
 * Handles both local (TypeScript) and WASM (Rapier3D) backend modes.
 */

import type { EntityId } from "@gwenjs/schema";
import type {
  Physics3DAPI,
  Physics3DBodyHandle,
  Physics3DBodyOptions,
  Physics3DColliderOptions,
  QualityPreset,
} from "../types";
import type { PluginContext } from "./plugin-context";
import { readGravityAxis } from "../config";
import { Physics3DErrorCodes } from "../errors/codes";
import { callPhysics3DExport, hasPhysics3DCode, mapPhysics3DError } from "./wasm-errors";
import {
  entitySlot,
  guardAlive,
  guardOwned,
  noteOwnerChange,
  ownedSlot,
  ownsBody,
  Physics3DBodyNotKinematicError,
} from "./entity-owner";
import { vec3, quat, kindToU8, kindFromU8, parseBodyState, cloneState } from "./physics3d-utils";
import { liveWasmBridge } from "../internal/unchecked";

// ─── Local simulation ─────────────────────────────────────────────────────────

export function createBodyLocal(
  ctx: PluginContext,
  entityId: EntityId,
  options: Physics3DBodyOptions = {},
): Physics3DBodyHandle {
  const slot = entitySlot(entityId);
  const handle: Physics3DBodyHandle = {
    bodyId: ctx.nextBodyId++,
    entityId,
    kind: options.kind ?? "dynamic",
    mass: Math.max(0.0001, options.mass ?? 1),
    linearDamping: Math.max(0, options.linearDamping ?? 0),
    angularDamping: Math.max(0, options.angularDamping ?? 0),
  };
  ctx.bodyByEntity.set(slot, handle);
  noteOwnerChange(ctx, slot);
  ctx.stateByEntity.set(slot, {
    position: vec3(options.initialPosition),
    rotation: quat(options.initialRotation),
    linearVelocity: vec3(options.initialLinearVelocity),
    angularVelocity: vec3(options.initialAngularVelocity),
  });

  // Apply fixedRotation: lock all rotation axes in local mode
  if (options.fixedRotation) {
    const cur = ctx.localAxisLocks.get(slot) ?? {
      tx: false,
      ty: false,
      tz: false,
      rx: false,
      ry: false,
      rz: false,
    };
    ctx.localAxisLocks.set(slot, { ...cur, rx: true, ry: true, rz: true });
  }

  return handle;
}

export function removeBodyLocal(ctx: PluginContext, entityId: EntityId): boolean {
  const slot = entitySlot(entityId);
  ctx.stateByEntity.delete(slot);
  ctx.localColliders.delete(slot);
  ctx.localForces.delete(slot);
  ctx.localTorques.delete(slot);
  ctx.localAxisLocks.delete(slot);
  ctx.localSleeping.delete(slot);
  ctx.localGravityScales.delete(slot);
  const removed = ctx.bodyByEntity.delete(slot);
  if (removed) noteOwnerChange(ctx, slot);
  return removed;
}

export function advanceLocalState(ctx: PluginContext, deltaSeconds: number): void {
  const gx = readGravityAxis(ctx.cfg.gravity, "x");
  const gy = readGravityAxis(ctx.cfg.gravity, "y");
  const gz = readGravityAxis(ctx.cfg.gravity, "z");
  for (const [slot, handle] of ctx.bodyByEntity.entries()) {
    const state = ctx.stateByEntity.get(slot);
    if (!state) continue;

    // Skip sleeping bodies — they do not integrate
    if (ctx.localSleeping.has(slot)) continue;

    if (handle.kind === "dynamic") {
      // Per-body gravity scale (default 1.0)
      const gs = ctx.localGravityScales.get(slot) ?? 1.0;
      state.linearVelocity = {
        x: state.linearVelocity.x + gx * gs * deltaSeconds,
        y: state.linearVelocity.y + gy * gs * deltaSeconds,
        z: state.linearVelocity.z + gz * gs * deltaSeconds,
      };

      // Apply accumulated forces: F = m*a → a = F/m → Δv = a*dt
      const force = ctx.localForces.get(slot);
      if (force) {
        const invMass = 1 / handle.mass;
        state.linearVelocity = {
          x: state.linearVelocity.x + force.x * invMass * deltaSeconds,
          y: state.linearVelocity.y + force.y * invMass * deltaSeconds,
          z: state.linearVelocity.z + force.z * invMass * deltaSeconds,
        };
        ctx.localForces.delete(slot);
      }

      // Apply accumulated torques: τ = I*α → α = τ/I (use unit inertia for local mode)
      const torque = ctx.localTorques.get(slot);
      if (torque) {
        const invInertia = 1 / handle.mass; // simplified unit-sphere inertia
        state.angularVelocity = {
          x: state.angularVelocity.x + torque.x * invInertia * deltaSeconds,
          y: state.angularVelocity.y + torque.y * invInertia * deltaSeconds,
          z: state.angularVelocity.z + torque.z * invInertia * deltaSeconds,
        };
        ctx.localTorques.delete(slot);
      }
    }

    if (handle.kind === "fixed") continue;

    // Apply axis locks: zero out locked velocity components before damping/integration
    const locks = ctx.localAxisLocks.get(slot);
    if (locks) {
      if (locks.tx) state.linearVelocity = { ...state.linearVelocity, x: 0 };
      if (locks.ty) state.linearVelocity = { ...state.linearVelocity, y: 0 };
      if (locks.tz) state.linearVelocity = { ...state.linearVelocity, z: 0 };
      if (locks.rx) state.angularVelocity = { ...state.angularVelocity, x: 0 };
      if (locks.ry) state.angularVelocity = { ...state.angularVelocity, y: 0 };
      if (locks.rz) state.angularVelocity = { ...state.angularVelocity, z: 0 };
    }

    if (handle.linearDamping > 0) {
      const f = Math.max(0, 1 - handle.linearDamping * deltaSeconds);
      state.linearVelocity = {
        x: state.linearVelocity.x * f,
        y: state.linearVelocity.y * f,
        z: state.linearVelocity.z * f,
      };
    }

    if (handle.angularDamping > 0) {
      const f = Math.max(0, 1 - handle.angularDamping * deltaSeconds);
      state.angularVelocity = {
        x: state.angularVelocity.x * f,
        y: state.angularVelocity.y * f,
        z: state.angularVelocity.z * f,
      };
    }

    state.position = {
      x: state.position.x + state.linearVelocity.x * deltaSeconds,
      y: state.position.y + state.linearVelocity.y * deltaSeconds,
      z: state.position.z + state.linearVelocity.z * deltaSeconds,
    };

    // Integrate angular velocity into the orientation quaternion.
    const av = state.angularVelocity;
    const omega = Math.sqrt(av.x * av.x + av.y * av.y + av.z * av.z);
    if (omega > 1e-10) {
      const halfAngle = omega * deltaSeconds * 0.5;
      const sinH = Math.sin(halfAngle) / omega;
      const cosH = Math.cos(halfAngle);
      const dqx = av.x * sinH;
      const dqy = av.y * sinH;
      const dqz = av.z * sinH;
      const dqw = cosH;
      const q = state.rotation;
      const nx = q.w * dqx + q.x * dqw + q.y * dqz - q.z * dqy;
      const ny = q.w * dqy - q.x * dqz + q.y * dqw + q.z * dqx;
      const nz = q.w * dqz + q.x * dqy - q.y * dqx + q.z * dqw;
      const nw = q.w * dqw - q.x * dqx - q.y * dqy - q.z * dqz;
      const rlen = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
      if (rlen > 0) {
        state.rotation = { x: nx / rlen, y: ny / rlen, z: nz / rlen, w: nw / rlen };
      }
    }
  }
}

// ─── WASM body operations ──────────────────────────────────────────────────────

export function createBodyWasm(
  ctx: PluginContext,
  entityId: EntityId,
  options: Physics3DBodyOptions = {},
): Physics3DBodyHandle {
  const handle: Physics3DBodyHandle = {
    bodyId: ctx.nextBodyId++,
    entityId,
    kind: options.kind ?? "dynamic",
    mass: Math.max(0.0001, options.mass ?? 1),
    linearDamping: Math.max(0, options.linearDamping ?? 0),
    angularDamping: Math.max(0, options.angularDamping ?? 0),
  };
  const idx = entitySlot(entityId);
  // `createBody` removes the previous owner of the slot first, so BODY_ALREADY_EXISTS here
  // means the TypeScript registry and Rust disagree. The typed error propagates.
  callPhysics3DExport(ctx, "physics3d_add_body", () =>
    liveWasmBridge(ctx.wasmBridge).physics3d_add_body(
      idx,
      options.initialPosition?.x ?? 0,
      options.initialPosition?.y ?? 0,
      options.initialPosition?.z ?? 0,
      kindToU8(handle.kind),
      handle.mass,
      handle.linearDamping,
      handle.angularDamping,
    ),
  );

  // The body exists in Rust from here. A later rejected call must not leave it unowned.
  try {
    applyWasmBodyOptions(ctx, idx, options);
  } catch (err: unknown) {
    try {
      liveWasmBridge(ctx.wasmBridge).physics3d_remove_body(idx);
    } catch {
      // The first error is the one to report.
    }
    throw err;
  }

  ctx.bodyByEntity.set(idx, handle);
  noteOwnerChange(ctx, idx);
  return handle;
}

/** Initial state, rotation lock and solver iterations of a body that Rust just registered. */
function applyWasmBodyOptions(
  ctx: PluginContext,
  idx: number,
  options: Physics3DBodyOptions,
): void {
  const hasInitRot = options.initialRotation && Object.keys(options.initialRotation).length > 0;
  const hasInitVel =
    options.initialLinearVelocity && Object.keys(options.initialLinearVelocity).length > 0;
  const hasInitAng =
    options.initialAngularVelocity && Object.keys(options.initialAngularVelocity).length > 0;
  if (hasInitRot || hasInitVel || hasInitAng) {
    const p = options.initialPosition ?? {};
    const r = options.initialRotation ?? {};
    const lv = options.initialLinearVelocity ?? {};
    const av = options.initialAngularVelocity ?? {};
    callPhysics3DExport(ctx, "physics3d_set_body_state", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_set_body_state(
        idx,
        p.x ?? 0,
        p.y ?? 0,
        p.z ?? 0,
        r.x ?? 0,
        r.y ?? 0,
        r.z ?? 0,
        r.w ?? 1,
        lv.x ?? 0,
        lv.y ?? 0,
        lv.z ?? 0,
        av.x ?? 0,
        av.y ?? 0,
        av.z ?? 0,
      ),
    );
  }

  if (options.fixedRotation) {
    callPhysics3DExport(ctx, "physics3d_lock_rotations", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_lock_rotations(idx, true, true, true),
    );
  }

  if (options.quality !== undefined) {
    const QUALITY_ITER_MAP: Record<QualityPreset, number> = {
      low: 0,
      medium: 0,
      high: 1,
      esport: 2,
    };
    const iters = QUALITY_ITER_MAP[options.quality] ?? 0;
    if (iters > 0) {
      callPhysics3DExport(ctx, "physics3d_set_body_solver_iterations", () =>
        liveWasmBridge(ctx.wasmBridge).physics3d_set_body_solver_iterations(idx, iters),
      );
    }
  }
}

/**
 * Free the Rust controller slot of a body and its registry entry. No registration: no call.
 * CHARACTER_CONTROLLER_NOT_FOUND means Rust already lost it: the registry entry is dropped
 * anyway. Any other rejection is thrown and the registration stays.
 */
function releaseCharacterControllerWasm(ctx: PluginContext, slot: number): void {
  if (!ctx.ccRegistrations.has(slot)) return;
  try {
    callPhysics3DExport(ctx, "physics3d_remove_character_controller", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_remove_character_controller(slot),
    );
  } catch (err: unknown) {
    if (!hasPhysics3DCode(err, Physics3DErrorCodes.CHARACTER_CONTROLLER_NOT_FOUND)) throw err;
  }
  ctx.ccRegistrations.delete(slot);
}

export function removeBodyWasm(ctx: PluginContext, entityId: EntityId): boolean {
  const slot = entitySlot(entityId);
  if (!ctx.bodyByEntity.has(slot)) return false;
  // Rust `remove_body` does not free the controller slot. Release it first: a controller
  // needs its body (`character_controller_move` answers BODY_NOT_FOUND without one), and a
  // rejected release then leaves body and registry untouched, so the caller can retry.
  releaseCharacterControllerWasm(ctx, slot);
  callPhysics3DExport(ctx, "physics3d_remove_body", () =>
    liveWasmBridge(ctx.wasmBridge).physics3d_remove_body(slot),
  );
  ctx.bodyByEntity.delete(slot);
  ctx.localColliders.delete(slot);
  noteOwnerChange(ctx, slot);
  return true;
}

// ─── Unified body API ─────────────────────────────────────────────────────────

/**
 * Create a unified body (dispatches to local or WASM backend).
 * The `addColliderFn` callback is used to attach declared colliders.
 */
export function createBody(
  ctx: PluginContext,
  entityId: EntityId,
  options: Physics3DBodyOptions = {},
  addColliderFn: (entityId: EntityId, opts: Physics3DColliderOptions) => boolean,
): Physics3DBodyHandle {
  const { eid, slot } = guardAlive(ctx, entityId, "createBody");
  // Replace any previous owner on this slot. A live id keeps today's replace behaviour.
  if (ctx.bodyByEntity.has(slot)) {
    if (ctx.backendMode === "wasm") removeBodyWasm(ctx, eid);
    else removeBodyLocal(ctx, eid);
  }
  entityId = eid;
  const handle =
    ctx.backendMode === "wasm"
      ? createBodyWasm(ctx, entityId, options)
      : createBodyLocal(ctx, entityId, options);

  // Attach declared colliders. A rejected collider removes the new body: the caller got
  // no handle, so a body left behind could not be released.
  try {
    for (const [idx, colliderOpts] of (options.colliders ?? []).entries()) {
      const resolved = { ...colliderOpts };
      if (resolved.colliderId === undefined) resolved.colliderId = idx;
      addColliderFn(entityId, resolved);
    }
  } catch (err: unknown) {
    try {
      if (ctx.backendMode === "wasm") removeBodyWasm(ctx, entityId);
      else removeBodyLocal(ctx, entityId);
    } catch {
      // The first error is the one to report.
    }
    throw err;
  }

  return handle;
}

export function removeBody(ctx: PluginContext, entityId: EntityId): boolean {
  if (!ownedSlot(ctx, entityId)) return false;
  return ctx.backendMode === "wasm"
    ? removeBodyWasm(ctx, entityId)
    : removeBodyLocal(ctx, entityId);
}

export function hasBody(ctx: PluginContext, entityId: EntityId): boolean {
  return ownsBody(ctx, entityId);
}

// ─── Body state getters/setters ────────────────────────────────────────────────

export function getBodyKind(ctx: PluginContext): Physics3DAPI["getBodyKind"] {
  return (entityId) => {
    const slot = guardOwned(ctx, entityId, "getBodyKind");
    if (slot === undefined) return undefined;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return undefined;
      let code: number;
      try {
        code = liveWasmBridge(ctx.wasmBridge).physics3d_get_body_kind(slot);
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_get_body_kind");
      }
      return kindFromU8(code);
    }
    return ctx.bodyByEntity.get(slot)?.kind;
  };
}

export function setBodyKind(ctx: PluginContext): Physics3DAPI["setBodyKind"] {
  return (entityId, kind) => {
    const slot = guardOwned(ctx, entityId, "setBodyKind");
    if (slot === undefined) return false;
    const handle = ctx.bodyByEntity.get(slot);
    if (!handle) return false;
    if (ctx.backendMode === "wasm") {
      // Rust first: a rejected call leaves the registry kind as it was.
      let done: boolean;
      try {
        done = liveWasmBridge(ctx.wasmBridge).physics3d_set_body_kind(slot, kindToU8(kind));
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_set_body_kind");
      }
      if (done) handle.kind = kind;
      return done;
    }
    handle.kind = kind;
    return true;
  };
}

export function getBodyState(ctx: PluginContext): Physics3DAPI["getBodyState"] {
  return (entityId) => {
    const slot = guardOwned(ctx, entityId, "getBodyState");
    if (slot === undefined) return undefined;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return undefined;
      let arr: Float32Array;
      try {
        arr = liveWasmBridge(ctx.wasmBridge).physics3d_get_body_state(slot);
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_get_body_state");
      }
      if (arr.length < 13) return undefined;
      return parseBodyState(arr);
    }
    const state = ctx.stateByEntity.get(slot);
    return state ? cloneState(state) : undefined;
  };
}

export function setBodyState(ctx: PluginContext): Physics3DAPI["setBodyState"] {
  return (entityId, patch) => {
    const slot = guardOwned(ctx, entityId, "setBodyState");
    if (slot === undefined) return false;
    if (ctx.backendMode === "wasm") {
      if (!ctx.bodyByEntity.has(slot)) return false;
      let arr: Float32Array;
      try {
        arr = liveWasmBridge(ctx.wasmBridge).physics3d_get_body_state(slot);
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_get_body_state");
      }
      if (arr.length < 13) return false;
      const cur = parseBodyState(arr);
      const p = patch.position ? { ...cur.position, ...patch.position } : cur.position;
      const r = patch.rotation ? { ...cur.rotation, ...patch.rotation } : cur.rotation;
      const lv = patch.linearVelocity
        ? { ...cur.linearVelocity, ...patch.linearVelocity }
        : cur.linearVelocity;
      const av = patch.angularVelocity
        ? { ...cur.angularVelocity, ...patch.angularVelocity }
        : cur.angularVelocity;
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_set_body_state(
          slot,
          p.x,
          p.y,
          p.z,
          r.x,
          r.y,
          r.z,
          r.w,
          lv.x,
          lv.y,
          lv.z,
          av.x,
          av.y,
          av.z,
        );
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_set_body_state");
      }
    }
    const current = ctx.stateByEntity.get(slot);
    if (!current) return false;
    if (patch.position) current.position = { ...current.position, ...patch.position };
    if (patch.rotation) current.rotation = { ...current.rotation, ...patch.rotation };
    if (patch.linearVelocity)
      current.linearVelocity = { ...current.linearVelocity, ...patch.linearVelocity };
    if (patch.angularVelocity)
      current.angularVelocity = { ...current.angularVelocity, ...patch.angularVelocity };
    return true;
  };
}

// ─── Impulse / Velocity / Kinematic ────────────────────────────────────────────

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
    if (ctx.backendMode === "wasm") return false;
    const state = ctx.stateByEntity.get(slot);
    const handle = ctx.bodyByEntity.get(slot);
    if (!state || !handle) return false;
    if (handle.kind === "fixed") return false;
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

export function createSetKinematicPosition(
  ctx: PluginContext,
): Physics3DAPI["setKinematicPosition"] {
  return (entityId, position, rotation) => {
    const slot = guardOwned(ctx, entityId, "setKinematicPosition");
    if (slot === undefined) return false;
    // The registry kind: `setBodyKind` changes it only after Rust accepted the new kind.
    const handle = ctx.bodyByEntity.get(slot);
    if (handle === undefined) return false;
    if (handle.kind !== "kinematic") {
      throw new Physics3DBodyNotKinematicError(entityId, "setKinematicPosition", handle.kind);
    }
    if (ctx.backendMode === "wasm") {
      const r = rotation ?? { x: 0, y: 0, z: 0, w: 1 };
      try {
        return liveWasmBridge(ctx.wasmBridge).physics3d_set_kinematic_position(
          slot,
          position.x,
          position.y,
          position.z,
          r.x,
          r.y,
          r.z,
          r.w,
        );
      } catch (err: unknown) {
        throw mapPhysics3DError(ctx, err, "physics3d_set_kinematic_position");
      }
    }
    const state = ctx.stateByEntity.get(slot);
    if (!state) return false;
    state.position = { ...position };
    if (rotation) state.rotation = { ...state.rotation, ...rotation };
    return true;
  };
}
