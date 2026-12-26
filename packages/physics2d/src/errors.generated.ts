// @generated
export const Physics2DErrorCodes = {
  /** The entity is not alive, or its id was recycled by a newer entity. The guard throws `PhysicsStaleEntityError` from `@gwenjs/physics-core`. */
  STALE_ENTITY: "PHYSICS2D:STALE_ENTITY",
  /** The code stays in `Physics2DErrorCodes` (`packages/physics2d/src/errors.generated.ts#STALE_BODY_HANDLE`) and `Physics2DStaleBodyHandleError` stays exported (`packages/physics2d/src/errors.ts#Physics2DStaleBodyHandleError`). The plugin does not throw that class. A collider call on an entity with no rigid body throws `PHYSICS2D:BODY_NOT_FOUND` (`packages/physics2d/src/plugin/collider-management.ts#colliderHandle`). A call on an entity that is not alive throws `PHYSICS2D:STALE_ENTITY` (`packages/physics2d/src/plugin/entity-owner.ts#guard`). WASM `physics_add_box_collider` and `physics_add_ball_collider` still return `PHYSICS2D:STALE_BODY_HANDLE` when the numeric body handle is not registered (`crates/gwen-core/src/physics2d/world.rs#add_box_collider`, `crates/gwen-core/src/physics2d/world.rs#add_ball_collider`). `callPhysicsExport` forwards every `PHYSICS2D:` code (`packages/physics2d/src/plugin/wasm-surface.ts#PHYSICS2D_SURFACE`, `packages/physics2d/src/plugin/wasm-errors.ts#callPhysicsExport`), so that code can still reach the caller. */
  STALE_BODY_HANDLE: "PHYSICS2D:STALE_BODY_HANDLE",
  /** The code remains in `Physics2DErrorCodes` (`packages/physics2d/src/errors.generated.ts#INVALID_LAYERS`). A bad layer bit or more than 32 layers is no longer thrown as this code. `checkPhysics2DConfig` (`packages/physics2d/src/config.ts#checkPhysics2DConfig`) reports those as issues of `CORE:PLUGIN_OPTIONS_INVALID`: path `layers.<name>` for a bit (`packages/physics2d/src/config.ts#layerBitIssues`), path `layers` when the count exceeds 32 (`packages/physics2d/src/config.ts#checkPhysics2DConfig`). `engine.use` rejects before `setup`. */
  INVALID_LAYERS: "PHYSICS2D:INVALID_LAYERS",
  /** The layer name is not declared. */
  UNKNOWN_LAYER: "PHYSICS2D:UNKNOWN_LAYER",
  /** A prefab collider lacks radius, size, or a known shape, or a shape or material value was refused. */
  INVALID_COLLIDER: "PHYSICS2D:INVALID_COLLIDER",
  /** The body of the slot has no collider with that id. */
  COLLIDER_NOT_FOUND: "PHYSICS2D:COLLIDER_NOT_FOUND",
  /** A record of a body build buffer was refused, and no body of the buffer was built. The message gives the index of the body record and the reason. */
  INVALID_BODY_RECORD: "PHYSICS2D:INVALID_BODY_RECORD",
  /** The active variant is not physics2d. An absent export of the 2D table is not this code: setup fails with `CORE:WASM_EXPORT_MISSING` and the message `Missing WASM exports:`. */
  WASM_VARIANT_MISMATCH: "PHYSICS2D:WASM_VARIANT_MISMATCH",
  /** positionComponent was omitted. */
  POSITION_COMPONENT_REQUIRED: "PHYSICS2D:POSITION_COMPONENT_REQUIRED",
  /** An export ran before physics_init. */
  NOT_INITIALIZED: "PHYSICS2D:NOT_INITIALIZED",
  /** No rigid body is registered for the slot. */
  BODY_NOT_FOUND: "PHYSICS2D:BODY_NOT_FOUND",
  /** `setKinematicPosition` or `setKinematicPositionWithAngle` targets a fixed or dynamic body (`packages/physics2d/src/plugin/wasm-errors.ts#notKinematicError`). Only a kinematic body can be aimed, so the body stays where it is. The message names the operation, the entity and the kind. `moveKinematicByVelocity` calls `setKinematicPosition`, so it throws the same code. `createPhysicsKinematicSyncSystem` skips such a body. */
  BODY_NOT_KINEMATIC: "PHYSICS2D:BODY_NOT_KINEMATIC",
  /** The slot already has a rigid body. */
  BODY_ALREADY_EXISTS: "PHYSICS2D:BODY_ALREADY_EXISTS",
  /** Body kind is not 0, 1, or 2. */
  INVALID_BODY_KIND: "PHYSICS2D:INVALID_BODY_KIND",
  /** Parallel bulk slices differ in length. */
  BUFFER_LENGTH_MISMATCH: "PHYSICS2D:BUFFER_LENGTH_MISMATCH",
  /** That tilemap chunk id is already loaded. */
  TILEMAP_CHUNK_ALREADY_LOADED: "PHYSICS2D:TILEMAP_CHUNK_ALREADY_LOADED",
  /** That tilemap chunk id is not loaded. */
  TILEMAP_CHUNK_NOT_LOADED: "PHYSICS2D:TILEMAP_CHUNK_NOT_LOADED",
  /** A path coordinate, distance or cell size is refused (`crates/gwen-core/src/physics2d/error.rs#InvalidCellSize` for the cell size). A coordinate is not finite or is past 16777215 cells, the distance is over 255 cells, or the `cellSize` of `findPath` is not finite or not above 0. Bounds are counted in cells of `cellSize`, which defaults to `pixelsPerMeter`. */
  INVALID_PATH_REQUEST: "PHYSICS2D:INVALID_PATH_REQUEST",
  /** A query got a value it does not accept. `useJoint` throws it too, for a refused number, the same body twice or a refused motor number, and so does `useCharacterController` for a bad number. */
  INVALID_QUERY: "PHYSICS2D:INVALID_QUERY",
  /** A step delta is not finite or is outside 0 to 1. */
  INVALID_STEP_DELTA: "PHYSICS2D:INVALID_STEP_DELTA",
  /** The Vite config has no gwen:transform-pipeline. */
  VITE_PIPELINE_MISSING: "PHYSICS2D:VITE_PIPELINE_MISSING",
  /** `pixelsPerMeter` passed the TypeScript check (a finite number above 0) but the world refuses it as an `f32`, for example `1e39`, which reads as `inf`. `physics_init` throws `physics2d length unit is inf; it must be finite and greater than 0` (`crates/gwen-core/src/physics2d/error.rs#InvalidLengthUnit`) and `engine.use` rejects (`packages/physics2d/src/plugin/index.ts#initPhysicsWorld`). */
  INVALID_LENGTH_UNIT: "PHYSICS2D:INVALID_LENGTH_UNIT",
  /** `createPhysicsKinematicSyncSystem` received `pixelsPerMeter`, an option that no longer exists (`packages/physics2d/src/systems.ts#createPhysicsKinematicSyncSystem`). */
  INVALID_OPTION: "PHYSICS2D:INVALID_OPTION",
  /** `teleportBody(entityId, x, y)`, or the `teleport(x, y)` of a body handle (it calls `teleportBody`), got an `x` or a `y` that is not finite or whose absolute value is above 1e7 world units. The world refuses it before it looks the body up and keeps the body where it is: `physics_teleport_body` throws `physics2d teleport field x is NaN; it must be finite and within ±MAX_WORLD_EXTENT` (`crates/gwen-core/src/physics2d/error.rs#InvalidPosition`), and `callPhysicsExport` forwards it (`packages/physics2d/src/plugin/wasm-errors.ts#callPhysicsExport`). `1e7` and `-1e7` are accepted. The plugin checks the entity and its body first, so `PHYSICS2D:STALE_ENTITY` or `PHYSICS2D:BODY_NOT_FOUND` comes before this code. */
  INVALID_POSITION: "PHYSICS2D:INVALID_POSITION",
} as const;

export const ENGINE_CODES = [Physics2DErrorCodes.STALE_BODY_HANDLE, Physics2DErrorCodes.INVALID_COLLIDER, Physics2DErrorCodes.COLLIDER_NOT_FOUND, Physics2DErrorCodes.INVALID_BODY_RECORD, Physics2DErrorCodes.NOT_INITIALIZED, Physics2DErrorCodes.BODY_NOT_FOUND, Physics2DErrorCodes.BODY_ALREADY_EXISTS, Physics2DErrorCodes.INVALID_BODY_KIND, Physics2DErrorCodes.BUFFER_LENGTH_MISMATCH, Physics2DErrorCodes.TILEMAP_CHUNK_ALREADY_LOADED, Physics2DErrorCodes.TILEMAP_CHUNK_NOT_LOADED, Physics2DErrorCodes.INVALID_PATH_REQUEST, Physics2DErrorCodes.INVALID_QUERY, Physics2DErrorCodes.INVALID_STEP_DELTA, Physics2DErrorCodes.INVALID_LENGTH_UNIT, Physics2DErrorCodes.INVALID_POSITION] as const;
