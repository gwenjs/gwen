/**
 * Shared physics types, groups and collision events.
 * Dimension packages adapt these types. They do not declare them again.
 */

export type { CollisionContact, SensorState } from "./augment.js";

export type {
  BodyKind,
  BodyOptions,
  BoxColliderOptions,
  CapsuleColliderOptions,
  ColliderFilterOptions,
  Contact2D,
  Contact3D,
  Dim,
  DimRot,
  DimVec,
  DynamicBodyOptions,
  GroupSelector,
  KinematicBodyOptions,
  PhysicsConfigBase,
  QualityPreset,
  SphereColliderOptions,
  StaticBodyOptions,
} from "./types.js";
export { BODY_KIND_CODE, QUALITY_PRESET_CODE } from "./types.js";

export { EVERY_BIT } from "./layer-registry.js";
export { WorldGroups } from "./world-groups.js";

export { defineCollisions, linkGroups } from "./collision-groups.js";
export type { PhysicsGroup } from "./collision-groups.js";
export { PhysicsErrorCodes } from "./errors.generated.js";

export { readCollisionEvents } from "./events.js";
export type { CollisionEventLayout, InternalCollisionEvent, PackedHit } from "./events.js";

export { resolveMaterial, SHARED_MATERIAL_PRESETS } from "./materials.js";
export type { MaterialTable, MaterialValues, SharedMaterialPreset } from "./materials.js";

export { SENSOR_ID_FOOT } from "./sensor-id.js";
export { onAnyContact, onContact, onContactEnd } from "./contacts.js";

export {
  PhysicsStaleEntityError,
  guardOwner,
  isStaleEntity,
  ownerOf,
  ownsBody,
} from "./ownership.js";
export type { BodyOwnership, EntityLiveness, OwnerLookup } from "./ownership.js";

export { createPhysicsPlugin } from "./plugin.js";
export type { PhysicsAdapter } from "./adapter.js";
export { getColliderGroup, type PhysicsSensorTracker } from "./touches.js";
export { createMeets } from "./meets.js";

export {
  dedupeContactsByPair,
  selectContactsForEntityId,
  selectResolvedContactsForEntityId,
} from "./contact-helpers.js";

export { decodeDisabledBodyReason, emitDisabledBodies } from "./disabled-bodies.js";
export type { DisabledBodyEvent, DisabledBodyHost, DisabledBodyReason } from "./disabled-bodies.js";

export { BodyLifecycle, ForceAccumulator } from "./body-lifecycle.js";
export { createActorBodies } from "./actor-body.js";
export type {
  ActorBody,
  ActorBodyEncoder,
  BodyCollider,
  ColliderMaterial,
  ColliderSurface,
} from "./actor-body.js";

export type {
  ColliderPart,
  ColliderParts,
  ColliderSheet,
  ReservedPartName,
} from "./parts/collider-sheet.js";
export type { ActorTarget, Hit, Side, TouchEvents } from "./parts/touch-types.js";
