/** Exports of the physics2d variant (Rapier2D). Declared by the plugin that reads them. */
export interface Physics2DWasmBridge {
  // ── Physics ──────────────────────────────────────────────────────────────

  /**
   * Initialize physics world with gravity and capacity.
   * `lengthUnit` is the number of world units in one metre; omitted or `null` means 1.
   * Throws `PHYSICS2D:INVALID_LENGTH_UNIT` and keeps the previous world when it is not finite or not above 0.
   */
  physics_init(gx: number, gy: number, maxEntities: number, lengthUnit?: number | null): void;
  /** Advance physics simulation. */
  physics_step(delta: number): void;
  /** Move the body and its node to `(x, y)` at once. Throws `PHYSICS2D:NOT_INITIALIZED`, `PHYSICS2D:INVALID_POSITION` or `PHYSICS2D:BODY_NOT_FOUND`. */
  physics_teleport_body(slot: number, x: number, y: number): void;
  /** Dev check for a node written under its body: `1` on, `0` off. A body that has stepped is checked from its second step after the switch. */
  physics_set_transform_checks(enabled: number): void;
  /** Drains the slots whose node was written by someone else, each body once. */
  physics_take_transform_conflicts(): Uint32Array;
  /**
   * Drains bodies disabled during the last step.
   * Interleaved `[slot, code]` pairs: `0` non-finite, `1` out-of-bounds, `2` velocity.
   */
  physics_take_disabled_slots(): Uint32Array;
  /**
   * Sets the linear-speed cap in world units per second.
   * Returns `1` when the value is stored, `0` when it is refused.
   */
  physics_set_max_linear_velocity(value: number): number;
  /** Set physics quality preset (0=low, 1=medium, 2=high, 3=esport). */
  physics_set_quality(preset: number): void;
  /** Enable/disable global CCD. */
  physics_set_global_ccd_enabled(enabled: number): void;
  /** Set event coalescing. */
  physics_set_event_coalescing(enabled: number): void;

  /** Add a rigid body. Returns a handle. Without both `x` and `y` it starts at the pose of its node. */
  physics_add_rigid_body(
    slot: number,
    x: number | null | undefined,
    y: number | null | undefined,
    bodyType: number,
    mass: number,
    gravityScale: number,
    linearDamping: number,
    angularDamping: number,
    vx: number,
    vy: number,
    ccd?: number,
    solverIterations?: number,
  ): number;
  /** Lock or unlock rotation for the body in this slot. */
  physics_set_fixed_rotation(slot: number, fixed: boolean): void;
  /** Add a box collider. */
  physics_add_box_collider(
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
    oneWay?: number,
  ): void;
  /** Add a ball collider. */
  physics_add_ball_collider(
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

  /** Remove a rigid body. */
  physics_remove_rigid_body(slot: number): void;
  /** Set kinematic position. */
  physics_set_kinematic_position(slot: number, x: number, y: number, angle: number): number;
  /** Integrate N kinematic body positions in one WASM call. Returns number of bodies updated. */
  physics_bulk_step_kinematics(
    slots: Uint32Array,
    vx: Float32Array,
    vy: Float32Array,
    dt: number,
  ): number;
  /** Apply impulse. */
  physics_apply_impulse(slot: number, x: number, y: number): void;
  /**
   * Set linear velocity.
   * Returns 1 when the body was updated. Throws on a coded failure.
   */
  physics_set_linear_velocity(slot: number, vx: number, vy: number): number;
  /** Apply one impulse to each listed body. Throws on a coded failure. */
  physics2d_bulk_apply_impulse(
    slots: Uint32Array,
    gens: Uint32Array,
    rigidbody_type_id: number,
    impulse_data: Uint8Array,
  ): void;
  /** Copy Rapier poses into the ECS buffers. Returns `[count, bytes]`. */
  physics2d_bulk_sync_from_rapier(
    transform_type_id: number,
    out_slots: Uint32Array,
    out_gens: Uint32Array,
    out_buf: Uint8Array,
  ): Uint32Array;
  /** Copy ECS poses into Rapier. Throws on a coded failure. */
  physics2d_bulk_sync_to_rapier(
    slots: Uint32Array,
    gens: Uint32Array,
    transform_type_id: number,
    data: Uint8Array,
  ): void;
  /**
   * Write `[x, y, rotation]` of the body in `slot` into the read scratch. Allocates nothing.
   * Returns `false` without a body, and the scratch keeps its last values.
   * @throws `PHYSICS2D:NOT_INITIALIZED` before `physics_init`.
   */
  physics_read_position(slot: number): boolean;
  /**
   * Write `[vx, vy]` of the body in `slot` into the first two cells of the read scratch.
   * Returns `false` without a body, and the scratch keeps its last values.
   * @throws `PHYSICS2D:NOT_INITIALIZED` before `physics_init`.
   */
  physics_read_linear_velocity(slot: number): boolean;
  /**
   * Pointer to this engine's read scratch: three `f32`, allocated once when the engine is
   * created. A growth of linear memory keeps the pointer and replaces the buffer.
   */
  physics_get_read_scratch_ptr(): number;
  /** Get sensor state. Returns [contactCount, isActive]. */
  physics_get_sensor_state(slot: number, sensorId: number): Uint32Array;
  /** Set linear damping coefficient of a dynamic body at runtime. */
  physics_set_linear_damping(slot: number, damping: number): void;
  /** Return entity slot indices whose colliders intersect a circle at (x, y) with the given radius. */
  physics_query_radius(
    x: number,
    y: number,
    radius: number,
    membership: number,
    filter: number,
  ): Uint32Array;
  /** Return entity slot indices whose colliders intersect an AABB centred at (x, y) with half-extents (hw, hh). */
  physics_query_rect(
    x: number,
    y: number,
    hw: number,
    hh: number,
    membership: number,
    filter: number,
  ): Uint32Array;
  /** Return entity slot indices whose colliders contain the point (x, y). */
  physics_point_query(x: number, y: number, membership: number, filter: number): Uint32Array;

  /** Update sensor state manually. */
  physics_update_sensor_state(slot: number, sensorId: number, started: number): void;

  /** Load tilemap chunk body at world position (x, y). Returns the raw body handle. */
  physics_load_tilemap_chunk_body(
    chunkId: number,
    pseudoEntityIndex: number,
    x: number,
    y: number,
  ): number;
  /** Remove the tilemap chunk body and all its colliders. */
  physics_unload_tilemap_chunk_body(chunkId: number): void;

  /** Get pointer to the static collision event buffer. */
  physics_get_collision_events_ptr(): number;
  /** Get number of collision events in the buffer. */
  physics_get_collision_event_count(): number;
  /** Consume and return event metrics [frame, droppedCritical, droppedNonCritical, coalesced]. */
  physics_consume_event_metrics(): Uint32Array;

  // ── Pathfinding ──────────────────────────────────────────────────────────

  /**
   * Find a path between two points in 2D space.
   *
   * @param cellSize - World units per grid cell. Omitted or `null` means 1.
   * @returns Number of nodes in the path result buffer (up to 256).
   * Use `path_get_result_ptr()` to read the resulting `[x, y]` pairs.
   * @throws `PHYSICS2D:INVALID_PATH_REQUEST` when the cell size is not finite or not above 0,
   * or a coordinate or distance is out of bounds.
   */
  path_find_2d(fx: number, fy: number, tx: number, ty: number, cellSize?: number | null): number;
  /**
   * Pointer to this engine's path result buffer.
   * Allocated once when the engine is created.
   * Each node is 8 bytes: `[x: f32, y: f32]`.
   */
  path_get_result_ptr(): number;
}
