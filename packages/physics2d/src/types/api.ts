/**
 * Collision event parsing and Physics2D service API.
 */

import type { EntityId } from "@gwenjs/schema";
import type { CollisionEvent, CollisionEventsBatch, SensorState } from "./events";
import type { LayerSelector } from "@gwenjs/physics-core";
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

export interface QueryFilterOpts {
  layer?: LayerSelector;
  mask?: LayerSelector;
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
  setKinematicPosition(entityId: EntityId, x: number, y: number): void;
  /**
   * Aim a 2D kinematic body at the given world-space position and angle. The body reaches
   * them at the next step. Use {@link teleportBody} for an instant move.
   *
   * @param entityId - Packed entity id.
   * @param x - Target X position in world units.
   * @param y - Target Y position in world units.
   * @param angle - Target orientation in radians.
   * @returns `true` if the body was found.
   */
  setKinematicPositionWithAngle(entityId: EntityId, x: number, y: number, angle: number): boolean;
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
   * @throws {Physics2DStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the entity is not alive.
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
   *
   * @param slots - Uint32Array of entity slot indices.
   * @param vx - Float32Array of X velocity components in world units per second.
   * @param vy - Float32Array of Y velocity components in world units per second.
   * @param dt - Delta time in seconds.
   * @returns Number of bodies updated.
   */
  bulkStepKinematics(slots: Uint32Array, vx: Float32Array, vy: Float32Array, dt: number): number;
  applyImpulse(entityId: EntityId, x: number, y: number): void;
  setLinearVelocity(entityId: EntityId, vx: number, vy: number): void;
  getLinearVelocity(entityId: EntityId): { x: number; y: number } | null;
  getCollisionEventsBatch(opts?: { max?: number; coalesced?: boolean }): CollisionEventsBatch;
  getCollisionContacts(opts?: { max?: number }): ReadonlyArray<ResolvedCollisionContact>;
  queryRadius(x: number, y: number, radius: number, opts?: QueryFilterOpts): EntityId[];
  queryRect(x: number, y: number, hw: number, hh: number, opts?: QueryFilterOpts): EntityId[];
  pointQuery(x: number, y: number, opts?: QueryFilterOpts): EntityId[];
  setLinearDamping(entityId: EntityId, damping: number): void;
  getPosition(entityId: EntityId): { x: number; y: number; rotation: number } | null;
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
  findPath(
    from: { x: number; y: number },
    to: { x: number; y: number },
    opts?: FindPathOptions,
  ): Array<{ x: number; y: number }>;
  loadTilemapPhysicsChunk(
    chunk: TilemapPhysicsChunk,
    x: number,
    y: number,
    opts?: { debugNaive?: boolean },
  ): void;
  unloadTilemapPhysicsChunk(key: string): void;
  patchTilemapPhysicsChunk(
    chunk: TilemapPhysicsChunk,
    x: number,
    y: number,
    opts?: { debugNaive?: boolean },
  ): void;
}

/**
 * @deprecated Legacy type from the standalone Rapier WASM era.
 * Physics2D is now integrated into gwen-core WASM — use `WasmEnginePhysics2D` from `@gwenjs/core` instead.
 */
export interface Physics2DWasmModule {
  Physics2DPlugin: new (
    horizontalGravity: number,
    gravityY: number,
    transformBuf: Uint8Array,
    eventsBuf: Uint8Array,
    maxEntities: number,
  ) => WasmPhysics2DPlugin;
  default?: (init?: unknown) => Promise<void>;
}

/**
 * @deprecated Legacy interface for the standalone Rapier WASM plugin (pre-gwen-core integration).
 * `set_linear_velocity` and `get_linear_velocity` on this interface are never called — the plugin
 * uses `physics_set_linear_velocity` / `physics_get_linear_velocity` on `WasmEnginePhysics2D`.
 */
export interface WasmPhysics2DPlugin {
  add_rigid_body(
    entityIndex: number,
    x: number,
    y: number,
    bodyType: number,
    mass: number,
    gravityScale: number,
    linearDamping: number,
    angularDamping: number,
    vx: number,
    vy: number,
    ccdEnabled?: number,
    additionalSolverIterations?: number,
  ): number;
  add_box_collider(
    bodyHandle: number,
    hw: number,
    hh: number,
    restitution: number,
    friction: number,
    isSensor: number,
    density: number,
    membership: number,
    filter: number,
    colliderId?: number,
    offsetX?: number,
    offsetY?: number,
  ): void;
  add_ball_collider(
    bodyHandle: number,
    radius: number,
    restitution: number,
    friction: number,
    isSensor: number,
    density: number,
    membership: number,
    filter: number,
    colliderId?: number,
    offsetX?: number,
    offsetY?: number,
  ): void;
  remove_rigid_body(entityIndex: number): void;
  set_kinematic_position(entityIndex: number, x: number, y: number): void;
  apply_impulse(entityIndex: number, x: number, y: number): void;
  set_linear_velocity(entityIndex: number, vx: number, vy: number): void;
  get_linear_velocity(entityIndex: number): number[];
  step(delta: number): void;
  get_position(entityIndex: number): number[];
  stats(): string;
  consume_event_metrics?(): number[];
  set_event_coalescing?(enabled: number): void;
  set_quality_preset?(preset: number): void;
  set_global_ccd_enabled?(enabled: number): void;
  bridge_schema_version?(): number;
  get_sensor_state?(entityIndex: number, sensorId: number): number[];
  update_sensor_state?(entityIndex: number, sensorId: number, started: number): void;
  load_tilemap_chunk_body?(
    chunkId: number,
    pseudoEntityIndex: number,
    x: number,
    y: number,
  ): number;
  unload_tilemap_chunk_body?(chunkId: number): void;
  free?(): void;
  physics_set_linear_damping?(slot: number, damping: number): void;
  physics_query_radius?(
    x: number,
    y: number,
    radius: number,
    membership: number,
    filter: number,
  ): number[];
  physics_query_rect?(
    x: number,
    y: number,
    hw: number,
    hh: number,
    membership: number,
    filter: number,
  ): number[];
  physics_point_query?(x: number, y: number, membership: number, filter: number): number[];
}
