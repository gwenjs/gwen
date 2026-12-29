/**
 * @gwenjs/physics2d
 *
 * 2D physics plugin for GWEN — pure adapter providing 2D rigid-body physics via the core WASM.
 * Public barrel exports. Implementation lives in ./plugin/ and ./composables/
 */

import type { EntityId } from "@gwenjs/schema";
import {
  onAnyContact as anyContact,
  onContact as ownContact,
  type Contact2D,
} from "@gwenjs/physics-core";

// ─── Plugin exports ─────────────────────────────────────────────────────────
export { Physics2DPlugin } from "./plugin/index";
export { Physics2DErrorCodes, Physics2DStaleBodyHandleError } from "./errors";
export type { Physics2DErrorCode } from "./errors";

// ─── Module, composables & type augmentations ───────────────────────────────
export * from "./augment";
export { onContactEnd } from "@gwenjs/physics-core";
export type { Contact2D } from "@gwenjs/physics-core";

/** `onContact` of `@gwenjs/physics-core`, with the contact of a 2D world. */
export const onContact: (cb: (other: EntityId, contact: Contact2D) => void) => void = ownContact;

/** `onAnyContact` of `@gwenjs/physics-core`, with the contact of a 2D world. */
export const onAnyContact: (
  cb: (a: EntityId, b: EntityId, contact: Contact2D) => void,
) => () => void = anyContact;
export { defineCollisions, linkGroups } from "@gwenjs/physics-core";
export type { PhysicsGroup } from "@gwenjs/physics-core";
export { usePhysics2D, useRigidBody, useCollider } from "./composables";
export {
  useStaticBody,
  useDynamicBody,
  useBoxCollider,
  useSphereCollider,
  useCapsuleCollider,
  usePolygonCollider,
  usePolylineCollider,
  useKinematicBody,
  useCharacterController,
  castRay,
  castShape,
  useRaycast,
  useShapeCast,
  useOverlap,
  useJoint,
  useGravity,
} from "./composables/index";
export type {
  BoxColliderOptions,
  SphereColliderOptions,
  CapsuleColliderOptions,
  CharacterControllerOpts,
  UseCharacterControllerHandle,
  GravityOptions,
  UseGravityHandle,
} from "./composables/index";
export type {
  StaticBodyOptions,
  StaticBodyHandle,
  DynamicBodyOptions,
  DynamicBodyHandle,
  KinematicBodyOptions,
  KinematicBodyHandle,
  BoxColliderHandle,
  SphereColliderHandle,
  CapsuleColliderHandle,
  PolygonColliderOptions,
  PolygonColliderHandle,
  PolylineColliderOptions,
  PolylineColliderHandle,
  CastRayOpts,
  CastShapeOpts,
  QueryShape,
  RaycastOpts,
  RaycastResult,
  RaycastHandle,
  UseRaycastHandle,
  ShapeCastOpts,
  UseShapeCastHandle,
  OverlapOpts,
  UseOverlapHandle,
  JointHandle2D,
  UseJointOpts,
  UseJointHandle,
  FixedJointOpts,
  RevoluteJointOpts,
  PrismaticJointOpts,
  DistanceJointOpts,
  SpringJointOpts,
} from "./types/index";

// ─── Re-export systems & helper utilities ───────────────────────────────────
export { createPhysicsKinematicSyncSystem, createPlatformerGroundedSystem } from "./systems";
export { buildTilemapPhysicsChunks, patchTilemapPhysicsChunk } from "./helpers/tilemap";
export type { PhysicsKinematicSyncSystemOptions, PlatformerGroundedSystemOptions } from "./systems";

// ─── Re-export public types ───────────────────────────────────────────────
export type {
  Physics2DConfig,
  Physics2DAPI,
  Physics2DPose,
  Physics2DVelocity,
  CollisionEvent,
  CollisionEventsBatch,
  InternalCollisionEventsBatch,
  CollisionContact,
  ColliderOptions,
  BodyKind,
  Physics2DPluginHooks,
  PhysicsColliderDef,
  QualityPreset,
  PhysicsColliderShape,
  SensorState,
  TilemapPhysicsChunkMap,
} from "./types/index";

export { BODY_KIND_CODE, QUALITY_PRESET_CODE } from "./types/index";
