// @generated
export const Physics3DErrorCodes = {
  /** The BVH worker did not respond in time. */
  BVH_WORKER_TIMEOUT: "PHYSICS3D:BVH_WORKER_TIMEOUT",
  /** The code is declared and this package does not throw it. */
  BVH_CALLBACK_HANG: "PHYSICS3D:BVH_CALLBACK_HANG",
  /** The warning is logged without this code: a local mesh falls back to a box. */
  MESH_FALLBACK: "PHYSICS3D:MESH_FALLBACK",
  /** The warning is logged without this code: a local convex hull falls back to a box. */
  CONVEX_FALLBACK: "PHYSICS3D:CONVEX_FALLBACK",
  /** The entity is not alive, or its id was recycled by a newer entity. The guard throws `PhysicsStaleEntityError` from `@gwenjs/physics-core`. */
  STALE_ENTITY: "PHYSICS3D:STALE_ENTITY",
  /** `buildLayerRegistry` (`packages/physics3d/src/config.ts`) received more than 32 layers, or a bit that is not an integer in `0..31`. The shared registry reports `LAYER_LIMIT` or `LAYER_BIT_RANGE` (`packages/physics-core/src/layer-registry.ts:34-46`). The plugin maps both to this code (`packages/physics3d/src/config.ts#layerError`, `packages/physics3d/src/errors/codes.ts:13`). */
  INVALID_LAYERS: "PHYSICS3D:INVALID_LAYERS",
  /** The layer name is not in the registry. */
  UNKNOWN_LAYER: "PHYSICS3D:UNKNOWN_LAYER",
  /** The material name is not `default`, `ice`, `rubber`, or `metal`. */
  UNKNOWN_MATERIAL: "PHYSICS3D:UNKNOWN_MATERIAL",
  /** Shape ids differ in length, a shape was not inserted, the Rust buffer length is not a multiple of 12, or a part has an unknown shape type. */
  INVALID_COMPOUND: "PHYSICS3D:INVALID_COMPOUND",
  /** The BVH fetch answered with an HTTP error status, the worker reported an error or an empty result, or a mesh buffer is shared memory, which cannot be transferred to the worker. Rust also rejects a short buffer, a magic other than GBVH, another Rapier version, or a payload that is not a valid mesh. A bridge with no `physics3d_load_bvh_collider` export rejects the collider `ready` with a `TypeError` that names the export, not with this code. */
  BVH_LOAD_FAILED: "PHYSICS3D:BVH_LOAD_FAILED",
  /** step() ran before the plugin initialized, or bulkSpawnStaticBoxes() or a character controller handle's move() ran while the plugin has no engine (after teardown). */
  NOT_INITIALIZED: "PHYSICS3D:NOT_INITIALIZED",
  /** The active variant is not physics3d, or init is missing. An absent export of a wasm-mode bridge is not this code: setup fails with `CORE:WASM_EXPORT_MISSING` and the message `Missing WASM exports:`. */
  WASM_VARIANT_MISMATCH: "PHYSICS3D:WASM_VARIANT_MISMATCH",
  /** A mesh positions or indices length is not a multiple of 3. */
  INVALID_MESH_BUFFER: "PHYSICS3D:INVALID_MESH_BUFFER",
  /** Nothing throws it: `useCompoundCollider` goes on the actor body in any order. */
  NO_RIGID_BODY: "PHYSICS3D:NO_RIGID_BODY",
  /** Rebuilding the mesh collider failed. */
  MESH_REBUILD_FAILED: "PHYSICS3D:MESH_REBUILD_FAILED",
  /** A WASM export found no rigid body for the slot. */
  BODY_NOT_FOUND: "PHYSICS3D:BODY_NOT_FOUND",
  /** `setKinematicPosition` targets a fixed or dynamic body (`packages/physics3d/src/plugin/entity-owner.ts#Physics3DBodyNotKinematicError`). Only a kinematic body can be aimed, so the body stays where it is. The message names the operation, the entity and the kind. `moveKinematicByVelocity` calls `setKinematicPosition`, so it throws the same code. `createPhysicsKinematicSyncSystem` skips such a body. `useKinematicBody` calls `setKinematicPosition` from its per-frame integration (`packages/physics3d/src/composables/use-kinematic-body.ts:61-90`) and from `moveTo` (`packages/physics3d/src/composables/use-kinematic-body.ts:107-109`), so both throw the same code after `setBodyKind`. */
  BODY_NOT_KINEMATIC: "PHYSICS3D:BODY_NOT_KINEMATIC",
  /** The slot already has a rigid body. */
  BODY_ALREADY_EXISTS: "PHYSICS3D:BODY_ALREADY_EXISTS",
  /** Body kind is not 0, 1, or 2. */
  INVALID_BODY_KIND: "PHYSICS3D:INVALID_BODY_KIND",
  /** A record of a body build buffer was refused. The message gives the index of the body record and the reason. */
  INVALID_BODY_RECORD: "PHYSICS3D:INVALID_BODY_RECORD",
  /** Parallel slices of a bulk call differ in length. */
  BUFFER_LENGTH_MISMATCH: "PHYSICS3D:BUFFER_LENGTH_MISMATCH",
  /** No collider is registered for that slot and id. */
  COLLIDER_NOT_FOUND: "PHYSICS3D:COLLIDER_NOT_FOUND",
  /** That collider id is already registered on the slot. */
  COLLIDER_ALREADY_EXISTS: "PHYSICS3D:COLLIDER_ALREADY_EXISTS",
  /** Shape data cannot build a collider, or a `.glb` path reached `useMeshCollider` or `preloadMeshCollider` without being baked. */
  INVALID_SHAPE: "PHYSICS3D:INVALID_SHAPE",
  /** No joint is registered for that id. */
  JOINT_NOT_FOUND: "PHYSICS3D:JOINT_NOT_FOUND",
  /** No character controller is registered for the slot. */
  CHARACTER_CONTROLLER_NOT_FOUND: "PHYSICS3D:CHARACTER_CONTROLLER_NOT_FOUND",
  /** The character controller pool is full. */
  CHARACTER_CONTROLLER_LIMIT_REACHED: "PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED",
  /** A path query ran before the navigation grid was uploaded. */
  NAVGRID_NOT_INITIALIZED: "PHYSICS3D:NAVGRID_NOT_INITIALIZED",
  /** Grid dimensions are zero, overflow, or pass the cell limit. */
  INVALID_NAVGRID: "PHYSICS3D:INVALID_NAVGRID",
  /** A path coordinate is not finite or is past the cell bound, or the cell size or origin puts a waypoint past f32. */
  INVALID_PATH_REQUEST: "PHYSICS3D:INVALID_PATH_REQUEST",
  /** A collider size, radius, material number, shape kind, or skin width was refused. */
  INVALID_COLLIDER: "PHYSICS3D:INVALID_COLLIDER",
  /** A joint anchor, axis, spring, motor, or limit is not finite. */
  INVALID_JOINT: "PHYSICS3D:INVALID_JOINT",
  /** A query coordinate, direction, or distance was refused. */
  INVALID_QUERY: "PHYSICS3D:INVALID_QUERY",
  /** A step delta is not finite or is outside 0 to 1. */
  INVALID_STEP_DELTA: "PHYSICS3D:INVALID_STEP_DELTA",
  /** The Vite config has no gwen:transform-pipeline. */
  VITE_PIPELINE_MISSING: "PHYSICS3D:VITE_PIPELINE_MISSING",
  /** `physics3d:bvh-prebake` throws this when a relative `.glb` given to `useMeshCollider` or `preloadMeshCollider` is not on disk (`packages/physics3d/src/transforms/bvh-prebake.ts#createBvhPrebakeTransform`), or when reading that file or baking it throws (`packages/physics3d/src/transforms/bvh-prebake.ts#failBake`). An absent file names the absolute path. A thrown bake names the relative path and keeps the original error as `cause`. The `Fix:` line is present only when `NODE_ENV` is not `production`. */
  BVH_PREBAKE_FAILED: "PHYSICS3D:BVH_PREBAKE_FAILED",
} as const;

export const ENGINE_CODES = [Physics3DErrorCodes.INVALID_COMPOUND, Physics3DErrorCodes.BVH_LOAD_FAILED, Physics3DErrorCodes.NOT_INITIALIZED, Physics3DErrorCodes.INVALID_MESH_BUFFER, Physics3DErrorCodes.BODY_NOT_FOUND, Physics3DErrorCodes.BODY_ALREADY_EXISTS, Physics3DErrorCodes.INVALID_BODY_KIND, Physics3DErrorCodes.INVALID_BODY_RECORD, Physics3DErrorCodes.BUFFER_LENGTH_MISMATCH, Physics3DErrorCodes.COLLIDER_NOT_FOUND, Physics3DErrorCodes.COLLIDER_ALREADY_EXISTS, Physics3DErrorCodes.INVALID_SHAPE, Physics3DErrorCodes.JOINT_NOT_FOUND, Physics3DErrorCodes.CHARACTER_CONTROLLER_NOT_FOUND, Physics3DErrorCodes.CHARACTER_CONTROLLER_LIMIT_REACHED, Physics3DErrorCodes.NAVGRID_NOT_INITIALIZED, Physics3DErrorCodes.INVALID_NAVGRID, Physics3DErrorCodes.INVALID_PATH_REQUEST, Physics3DErrorCodes.INVALID_COLLIDER, Physics3DErrorCodes.INVALID_JOINT, Physics3DErrorCodes.INVALID_QUERY, Physics3DErrorCodes.INVALID_STEP_DELTA] as const;
