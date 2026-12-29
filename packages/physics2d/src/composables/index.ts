import { onContact as ownContact, type Contact2D } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";

export { useStaticBody } from "./use-static-body";
export { useDynamicBody } from "./use-dynamic-body";
export { useBoxCollider } from "./use-box-collider";
export { useSphereCollider } from "./use-sphere-collider";
export { useCapsuleCollider } from "./use-capsule-collider";
export { usePolygonCollider } from "./use-polygon-collider";
export { usePolylineCollider } from "./use-polyline-collider";
export type {
  BoxColliderOptions,
  SphereColliderOptions,
  CapsuleColliderOptions,
} from "@gwenjs/physics-core";

/** `onContact` of `@gwenjs/physics-core`, with the contact of a 2D world. */
export const onContact: (cb: (other: EntityId, contact: Contact2D) => void) => void = ownContact;
export { useKinematicBody } from "./use-kinematic-body";
export { useCharacterController } from "./use-character-controller";
export type {
  CharacterControllerOpts,
  UseCharacterControllerHandle,
} from "./use-character-controller";
export { castRay } from "./cast-ray";
export { castShape } from "./cast-shape";
export { useRaycast } from "./use-raycast";
export { useShapeCast } from "./use-shape-cast";
export { useOverlap } from "./use-overlap";
export { useJoint } from "./use-joint";
export { useGravity } from "./use-gravity";
export type { GravityOptions, UseGravityHandle } from "./use-gravity";
