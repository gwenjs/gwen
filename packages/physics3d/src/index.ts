/**
 * @gwenjs/physics3d
 *
 * 3D physics plugin for GWEN — Rapier3D adapter with full collider, sensor,
 * collision event, and layer support. Falls back to a deterministic local
 * TypeScript simulation when the WASM physics3d variant is unavailable.
 */

import type {} from "./augment";
import type { EntityId } from "@gwenjs/schema";
import { onAnyContact as anyContact, type Contact3D } from "@gwenjs/physics-core";

export { Physics3DPlugin } from "./plugin/index";
export { Physics3DPlugin as default } from "./plugin/index";
export type { PreloadedBvhHandle } from "./plugin/bvh";
export { preloadMeshCollider } from "./plugin/bvh";
export { Physics3DErrorCodes } from "./errors/codes";
export type { Physics3DErrorCode } from "./errors/codes";
export { Physics3DBodyNotKinematicError } from "./plugin/entity-owner";

export type { QualityPreset, Physics3DConfig } from "./types/config";
export type {
  Physics3DBodyOptions,
  Physics3DBodyHandle,
  BodyKind,
  Physics3DBodyState,
  Physics3DBodySnapshot,
} from "./types/bodies";
export type { Physics3DColliderOptions } from "./types/colliders";
export type { CollisionContact, SensorState, Physics3DPluginHooks } from "./types/events";
export type { PathWaypoint3D, CharacterControllerOpts } from "./types/joints";
export type { Physics3DAPI } from "./types/api";

export { QUALITY_PRESET_CODE } from "./types/config";
export { BODY_KIND_CODE } from "./types/bodies";

export * from "./helpers/contact";
export * from "./helpers/movement";
export * from "./helpers/queries";
export * from "./systems";

// ─── Module, composables & type augmentations ─────────────────────────────────
export * from "./augment";
export { onContact } from "@gwenjs/physics-core";
export { onContactEnd } from "@gwenjs/physics-core";
export type { Contact2D, Contact3D } from "@gwenjs/physics-core";

/** `onAnyContact` of `@gwenjs/physics-core`, with the contact of a 3D world. */
export const onAnyContact: (
  cb: (a: EntityId, b: EntityId, contact: Contact3D) => void,
) => () => void = anyContact;
export { defineCollisions } from "@gwenjs/physics-core";
export type {
  BoxColliderOptions,
  SphereColliderOptions,
  CapsuleColliderOptions,
  StaticBodyOptions,
  DynamicBodyOptions,
  KinematicBodyOptions,
  PhysicsGroup,
} from "@gwenjs/physics-core";
export { usePhysics3D } from "./composables";

// ─── RFC-06 DX composables ────────────────────────────────────────────────────
export {
  useStaticBody,
  useDynamicBody,
  useKinematicBody,
  useCharacterController,
  useBoxCollider,
  useSphereCollider,
  useCapsuleCollider,
  useMeshCollider,
  useConvexCollider,
  useCompoundCollider,
  useHeightfieldCollider,
  defineLayers,
  useBulkStaticBoxes,
  useRaycast,
  useShapeCast,
  useOverlap,
  useJoint,
} from "./composables/index";
export type {
  ConvexColliderOptions,
  HeightfieldColliderOptions,
  UseRaycastHandle,
  UseShapeCastHandle,
  UseOverlapHandle,
  UseJointHandle,
  UseJointOpts,
  UseCharacterControllerHandle,
} from "./composables/index";
export type {
  StaticBodyHandle,
  DynamicBodyHandle,
  KinematicBodyHandle,
  ColliderHandle3D,
} from "./types/bodies";
export type {
  BoxColliderHandle,
  SphereColliderHandle,
  CapsuleColliderHandle,
  MeshColliderHandle3D,
  MeshColliderOptions,
  BakedMeshColliderOptions,
  GlbPath,
  GlbMeshColliderOptions,
  ConvexColliderHandle3D,
  HeightfieldColliderHandle3D,
  CompoundColliderHandle3D,
  CompoundShapeSpec,
  CompoundColliderOptions3D,
  UseCompoundShape3D,
  UseCompoundColliderOptions3D,
} from "./types/colliders";

export type { BulkStaticBoxesOptions, BulkStaticBoxesResult } from "./types/bulk";
