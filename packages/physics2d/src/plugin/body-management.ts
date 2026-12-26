import { uncheckedAt } from "@gwenjs/kit";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import { BODY_KIND_CODE } from "../types/index";
import type { BodyKind, Physics2DAPI, Physics2DPose, Physics2DVelocity } from "../types/index";
import {
  clearOwner,
  entityIsDead,
  guard,
  ownsBuiltBody,
  setOwner,
  staleEntityError,
} from "./entity-owner";
import type { P2State } from "./plugin-context";
import { callPhysicsExport, failExport, noBodyError, notKinematicError } from "./wasm-errors";
import type { Physics2DWasmBridge } from "./wasm-surface";

/** The bridge of this engine. It throws when the engine is torn down, so each method calls it first. */
type LiveBridge = () => Physics2DWasmBridge;
/** The scratch the last read wrote, or `null` for a bridge without linear memory. */
type ReadScratch = (pb: Physics2DWasmBridge) => Float32Array | null;

export function addRigidBody(
  st: P2State,
  live: LiveBridge,
  debug: boolean,
  id: EntityId,
  type: BodyKind,
  x?: number,
  y?: number,
  opts: NonNullable<Parameters<Physics2DAPI["addRigidBody"]>[4]> = {},
): number {
  const pb = live();
  if (entityIsDead(st, id)) throw staleEntityError(id, "addRigidBody");
  // A declared body first: the add is then refused as a second body.
  st.pending.get(id)?.build();
  const s = entityIndex(id);
  const handle = callPhysicsExport(st, "physics_add_rigid_body", () =>
    pb.physics_add_rigid_body(
      s,
      x,
      y,
      BODY_KIND_CODE[type],
      opts.mass ?? 1.0,
      opts.gravityScale ?? 1.0,
      opts.linearDamping ?? 0.0,
      opts.angularDamping ?? 0.0,
      opts.initialVelocity?.vx ?? 0.0,
      opts.initialVelocity?.vy ?? 0.0,
      opts.ccdEnabled === undefined ? undefined : opts.ccdEnabled ? 1 : 0,
      opts.additionalSolverIterations,
    ),
  );
  if (opts.fixedRotation === true) {
    callPhysicsExport(st, "physics_set_fixed_rotation", () =>
      pb.physics_set_fixed_rotation(s, true),
    );
  }
  if (debug)
    st.log.debug(
      `addRigidBody entity=${s} type=${type}${x === undefined || y === undefined ? "" : ` x=${x.toFixed(3)} y=${y.toFixed(3)}`} -> handle=${handle}`,
    );
  setOwner(st, s, id, handle);
  st.kindBySlot.set(s, type);
  return handle;
}

export function removeBody(st: P2State, live: LiveBridge, entityId: EntityId): void {
  const pb = live();
  const s = entityIndex(entityId);
  if (!ownsBuiltBody(st, entityId)) return;
  callPhysicsExport(st, "physics_remove_rigid_body", () => pb.physics_remove_rigid_body(s));
  clearOwner(st, s);
  st.group(entityId);
}

export function hasBody(st: P2State, live: LiveBridge, entityId: EntityId): boolean {
  live();
  return ownsBuiltBody(st, entityId);
}

export function getBodyKind(
  st: P2State,
  live: LiveBridge,
  entityId: EntityId,
): BodyKind | undefined {
  live();
  const owned = guard(st, entityId, "getBodyKind");
  return owned === undefined ? undefined : st.kindBySlot.get(owned);
}

export function setKinematicPosition(
  st: P2State,
  live: LiveBridge,
  entityId: EntityId,
  x: number,
  y: number,
): void {
  const pb = live();
  const owned = guard(st, entityId, "setKinematicPosition");
  if (owned === undefined) throw noBodyError("setKinematicPosition");
  const kind = st.kindBySlot.get(owned);
  if (kind !== "kinematic") throw notKinematicError("setKinematicPosition", entityId, kind);
  try {
    pb.physics_set_kinematic_position(owned, x, y, 0);
  } catch (err) {
    failExport(st, "physics_set_kinematic_position", err);
  }
}

export function setKinematicPositionWithAngle(
  st: P2State,
  live: LiveBridge,
  entityId: EntityId,
  x: number,
  y: number,
  angle: number,
): void {
  const pb = live();
  const owned = guard(st, entityId, "setKinematicPositionWithAngle");
  if (owned === undefined) throw noBodyError("setKinematicPositionWithAngle");
  const kind = st.kindBySlot.get(owned);
  if (kind !== "kinematic") {
    throw notKinematicError("setKinematicPositionWithAngle", entityId, kind);
  }
  try {
    pb.physics_set_kinematic_position(owned, x, y, angle);
  } catch (err) {
    failExport(st, "physics_set_kinematic_position", err);
  }
}

export function teleportBody(
  st: P2State,
  live: LiveBridge,
  entityId: EntityId,
  x: number,
  y: number,
): void {
  const pb = live();
  const owned = guard(st, entityId, "teleportBody");
  if (owned === undefined) throw noBodyError("teleportBody");
  try {
    pb.physics_teleport_body(owned, x, y);
  } catch (err) {
    failExport(st, "physics_teleport_body", err);
  }
}

export function bulkStepKinematics(
  st: P2State,
  live: LiveBridge,
  slots: Uint32Array,
  vx: Float32Array,
  vy: Float32Array,
  dt: number,
): number {
  const pb = live();
  return callPhysicsExport(st, "physics_bulk_step_kinematics", () =>
    pb.physics_bulk_step_kinematics(slots, vx, vy, dt),
  );
}

export function applyImpulse(
  st: P2State,
  live: LiveBridge,
  entityId: EntityId,
  x: number,
  y: number,
): void {
  const pb = live();
  const owned = guard(st, entityId, "applyImpulse");
  if (owned === undefined) throw noBodyError("applyImpulse");
  try {
    pb.physics_apply_impulse(owned, x, y);
  } catch (err) {
    failExport(st, "physics_apply_impulse", err);
  }
}

export function setLinearVelocity(
  st: P2State,
  live: LiveBridge,
  entityId: EntityId,
  vx: number,
  vy: number,
): void {
  const pb = live();
  const owned = guard(st, entityId, "setLinearVelocity");
  if (owned === undefined) throw noBodyError("setLinearVelocity");
  try {
    pb.physics_set_linear_velocity(owned, vx, vy);
  } catch (err) {
    failExport(st, "physics_set_linear_velocity", err);
  }
}

export function getLinearVelocity(
  st: P2State,
  live: LiveBridge,
  readScratch: ReadScratch,
  entityId: EntityId,
  out?: Physics2DVelocity,
): Physics2DVelocity | null {
  const pb = live();
  const owned = guard(st, entityId, "getLinearVelocity");
  if (owned === undefined) return null;
  let found: boolean;
  try {
    found = pb.physics_read_linear_velocity(owned);
  } catch (err) {
    return failExport(st, "physics_read_linear_velocity", err);
  }
  const cells = found ? readScratch(pb) : null;
  if (cells === null) return null;
  const x = uncheckedAt(cells, 0);
  const y = uncheckedAt(cells, 1);
  if (out === undefined) return { x, y };
  out.x = x;
  out.y = y;
  return out;
}

export function getPosition(
  st: P2State,
  live: LiveBridge,
  readScratch: ReadScratch,
  entityId: EntityId,
  out?: Physics2DPose,
): Physics2DPose | null {
  const pb = live();
  const owned = guard(st, entityId, "getPosition");
  if (owned === undefined) return null;
  let found: boolean;
  try {
    found = pb.physics_read_position(owned);
  } catch (err) {
    return failExport(st, "physics_read_position", err);
  }
  const cells = found ? readScratch(pb) : null;
  if (cells === null) return null;
  const x = uncheckedAt(cells, 0);
  const y = uncheckedAt(cells, 1);
  const rotation = uncheckedAt(cells, 2);
  if (out === undefined) return { x, y, rotation };
  out.x = x;
  out.y = y;
  out.rotation = rotation;
  return out;
}

/**
 * Update the linear damping coefficient of a dynamic body at runtime.
 * @param entityId - The entity whose body to update.
 * @param damping  - New damping value ≥ 0. 0 = no damping.
 * @throws {GwenError} `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no rigid body.
 */
export function setLinearDamping(
  st: P2State,
  live: LiveBridge,
  entityId: EntityId,
  damping: number,
): void {
  const pb = live();
  const owned = guard(st, entityId, "setLinearDamping");
  if (owned === undefined) throw noBodyError("setLinearDamping");
  try {
    pb.physics_set_linear_damping(owned, damping);
  } catch (err) {
    failExport(st, "physics_set_linear_damping", err);
  }
}
