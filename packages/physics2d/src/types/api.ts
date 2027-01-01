/**
 * Collision event parsing and Physics2D service API.
 */

import type { Vec2 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type { CollisionEvent, CollisionEventsBatch, SensorState } from "./events";
import type { GroupSelector, PhysicsGroup } from "@gwenjs/physics-core";
import type { BodyKind, ColliderOptions } from "./bodies";
import type { TilemapPhysicsChunk, ResolvedCollisionContact } from "./tilemap";
import { PHYSICS2D_EVENTS_RING_FORMAT_VERSION } from "./tilemap";

const EVENT_HEADER_BYTES = 8;
const EVENT_STRIDE = 19;
const LEGACY_EVENT_STRIDE = 11;
const COLLIDER_ID_ABSENT = 0xffffffff;

export function readCollisionEventsFromBuffer(bufOrView: ArrayBuffer | DataView): CollisionEvent[] {
  void PHYSICS2D_EVENTS_RING_FORMAT_VERSION;
  const view = bufOrView instanceof DataView ? bufOrView : new DataView(bufOrView);
  const writeHead = view.getUint32(0, true);
  const readHead = view.getUint32(4, true);
  const payloadBytes = view.byteLength - EVENT_HEADER_BYTES;
  const stride = payloadBytes % EVENT_STRIDE === 0 ? EVENT_STRIDE : LEGACY_EVENT_STRIDE;
  const capacity = Math.floor(payloadBytes / stride);

  if (capacity <= 0 || writeHead === readHead) return [];

  const events: CollisionEvent[] = [];
  let idx = readHead;

  while (idx !== writeHead) {
    const offset = EVENT_HEADER_BYTES + idx * stride;
    if (stride === EVENT_STRIDE) {
      const rawA = view.getUint32(offset + 10, true);
      const rawB = view.getUint32(offset + 14, true);
      const flags = view.getUint8(offset + 18);
      events.push({
        ...(rawA === COLLIDER_ID_ABSENT ? {} : { aColliderId: rawA }),
        ...(rawB === COLLIDER_ID_ABSENT ? {} : { bColliderId: rawB }),
        started: (flags & 1) === 1,
      });
    } else {
      const flags = view.getUint8(offset + 10);
      events.push({ started: (flags & 1) === 1 });
    }
    idx = (idx + 1) % capacity;
  }

  view.setUint32(4, writeHead, true);
  return events;
}

/**
 * Pose of a 2D body: position in world units, rotation in radians.
 * `Physics2DAPI.getPosition` fills one the caller passes, so a frame loop can reuse it.
 */
export interface Physics2DPose {
  x: number;
  y: number;
  rotation: number;
}

/**
 * Linear velocity of a 2D body, in world units per second.
 * `Physics2DAPI.getLinearVelocity` fills one the caller passes, so a frame loop can reuse it.
 */
export interface Physics2DVelocity {
  x: number;
  y: number;
}

export interface QueryFilterOpts {
  /**
   * The groups the query sees: a group of `defineCollisions` or a list of them. `[]` is none. A
   * collider with no `group` is in every group: a query that names a group sees it.
   * @default every collider
   */
  groups?: GroupSelector | undefined;
}

/** Options of `Physics2DAPI.findPath`. */
export interface FindPathOptions {
  /**
   * Width of one grid cell, in world units. The grid is anchored at the origin: a point
   * goes to the cell `round(coord / cellSize)` (ties away from zero) and each node is
   * returned at `cell * cellSize`. The bounds are counted in cells: at most 255 cells of
   * Manhattan distance (256 nodes) and 16777215 cells of coordinate. For a grid aligned
   * on tiles that span `[0, cellSize)`, subtract half a cell from `from` and `to` before
   * the call, then add half a cell to each returned node.
   * The value is read as an f32 (`Math.fround`). A value that is not finite or not above
   * 0, or that rounds to 0 or to Infinity as an f32, throws
   * `PHYSICS2D:INVALID_PATH_REQUEST`.
   * @default pixelsPerMeter of the world
   */
  readonly cellSize?: number;
}

/** Options of `Physics2DAPI.addRigidBody`. */
interface RigidBodyOptions {
  mass?: number;
  gravityScale?: number;
  linearDamping?: number;
  angularDamping?: number;
  initialVelocity?: { vx: number; vy: number };
  ccdEnabled?: boolean;
  additionalSolverIterations?: number;
  /**
   * Lock rotation. `true` calls `physics_set_fixed_rotation` after the body is created.
   * @default false
   */
  fixedRotation?: boolean;
}

export interface Physics2DAPI {
  /**
   * World units per metre of this world. Read-only. Set it with the `pixelsPerMeter`
   * option of `Physics2DPlugin`. Every length of this API is in world units.
   */
  readonly pixelsPerMeter: number;
  /**
   * Whether the `debug` option of `Physics2DPlugin` is on.
   *
   * @returns The `debug` option of the plugin.
   */
  isDebugEnabled(): boolean;
  /**
   * Add a rigid body to an entity.
   *
   * With `x` and `y` the body starts there, in world units, and its transform node follows it.
   * Without them (the overload below) the body starts at the pose of the entity's transform. Give
   * both coordinates or none: a call with one is a compile error.
   *
   * @param entityId - Packed entity id.
   * @param type - Body kind.
   * @param x - Start X position in world units.
   * @param y - Start Y position in world units.
   * @param opts - Body options.
   * @returns The body handle.
   */
  addRigidBody(
    entityId: EntityId,
    type: BodyKind,
    x: number,
    y: number,
    opts?: RigidBodyOptions,
  ): number;
  /**
   * Add a rigid body that starts at the pose of the entity's transform. A transform placed
   * after the call (`placeActor({ at })`) counts: the pose is read at the first step.
   *
   * @param entityId - Packed entity id.
   * @param type - Body kind.
   * @param x - Leave out: the pose comes from the transform.
   * @param y - Leave out: the pose comes from the transform.
   * @param opts - Body options.
   * @returns The body handle.
   */
  addRigidBody(
    entityId: EntityId,
    type: BodyKind,
    x?: undefined,
    y?: undefined,
    opts?: RigidBodyOptions,
  ): number;
  addBoxCollider(entityId: EntityId, hw: number, hh: number, opts?: ColliderOptions): void;
  addBallCollider(entityId: EntityId, radius: number, opts?: ColliderOptions): void;
  removeBody(entityId: EntityId): void;
  /**
   * `true` when the entity owns a body in this world. `false` for a live entity with no body,
   * for a dead entity, and for a tilemap chunk id. Never throws for a dead entity. Use it to
   * avoid `PHYSICS2D:BODY_NOT_FOUND`.
   *
   * @param entityId - Packed entity id.
   * @returns `true` when the entity owns a body in this world.
   */
  hasBody(entityId: EntityId): boolean;
  /**
   * The kind of the body the entity owns in this world. A 2D body keeps the kind it was added
   * with.
   *
   * @param entityId - Packed entity id.
   * @returns `"fixed"`, `"dynamic"` or `"kinematic"`, or `undefined` for a live entity with no
   * body.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   */
  getBodyKind(entityId: EntityId): BodyKind | undefined;
  /**
   * Aim a 2D kinematic body at the given world-space position. The body reaches it at the next
   * step. Use {@link teleportBody} for an instant move.
   *
   * @param entityId - Packed entity id.
   * @param x - Target X position in world units.
   * @param y - Target Y position in world units.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   * @throws {GwenError} `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no rigid body.
   * @throws {GwenError} `PHYSICS2D:BODY_NOT_KINEMATIC` when the body is fixed or dynamic. The
   * body stays where it is.
   */
  setKinematicPosition(entityId: EntityId, x: number, y: number): void;
  /**
   * Aim a 2D kinematic body at the given world-space position and angle. The body reaches
   * them at the next step. Use {@link teleportBody} for an instant move.
   *
   * @param entityId - Packed entity id.
   * @param x - Target X position in world units.
   * @param y - Target Y position in world units.
   * @param angle - Target orientation in radians.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   * @throws {GwenError} `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no rigid body.
   * @throws {GwenError} `PHYSICS2D:BODY_NOT_KINEMATIC` when the body is fixed or dynamic. The
   * body stays where it is.
   */
  setKinematicPositionWithAngle(entityId: EntityId, x: number, y: number, angle: number): void;
  /**
   * Move a body to a world-space position at once. The body and its transform are there when
   * the call returns. The collider and the scene queries follow at the next step. Rotation and
   * velocity are kept, and the transform history is marked so a renderer does not interpolate
   * across the jump. A call before the first step sets the start pose. On a kinematic body, an
   * aim set earlier in the frame is dropped.
   *
   * Works on fixed, dynamic and kinematic bodies. Use it instead of writing the transform of a
   * dynamic or kinematic body, which the next step overwrites.
   *
   * @param entityId - Packed entity id.
   * @param x - Target X position in world units, finite and within ±1e7.
   * @param y - Target Y position in world units, finite and within ±1e7.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   * @throws {GwenError} `PHYSICS2D:BODY_NOT_FOUND` when the entity has no rigid body. A live
   * entity with no body wins over a bad position: the position is checked by the world, after.
   * @throws {GwenWasmError} `PHYSICS2D:INVALID_POSITION` when `x` or `y` is not finite or is
   * outside ±1e7. The body stays where it is.
   */
  teleportBody(entityId: EntityId, x: number, y: number): void;
  /**
   * Integrate N kinematic body positions in one WASM call.
   *
   * Each body `i` is moved by `(vx[i], vy[i]) * dt`. Preserves current angle.
   * A slot with no body, and a body that is fixed or dynamic, is skipped and left untouched.
   *
   * @param slots - Uint32Array of entity slot indices.
   * @param vx - Float32Array of X velocity components in world units per second.
   * @param vy - Float32Array of Y velocity components in world units per second.
   * @param dt - Delta time in seconds.
   * @returns Number of kinematic bodies aimed.
   */
  bulkStepKinematics(slots: Uint32Array, vx: Float32Array, vy: Float32Array, dt: number): number;
  /**
   * Apply an instantaneous linear impulse to the body of an entity.
   *
   * @param entityId - Packed entity id.
   * @param x - Impulse X component.
   * @param y - Impulse Y component.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   * @throws {GwenError} `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no rigid body. The
   * value itself is not checked.
   */
  applyImpulse(entityId: EntityId, x: number, y: number): void;
  /**
   * Override the linear velocity of the body of an entity.
   *
   * @param entityId - Packed entity id.
   * @param vx - X velocity in world units per second.
   * @param vy - Y velocity in world units per second.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   * @throws {GwenError} `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no rigid body. The
   * value itself is not checked.
   */
  setLinearVelocity(entityId: EntityId, vx: number, vy: number): void;
  /**
   * Read the linear velocity of the body of an entity.
   *
   * @param entityId - Packed entity id.
   * @param out - Filled and returned when given: the read allocates nothing. Without it, each
   * call returns a new object that nothing else holds.
   * @returns The velocity, or `null` when a live entity has no rigid body. `out` is then left
   * as it was.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   */
  getLinearVelocity(entityId: EntityId, out?: Physics2DVelocity): Physics2DVelocity | null;
  /**
   * Read the contact events of the current frame.
   *
   * @param opts - `max` limits the number of events. `coalesced` changes nothing: the events are
   * merged at the physics step, by the `coalesceEvents` option of the plugin, and a read cannot
   * undo it.
   */
  getCollisionEventsBatch(opts?: { max?: number; coalesced?: boolean }): CollisionEventsBatch;
  getCollisionContacts(opts?: { max?: number }): ReadonlyArray<ResolvedCollisionContact>;
  queryRadius(x: number, y: number, radius: number, opts?: QueryFilterOpts): EntityId[];
  queryRect(x: number, y: number, hw: number, hh: number, opts?: QueryFilterOpts): EntityId[];
  pointQuery(x: number, y: number, opts?: QueryFilterOpts): EntityId[];
  /**
   * Update the linear damping coefficient of the body of an entity at runtime.
   *
   * @param entityId - Packed entity id.
   * @param damping - New damping value ≥ 0. 0 = no damping.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   * @throws {GwenError} `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no rigid body. The
   * value itself is not checked.
   */
  setLinearDamping(entityId: EntityId, damping: number): void;
  /**
   * Read the pose of the body of an entity. Before the body's first step, it is the start pose
   * the body takes from its transform.
   *
   * @param entityId - Packed entity id.
   * @param out - Filled and returned when given: the read allocates nothing. Without it, each
   * call returns a new object that nothing else holds. The implementation does not keep `out`
   * after it returns.
   * @returns The pose, or `null` when a live entity has no rigid body. `out` is then left as it
   * was.
   * @throws {PhysicsStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
   */
  getPosition(entityId: EntityId, out?: Physics2DPose): Physics2DPose | null;
  getSensorState(entityId: EntityId, sensorId: number): SensorState;
  updateSensorState(entityId: EntityId, sensorId: number, started: boolean): void;
  /**
   * Find a 4-connected grid path from `from` to `to`, in world units.
   *
   * @param opts - Grid options. The cell size defaults to `pixelsPerMeter`.
   * @returns The nodes, at multiples of the cell size.
   * @throws `PHYSICS2D:INVALID_PATH_REQUEST` when the cell size or a coordinate is not
   * valid, or the request is past the bounds of {@link FindPathOptions.cellSize}.
   */
  findPath(from: Vec2, to: Vec2, opts?: FindPathOptions): Vec2[];
  /**
   * Load the colliders of a chunk at a world position. A chunk already loaded with the same
   * checksum stays as it is: unload it first to change its `group`. A chunk is known by its
   * `key` alone: give each map loaded by hand a `name`, or they replace each other. A dev build
   * warns `PHYSICS2D:TILEMAP_KEY_SHARED` once per world for a loaded key at another `x` or `y`.
   *
   * @param opts.group - The group of every collider of the chunk that has none of its own.
   */
  loadTilemapPhysicsChunk(
    chunk: TilemapPhysicsChunk,
    x: number,
    y: number,
    opts?: { debugNaive?: boolean; group?: PhysicsGroup },
  ): void;
  unloadTilemapPhysicsChunk(key: string): void;
  patchTilemapPhysicsChunk(
    chunk: TilemapPhysicsChunk,
    x: number,
    y: number,
    opts?: { debugNaive?: boolean; group?: PhysicsGroup },
  ): void;
}
