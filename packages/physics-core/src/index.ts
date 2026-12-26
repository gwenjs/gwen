/**
 * Shared physics types, layers and collision events.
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
  LayerSelector,
  PhysicsConfigBase,
  QualityPreset,
  SphereColliderOptions,
  StaticBodyOptions,
} from "./types.js";
export { BODY_KIND_CODE, QUALITY_PRESET_CODE } from "./types.js";

export {
  LAYER_ALL,
  LAYER_ERROR_CODES,
  LayerRegistry,
  MAX_LAYERS,
  defineLayers,
} from "./layer-registry.js";

export { defineCollisions } from "./collision-groups.js";
export type { PhysicsGroup } from "./collision-groups.js";
export { PhysicsErrorCodes } from "./errors.generated.js";

export { readCollisionEvents } from "./events.js";
export type { CollisionEventLayout, InternalCollisionEvent } from "./events.js";

export { resolveMaterial, SHARED_MATERIAL_PRESETS } from "./materials.js";
export type { MaterialTable, MaterialValues, SharedMaterialPreset } from "./materials.js";

export {
  SENSOR_ID_FOOT,
  clearEngineContacts,
  createContactRegistry,
  onContact,
} from "./registries.js";
export type { ContactRegistry } from "./registries.js";
export { onAnyContact, onContactEnd } from "./contacts.js";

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
export type { PhysicsSensorTracker } from "./touches.js";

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
