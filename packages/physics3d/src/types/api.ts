import type { Quat, Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type { GroupSelector } from "@gwenjs/physics-core";

import type {
  BodyKind,
  Physics3DBodyHandle,
  Physics3DBodyState,
  Physics3DBodySnapshot,
  Physics3DBodyOptions,
  Physics3DColliderOptions,
  CollisionContact,
  SensorState,
} from "./index";
import type { BulkStaticBoxesOptions, BulkStaticBoxesResult } from "./bulk";
import type { CompoundColliderOptions3D, CompoundColliderHandle3D } from "./colliders";
import type {
  FixedJointOpts,
  RevoluteJointOpts,
  PrismaticJointOpts,
  BallJointOpts,
  SpringJointOpts,
  JointHandle3D,
  JointId,
  RayHit,
  ShapeHit,
  PointProjection,
  Pathfinding3DOptions,
  PathWaypoint3D,
  CharacterControllerOpts,
  CharacterControllerHandle,
  RaycastOpts,
  RaycastHandle,
  ShapeCastOpts,
  ShapeCastHandle,
  OverlapOpts,
  OverlapHandle,
} from "./joints";
import type { Physics3DColliderShape } from "./colliders";

// ─── Service API ───────────────────────────────────────────────────────────────

/**
 * Service exposed via `engine.inject('physics3d')` after plugin initialization.
 *
 * @example
 * ```ts
 * const physics3d = engine.inject('physics3d');
 * physics3d.createBody(entityId, { kind: 'dynamic' });
 * physics3d.addCollider(entityId, { shape: { type: 'box', halfX: 0.5, halfY: 0.5, halfZ: 0.5 } });
 * ```
 */
export interface Physics3DAPI {
  /**
   * Returns `true` when the plugin has successfully initialized.
   *
   * @returns `true` after `setup()` completes; `false` before init or after `teardown()`.
   *
   * @example
   * ```ts
   * if (!physics3d.isReady()) throw new Error('Physics not ready');
   * ```
   *
   * @since 1.0.0
   */
  isReady(): boolean;

  /**
   * Returns the active WASM core variant this plugin is running against.
   *
   * - `'physics3d'` — Full Rapier3D WASM backend.
   * - `'light'` / `'physics2d'` — TypeScript fallback simulation.
   *
   * @returns The active variant string.
   *
   * @since 1.0.0
   */
  variant(): "light" | "physics2d" | "physics3d";

  /**
   * Manually advance the physics simulation by `deltaSeconds`.
   *
   * In **WASM mode** this delegates to Rapier3D's solver.
   * In **fallback mode** this runs the TypeScript integration step
   * (gravity, damping, position, quaternion rotation).
   *
   * @param deltaSeconds - Time to simulate in seconds. Must be positive.
   * @throws {GwenError} when called before plugin initialization.
   *
   * @since 1.0.0
   */
  step(deltaSeconds: number): void;

  /**
   * Create or replace a rigid body for an entity.
   *
   * Any colliders declared in `options.colliders` are attached immediately
   * after body creation. In **fallback mode** the body participates in
   * AABB collision detection each frame.
   *
   * @param entityId - Target entity identifier.
   * @param options  - Body creation options.
   * @returns The opaque body handle for the newly created body.
   *
   * @since 1.0.0
   */
  createBody(entityId: EntityId, options?: Physics3DBodyOptions): Physics3DBodyHandle;

  /**
   * Remove the rigid body (and all attached colliders) for an entity.
   *
   * @param entityId - Target entity identifier.
   * @returns `true` when a body was found and removed; `false` when none existed.
   *
   * @since 1.0.0
   */
  removeBody(entityId: EntityId): boolean;

  /**
   * Returns `true` if a body is currently registered for the entity.
   *
   * @param entityId - Target entity identifier.
   * @returns `true` when a body handle exists for the entity.
   *
   * @since 1.0.0
   */
  hasBody(entityId: EntityId): boolean;

  /**
   * Read the current body kind for an entity.
   *
   * @param entityId - Target entity identifier.
   * @returns The body kind, or `undefined` if no body is registered.
   *
   * @since 1.0.0
   */
  getBodyKind(entityId: EntityId): BodyKind | undefined;

  /**
   * Update the body kind at runtime.
   *
   * Switching from `'fixed'` to `'dynamic'` re-enables gravity and integration.
   *
   * @param entityId - Target entity identifier.
   * @param kind     - New body kind.
   * @returns `true` when the update succeeded; `false` when no body exists.
   *
   * @since 1.0.0
   */
  setBodyKind(entityId: EntityId, kind: BodyKind): boolean;

  /**
   * Read a full snapshot of a body's simulation state.
   *
   * In **WASM mode** reads from Rapier3D's internal state.
   * In **fallback mode** returns a deep clone of the TypeScript state object.
   *
   * @param entityId - Target entity identifier.
   * @returns The body state snapshot, or `undefined` when no body is registered.
   *
   * @example
   * ```ts
   * const state = physics3d.getBodyState(entityId);
   * if (state) transform.position.copy(state.position);
   * ```
   *
   * @since 1.0.0
   */
  getBodyState(entityId: EntityId): Physics3DBodyState | undefined;

  /** Partially update a body's simulation state. */
  setBodyState(
    entityId: EntityId,
    patch: Partial<{
      position: Partial<Vec3>;
      rotation: Partial<Quat>;
      linearVelocity: Partial<Vec3>;
      angularVelocity: Partial<Vec3>;
    }>,
  ): boolean;

  /**
   * Apply a linear impulse to a body in N·s. Velocity change = `impulse / mass`.
   *
   * In **fallback mode** directly modifies linear velocity: `v += impulse / mass`.
   *
   * @param entityId - Target entity identifier.
   * @param impulse  - Impulse vector in N·s. Missing components default to `0`.
   * @returns `true` when applied; `false` when no body is registered.
   *
   * @example
   * ```ts
   * physics3d.applyImpulse(entityId, { x: 0, y: 500, z: 0 }); // jump
   * ```
   *
   * @since 1.0.0
   */
  applyImpulse(entityId: EntityId, impulse: Partial<Vec3>): boolean;

  /**
   * Apply an angular impulse to a body in N·m·s.
   *
   * In **fallback mode** directly modifies angular velocity: `ω += impulse / mass`.
   *
   * @param entityId - Target entity identifier.
   * @param impulse  - Angular impulse in N·m·s. Missing components default to `0`.
   * @returns `true` when applied; `false` when no body is registered.
   *
   * @since 1.0.0
   */
  applyAngularImpulse(entityId: EntityId, impulse: Partial<Vec3>): boolean;

  /**
   * Apply a torque to a body in N·m, for one physics step.
   *
   * A frame runs zero, one or several steps: to hold a turn, call the `applyTorque` of the
   * `useDynamicBody` handle in `onUpdate`.
   *
   * In **WASM mode** it does what {@link addTorque} does: the next step with a delta above zero
   * uses the torque, once. A sleeping body wakes and a disabled body takes none.
   * In **fallback mode** directly increments angular velocity by `torque / mass`.
   * Has no effect on `'fixed'` bodies.
   *
   * @param entityId - Target entity identifier.
   * @param torque   - Torque vector in N·m. Missing components default to `0`.
   * @returns `true` for a dynamic or a kinematic body (a kinematic one does not turn);
   *   `false` when no body exists or the body is fixed.
   *
   * @example
   * ```ts
   * physics3d.applyTorque(entityId, { y: 10 }); // spin around Y axis
   * ```
   *
   * @since 1.0.0
   */
  applyTorque(entityId: EntityId, torque: Partial<Vec3>): boolean;

  /**
   * Read the current linear velocity of a body in m/s.
   *
   * @param entityId - Target entity identifier.
   * @returns The linear velocity vector, or `undefined` when no body exists.
   *
   * @since 1.0.0
   */
  getLinearVelocity(entityId: EntityId): Vec3 | undefined;

  /**
   * Set the linear velocity of a body in m/s. Missing components preserve the current value.
   *
   * @param entityId - Target entity identifier.
   * @param velocity - New linear velocity. Missing components are unchanged.
   * @returns `true` when applied; `false` when no body is registered.
   *
   * @since 1.0.0
   */
  setLinearVelocity(entityId: EntityId, velocity: Partial<Vec3>): boolean;

  /**
   * Read the current angular velocity of a body in rad/s.
   *
   * @param entityId - Target entity identifier.
   * @returns The angular velocity vector, or `undefined` when no body exists.
   *
   * @since 1.0.0
   */
  getAngularVelocity(entityId: EntityId): Vec3 | undefined;

  /**
   * Override the angular velocity of a body directly in rad/s.
   * Missing components preserve the current value.
   *
   * @param entityId - Target entity identifier.
   * @param velocity - New angular velocity. Missing components are unchanged.
   * @returns `true` when applied; `false` when no body is registered.
   *
   * @example
   * ```ts
   * physics3d.setAngularVelocity(entityId, { y: Math.PI * 2 });
   * ```
   *
   * @since 1.0.0
   */
  setAngularVelocity(entityId: EntityId, velocity: Partial<Vec3>): boolean;

  /**
   * Aim a kinematic body at a world-space position and optional rotation. The body reaches the
   * target at the next step.
   *
   * @param entityId - Target entity.
   * @param position - Target world-space position.
   * @param rotation - Optional target rotation. Identity quaternion is used when omitted.
   * @returns `true` when applied; `false` when the entity has no body.
   * @throws {PhysicsStaleEntityError} `PHYSICS3D:STALE_ENTITY` when the entity is not alive.
   * @throws {Physics3DBodyNotKinematicError} `PHYSICS3D:BODY_NOT_KINEMATIC` when the body is fixed
   * or dynamic. The body stays where it is.
   */
  setKinematicPosition(entityId: EntityId, position: Vec3, rotation?: Quat): boolean;

  /**
   * Integrate N kinematic body positions in one WASM call.
   *
   * Each body `i` is moved by `(vx[i], vy[i], vz[i]) * dt`.
   * Orientation is preserved. All arrays must be the same length.
   *
   * @param slots - Entity slot indices.
   * @param vx - X velocity components in m/s.
   * @param vy - Y velocity components in m/s.
   * @param vz - Z velocity components in m/s.
   * @param dt - Delta time in seconds.
   * @returns Number of bodies updated.
   * @throws {GwenWasmError} `PHYSICS3D:BUFFER_LENGTH_MISMATCH` when an array length differs. No body moves.
   */
  bulkStepKinematics(
    slots: Uint32Array,
    vx: Float32Array,
    vy: Float32Array,
    vz: Float32Array,
    dt: number,
  ): number;

  /**
   * Integrate N kinematic body orientations in one WASM call.
   *
   * Applies first-order quaternion integration using the supplied angular
   * velocities `(wx[i], wy[i], wz[i])`. Position is preserved.
   *
   * @param slots - Entity slot indices.
   * @param wx - Angular velocity X in rad/s.
   * @param wy - Angular velocity Y in rad/s.
   * @param wz - Angular velocity Z in rad/s.
   * @param dt - Delta time in seconds.
   * @returns Number of bodies updated.
   */
  bulkStepKinematicRotations(
    slots: Uint32Array,
    wx: Float32Array,
    wy: Float32Array,
    wz: Float32Array,
    dt: number,
  ): number;

  /**
   * Attach a collider to an existing body.
   *
   * In **fallback mode** the collider is stored in the local collider registry
   * and participates in AABB collision detection each frame.
   * In **WASM mode** the collider is forwarded to the Rapier3D physics world.
   *
   * @param entityId - Target entity identifier.
   * @param options  - Collider shape, material, sensor flag, and layer configuration.
   * @returns `true` when added; `false` when no body is registered for the entity.
   *
   * @since 1.0.0
   */
  addCollider(entityId: EntityId, options: Physics3DColliderOptions): boolean;

  /**
   * Remove a collider by its stable `colliderId`.
   *
   * @returns `false` if the entity has no body or the registry holds no collider with this id
   *   (the call never reaches Rust then, so a second removal is a no-op).
   * @throws {GwenWasmError} `PHYSICS3D:COLLIDER_NOT_FOUND` when the registry holds the id but
   *   Rust does not (a registry and WASM desync). The registry is left as it was.
   */
  removeCollider(entityId: EntityId, colliderId: number): boolean;

  /**
   * Rebuild an existing mesh collider with new geometry.
   *
   * Removes the old trimesh collider identified by `colliderId` and inserts a
   * fresh one built from `vertices` and `indices`. The entity stays in the
   * simulation — only the collider shape changes.
   *
   * @param entityId   - Target entity.
   * @param colliderId - Stable collider ID originally returned by {@link useMeshCollider}.
   * @param vertices   - New flat vertex buffer `[x0,y0,z0, ...]`.
   * @param indices    - New flat index buffer `[a0,b0,c0, ...]`.
   * @param options    - Collider options of the new collider. They replace the options of the
   *   previous one: an omitted field takes its default, it does not keep its previous value.
   *   Defaults: `friction` and `restitution` from the `default` material preset (`0.5` and `0`)
   *   or from `material` when given, `isSensor` `false`, `layer` and `mask` `0xFFFFFFFF`
   *   (every layer), `offsetX`, `offsetY` and `offsetZ` `0`. A `group` wins over `layer` and `mask`.
   * @returns `true` on success; `false` if the entity has no body.
   * @throws {GwenWasmError} A typed error when Rust rejects the rebuild. The registry geometry is
   *   left as it was.
   * @throws {TypeError} Naming `physics3d_rebuild_mesh_collider` when the bridge lacks it.
   * @throws {GwenError} `PHYSICS3D:UNKNOWN_MATERIAL` when `material` is not a known preset, and
   *   `PHYSICS3D:UNKNOWN_LAYER` when `layer` or `mask` names an undeclared layer.
   */
  rebuildMeshCollider(
    entityId: EntityId,
    colliderId: number,
    vertices: Float32Array,
    indices: Uint32Array,
    options?: Pick<
      Physics3DColliderOptions,
      | "isSensor"
      | "friction"
      | "restitution"
      | "material"
      | "layer"
      | "mask"
      | "group"
      | "offsetX"
      | "offsetY"
      | "offsetZ"
    >,
  ): boolean;

  /**
   * Retrieve the async BVH load state of a collider whose BVH is loaded asynchronously
   * (a `__bvhUrl`, or a mesh built in the BVH worker). Returns `null` when the mesh was
   * built on the main thread.
   *
   * @param colliderId - The stable numeric collider id assigned at creation time.
   * @returns Load state object, or `null` when the mesh was built on the main thread.
   *
   * @internal Not part of the public API. No composable reads it.
   */
  _getBvhLoadState(colliderId: number): { ready: Promise<void>; abort(): void } | null;

  /**
   * Spawn N static box rigid bodies in a single operation.
   *
   * In **WASM mode** this makes a single Rust call via `physics3d_bulk_spawn_static_boxes`,
   * amortising the per-body overhead for large static geometry (e.g. level platforms).
   * In **fallback mode** this loops and calls `createBody` N times.
   *
   * Entity IDs are allocated internally via `engine.createEntity()`.
   *
   * @param options - Position buffer, half-extents, and optional material/layer overrides.
   * @returns Packed entity IDs and count of created bodies.
   * @throws {GwenError} `PHYSICS3D:NOT_INITIALIZED` when at least one box is requested while the plugin has no engine (after teardown).
   *
   * @example
   * ```ts
   * const { entityIds } = physics3d.bulkSpawnStaticBoxes({
   *   positions: new Float32Array([0,0,0, 5,0,0, 10,0,0]),
   *   halfExtents: new Float32Array([0.5, 0.5, 0.5]),
   * });
   * ```
   *
   * @since 1.1.0
   */
  bulkSpawnStaticBoxes(options: BulkStaticBoxesOptions): BulkStaticBoxesResult;

  /**
   * Attach multiple primitive colliders to one body in a single batch call.
   *
   * Uses `physics3d_add_compound_collider` in WASM mode (one round-trip) and
   * falls back to individual `addCollider` calls in local-simulation mode.
   *
   * @param entityId - The entity that owns the rigid body.
   * @param options  - Shapes, shared layer membership, and collision filter.
   * @returns A {@link CompoundColliderHandle3D} on success, or `null` when the
   *          entity has no registered body.
   *
   * @since 1.0.0
   */
  addCompoundCollider(
    entityId: EntityId,
    options: CompoundColliderOptions3D,
  ): CompoundColliderHandle3D | null;

  /**
   * Read the sensor contact state for `(entityId, sensorId)`.
   *
   * Returns `{ contactCount: 0, isActive: false }` when the sensor was never
   * registered or has not received any events yet.
   */
  getSensorState(entityId: EntityId, sensorId: number): SensorState;

  /**
   * Manually update the sensor contact state.
   *
   * Intended for test helpers and advanced gameplay logic.
   */
  updateSensorState(entityId: EntityId, sensorId: number, isActive: boolean, count: number): void;

  /**
   * Return all collision contacts resolved for the current frame.
   *
   * Pass `{ max }` to cap the number of returned contacts — useful when only
   * the first N contacts matter and you want to avoid allocating a larger array.
   * When `max` is omitted, all contacts for the frame are returned.
   *
   * The returned array is read-only and ephemeral — do not retain across frames.
   *
   * @param opts.max - Maximum number of contacts to return. @default undefined (all)
   */
  getCollisionContacts(opts?: { max?: number }): ReadonlyArray<CollisionContact>;

  /**
   * Return lightweight metrics for the last processed frame.
   *
   * `eventCount` is the number of raw collision events read from the WASM ring
   * buffer this frame (0 in local-simulation mode). Useful for debugging
   * high-collision scenes or detecting buffer saturation.
   */
  getCollisionEventMetrics(): { eventCount: number };

  /**
   * Return a compact read-only snapshot for one entity body.
   *
   * All fields are `null` when the body is not registered.
   */
  getBodySnapshot(entityId: EntityId): Physics3DBodySnapshot | undefined;

  /**
   * Return the total number of currently registered body handles.
   *
   * @returns Count of registered bodies across all entity slots.
   *
   * @since 1.0.0
   */
  getBodyCount(): number;

  /**
   * Returns `true` when debug logging is enabled for this plugin instance.
   *
   * @returns The resolved `debug` config value.
   *
   * @since 1.0.0
   */
  isDebugEnabled(): boolean;

  // ─── RFC-08: Joints ──────────────────────────────────────────────────────────

  /**
   * Create a **fixed (weld)** joint that locks two bodies together with no
   * relative movement.
   *
   * In local-simulation mode returns a no-op dummy handle.
   * A missing owner body returns the dummy handle and logs a warning (TypeScript check, before
   * any WASM call). A rejection from Rust throws `GwenWasmError` (`PHYSICS3D:BODY_NOT_FOUND`
   * or `PHYSICS3D:INVALID_JOINT`) instead of returning a dummy handle.
   *
   * @param opts - Joint options including the two body identifiers and optional anchors.
   * @returns An opaque joint handle. Pass it to `removeJoint` to destroy the joint.
   */
  addFixedJoint(opts: FixedJointOpts): JointHandle3D;

  /**
   * Create a **revolute (hinge)** joint that allows rotation around a single axis.
   *
   * @param opts - Joint options; includes optional axis and angular limits.
   * @returns An opaque joint handle.
   */
  addRevoluteJoint(opts: RevoluteJointOpts): JointHandle3D;

  /**
   * Create a **prismatic (slider)** joint that allows translation along one axis.
   *
   * @param opts - Joint options; includes optional slide axis and linear limits.
   * @returns An opaque joint handle.
   */
  addPrismaticJoint(opts: PrismaticJointOpts): JointHandle3D;

  /**
   * Create a **ball (spherical)** joint that allows unrestricted rotation.
   *
   * @param opts - Joint options including the two body identifiers and optional anchors.
   * @returns An opaque joint handle.
   */
  addBallJoint(opts: BallJointOpts): JointHandle3D;

  /**
   * Create a **spring** joint connecting two bodies with configurable stiffness
   * and damping.
   *
   * @param opts - Joint options including rest length, stiffness, and damping.
   * @returns An opaque joint handle.
   */
  addSpringJoint(opts: SpringJointOpts): JointHandle3D;

  /**
   * Destroy a previously created joint.
   *
   * No-op in local-simulation mode. Idempotent: a joint that is already gone (removed, or
   * destroyed with one of its bodies) is not an error.
   *
   * @param id - The joint handle returned by one of the `addXxxJoint` methods.
   */
  removeJoint(id: JointId): void;

  /**
   * Set a motor target velocity. A motor is for `revolute` and `prismatic` joints.
   *
   * A speed of 0 holds only a slider whose axis goes through the centre of its load.
   * A motor that pushes keeps its bodies awake. No-op in local-simulation mode.
   *
   * @param id       - Joint handle.
   * @param velocity - Target speed: rad/s (revolute) or m/s (prismatic).
   * @param maxForce - Maximum torque or force, in N·m (revolute) or N (prismatic). It is
   *   a real maximum: it must beat the weight of the load. A negative value counts as 0.
   */
  setJointMotorVelocity(id: JointId, velocity: number, maxForce: number): void;

  /**
   * Set a motor target position. A motor is for `revolute` and `prismatic` joints.
   *
   * A stiffness and a damping of 0 and 0 brake a hinge and do not push a slider.
   * A motor that pushes keeps its bodies awake. No-op in local-simulation mode.
   *
   * @param id        - Joint handle.
   * @param target    - Target in radians (revolute) or metres (prismatic). A hinge takes
   *   a target from -PI to PI.
   * @param stiffness - Pull toward the target (1/s²). It does not depend on the mass.
   * @param damping   - Brake on the speed (1/s). It does not depend on the mass.
   */
  setJointMotorPosition(id: JointId, target: number, stiffness: number, damping: number): void;

  /**
   * Enable or disable a joint without destroying it.
   *
   * No-op in local-simulation mode.
   *
   * @param id      - Joint handle.
   * @param enabled - `true` to enable; `false` to disable.
   */
  setJointEnabled(id: JointId, enabled: boolean): void;

  // ─── RFC-09: Continuous forces ────────────────────────────────────────────────

  /**
   * Apply a linear force to a body in N, for one physics step.
   *
   * Calls before one step add up. A frame runs zero, one or several steps: to hold a push, call
   * the `applyForce` of the `useDynamicBody` handle in `onUpdate`.
   *
   * In WASM mode the next step with a delta above zero uses the force, once. A sleeping body
   * wakes and a disabled body takes none.
   * In local mode accumulates the force internally and applies it next step.
   *
   * @param entityId - Target entity.
   * @param force    - Force vector in N. Missing components default to `0`.
   */
  addForce(entityId: EntityId, force: Partial<Vec3>): void;

  /**
   * Apply a torque to a body in N·m, for one physics step.
   *
   * Calls before one step add up. A frame runs zero, one or several steps: to hold a turn, call
   * the `applyTorque` of the `useDynamicBody` handle in `onUpdate`.
   *
   * In WASM mode the next step with a delta above zero uses the torque, once. A sleeping body
   * wakes and a disabled body takes none.
   *
   * @param entityId - Target entity.
   * @param torque   - Torque vector in N·m. Missing components default to `0`.
   */
  addTorque(entityId: EntityId, torque: Partial<Vec3>): void;

  /**
   * Apply a force at a specific world-space point, generating both a linear
   * force and a torque around the centre of mass, for one physics step.
   *
   * Calls before one step add up. A frame runs zero, one or several steps: to hold a push, call
   * `applyForce` and `applyTorque` of the `useDynamicBody` handle in `onUpdate`.
   *
   * In WASM mode the next step with a delta above zero uses both, once. A sleeping body wakes and
   * a disabled body takes none.
   * In local mode approximated as a centre-of-mass force (no torque contribution).
   *
   * @param entityId - Target entity.
   * @param force    - Force vector in N.
   * @param point    - World-space application point.
   */
  addForceAtPoint(entityId: EntityId, force: Partial<Vec3>, point: Partial<Vec3>): void;

  /**
   * Override the per-body gravity scale multiplier.
   *
   * `0` disables gravity; `1` is normal; negative values invert it.
   *
   * @param entityId - Target entity.
   * @param scale    - New gravity scale.
   */
  setGravityScale(entityId: EntityId, scale: number): void;

  /**
   * Read the current gravity scale for a body.
   *
   * @param entityId - Target entity.
   * @returns Current gravity scale, or `1.0` when not set.
   */
  getGravityScale(entityId: EntityId): number;

  /**
   * Lock translation degrees of freedom on a body.
   *
   * In WASM mode delegates to Rapier's axis-lock API.
   * In local mode stores the lock state for use in the local integrator.
   *
   * @param entityId - Target entity.
   * @param x        - Lock translation along the world X axis.
   * @param y        - Lock translation along the world Y axis.
   * @param z        - Lock translation along the world Z axis.
   */
  lockTranslations(entityId: EntityId, x: boolean, y: boolean, z: boolean): void;

  /**
   * Lock rotation degrees of freedom on a body.
   *
   * @param entityId - Target entity.
   * @param x        - Lock rotation around the world X axis.
   * @param y        - Lock rotation around the world Y axis.
   * @param z        - Lock rotation around the world Z axis.
   */
  lockRotations(entityId: EntityId, x: boolean, y: boolean, z: boolean): void;

  /**
   * Manually put a body to sleep or wake it up.
   *
   * Sleeping bodies are excluded from the simulation until woken.
   *
   * @param entityId - Target entity.
   * @param sleeping - `true` to sleep; `false` to wake.
   */
  setBodySleeping(entityId: EntityId, sleeping: boolean): void;

  /**
   * Returns `true` when the body is currently sleeping.
   *
   * @param entityId - Target entity.
   */
  isBodySleeping(entityId: EntityId): boolean;

  /**
   * Wake every sleeping body in the physics world.
   */
  wakeAll(): void;

  // ─── RFC-09: Pathfinding ──────────────────────────────────────────────────────

  /**
   * Upload a voxel navigation grid to the physics world.
   *
   * In WASM mode the grid is transferred to Rapier's A* pathfinder.
   * In local mode the grid is stored for JavaScript A* use.
   *
   * @param opts - Grid dimensions, cell size, origin, and the raw voxel data.
   * @throws {GwenWasmError} `PHYSICS3D:INVALID_NAVGRID` when a dimension is zero, the cell count
   *   overflows, the grid is above the cell limit, or the number of cell bytes differs from the
   *   cell count (WASM mode).
   */
  initNavGrid3D(opts: Pathfinding3DOptions): void;

  /**
   * Find a path between two world-space points using the uploaded navigation grid.
   *
   * Returns an ordered list of waypoints from `from` to `to`.
   * Returns an empty array when no path exists or the grid is not initialized.
   * @throws {GwenWasmError} `PHYSICS3D:INVALID_PATH_REQUEST` for a coordinate that is not finite
   *   or lies past the accepted bound, or when the cell size or origin puts a waypoint past f32
   *   (WASM mode).
   *
   * @param from - Start position in world space.
   * @param to   - End position in world space.
   */
  findPath3D(from: Vec3, to: Vec3): PathWaypoint3D[];

  // ─── RFC-07: Spatial queries (imperative) ────────────────────────────────────

  /**
   * Cast a ray from `origin` in `direction` and return the nearest hit.
   *
   * Not available in local-simulation mode (returns `null`).
   *
   * @param origin    - Ray origin in world space.
   * @param direction - Ray direction. Takes any length but zero, only its direction counts.
   * @param maxDist   - Maximum travel distance in metres.
   * @param opts      - Optional group filter and solid-hit flag. `groups` (a group, a mask, a
   *   layer name or a list) is what the ray sees, colliders with no `group` and no `layer`
   *   included; `ignore` is an entity whose body is skipped.
   * @returns The nearest {@link RayHit}, or `null` when nothing was struck.
   * @throws {GwenError} `PHYSICS3D:UNKNOWN_LAYER` for an unknown `groups` name.
   */
  castRay(
    origin: Vec3,
    direction: Vec3,
    maxDist: number,
    opts?: {
      solid?: boolean;
      groups?: GroupSelector | undefined;
      ignore?: EntityId | undefined;
    },
  ): RayHit | null;

  /**
   * Sweep a convex shape through the scene and return the first contact.
   *
   * Not available in local-simulation mode (returns `null`).
   *
   * @param pos     - Starting position of the shape in world space.
   * @param rot     - Starting rotation of the shape.
   * @param dir     - Sweep direction. Takes any length but zero, only its direction counts.
   * @param shape   - Convex shape to cast.
   * @param maxDist - Maximum sweep distance in metres.
   * @param opts    - Optional group filter. `groups` (a group, a mask, a layer name or a list)
   *   is what the sweep sees, colliders with no `group` and no `layer` included; `ignore` is an
   *   entity whose body is skipped.
   * @returns The first {@link ShapeHit}, or `null` when nothing was struck.
   * @throws {GwenError} `PHYSICS3D:UNKNOWN_LAYER` for an unknown `groups` name.
   */
  castShape(
    pos: Vec3,
    rot: Quat,
    dir: Vec3,
    shape: Physics3DColliderShape,
    maxDist: number,
    opts?: {
      groups?: GroupSelector | undefined;
      ignore?: EntityId | undefined;
    },
  ): ShapeHit | null;

  /**
   * Return all entities whose colliders overlap with a shape placed at `pos`/`rot`.
   *
   * Not available in local-simulation mode (returns `[]`).
   *
   * @param pos   - Query position in world space.
   * @param rot   - Query rotation.
   * @param shape - Shape to test for overlap.
   * @param opts  - Optional group filter and result cap. `groups` (a group, a mask, a layer name
   *   or a list) is what the query sees, colliders with no `group` and no `layer` included;
   *   `ignore` is an entity whose body is skipped.
   * @returns Array of overlapping entity IDs.
   * @throws {GwenError} `PHYSICS3D:UNKNOWN_LAYER` for an unknown `groups` name.
   */
  overlapShape(
    pos: Vec3,
    rot: Quat,
    shape: Physics3DColliderShape,
    opts?: {
      maxResults?: number;
      groups?: GroupSelector | undefined;
      ignore?: EntityId | undefined;
    },
  ): EntityId[];

  /**
   * Project a point onto the nearest collider surface.
   *
   * Not available in local-simulation mode (returns `null`).
   *
   * @param point - World-space point to project.
   * @param opts  - Optional group filter and solid-hit flag. `groups` (a group, a mask, a layer
   *   name or a list) is what the query sees, colliders with no `group` and no `layer` included.
   * @returns A {@link PointProjection} with the projected position, or `null`.
   * @throws {GwenError} `PHYSICS3D:UNKNOWN_LAYER` for an unknown `groups` name.
   */
  projectPoint(
    point: Vec3,
    opts?: {
      solid?: boolean;
      groups?: GroupSelector | undefined;
    },
  ): PointProjection | null;

  // ─── RFC-09: Character Controller ────────────────────────────────────────────

  /**
   * Create and register a character controller for an entity.
   *
   * The entity must have a body registered via `createBody` before calling this.
   * In local-simulation mode returns an inert handle that performs naive position integration.
   *
   * @param entityId - Target entity.
   * @param opts     - Controller parameters (step height, slope limit, etc.).
   * @returns A {@link CharacterControllerHandle} for driving the controller each frame.
   * @throws {GwenWasmError} `PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED` when the pool is full.
   *   The pool is unchanged. It no longer returns an inert handle.
   */
  addCharacterController(
    entityId: EntityId,
    opts?: CharacterControllerOpts,
  ): CharacterControllerHandle;

  /**
   * Remove the character controller associated with an entity.
   * Idempotent: an entity without a controller is a no-op.
   *
   * @param entityId - Target entity whose controller should be destroyed.
   */
  removeCharacterController(entityId: EntityId): void;

  // ─── RFC-07: Composable slot registration ────────────────────────────────────

  /**
   * Register a raycast slot.
   *
   * After each physics step the plugin runs the ray, as {@link castRay} does, and writes the
   * handle's result in place. Local-simulation mode never writes it.
   *
   * @param opts - Raycast configuration.
   * @returns A {@link RaycastHandle} that reads the last step's result.
   */
  registerRaycastSlot(opts: RaycastOpts): RaycastHandle;

  /**
   * Remove a previously registered raycast slot and reset its handle. A second call does nothing.
   *
   * @param handle - The handle returned by `registerRaycastSlot`.
   */
  unregisterRaycastSlot(handle: RaycastHandle): void;

  /**
   * Register a shape-cast slot.
   *
   * After each physics step the plugin runs the sweep, as {@link castShape} does, and writes
   * the handle's result in place. Local-simulation mode never writes it.
   *
   * @param opts - Shape-cast configuration.
   * @returns A {@link ShapeCastHandle} that reads the last step's result.
   */
  registerShapeCastSlot(opts: ShapeCastOpts): ShapeCastHandle;

  /**
   * Remove a previously registered shape-cast slot and reset its handle. A second call does nothing.
   *
   * @param handle - The handle returned by `registerShapeCastSlot`.
   */
  unregisterShapeCastSlot(handle: ShapeCastHandle): void;

  /**
   * Register an overlap slot.
   *
   * After each physics step the plugin runs the query, as {@link overlapShape} does, and
   * writes the handle's result in place. Local-simulation mode never writes it.
   *
   * @param opts - Overlap configuration.
   * @returns An {@link OverlapHandle} that reads the last step's result.
   */
  registerOverlapSlot(opts: OverlapOpts): OverlapHandle;

  /**
   * Remove a previously registered overlap slot and reset its handle. A second call does nothing.
   *
   * @param handle - The handle returned by `registerOverlapSlot`.
   */
  unregisterOverlapSlot(handle: OverlapHandle): void;
}
