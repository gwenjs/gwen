import type { PhysicsColliderDef, ColliderOptions, Physics2DAPI } from "./types/index";
import { PHYSICS_MATERIAL_PRESETS } from "./types/index";
import type { PhysicsGroup } from "@gwenjs/physics-core";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Physics2DErrorCodes } from "./errors";

/**
 * Resolves a material definition from presets or overrides.
 */
export function resolveMaterial(
  material: PhysicsColliderDef["material"] | undefined,
  overrides: Pick<PhysicsColliderDef, "friction" | "restitution" | "density">,
  fallback: { friction: number; restitution: number },
) {
  const base = typeof material === "string" ? PHYSICS_MATERIAL_PRESETS[material] : (material ?? {});

  return {
    friction: overrides.friction ?? base.friction ?? fallback.friction,
    restitution: overrides.restitution ?? base.restitution ?? fallback.restitution,
    // A preset name gives no density: the presets all hold 1, the default of a solid.
    density: overrides.density ?? (typeof material === "string" ? undefined : material?.density),
  };
}

/**
 * Adds a collider to a rigid body based on a prefab definition.
 */
export function addPrefabCollider(
  service: Physics2DAPI,
  entityId: EntityId,
  collider: PhysicsColliderDef,
  colliderId?: number,
  defaultFriction = 0,
  defaultGroup?: PhysicsGroup,
): void {
  const material = resolveMaterial(collider.material, collider, {
    friction: defaultFriction,
    restitution: 0,
  });
  const colliderOpts: ColliderOptions = {
    restitution: material.restitution,
    friction: material.friction,
    isSensor: collider.isSensor ?? false,
    ...(material.density !== undefined ? { density: material.density } : {}),
    ...(colliderId !== undefined ? { colliderId } : {}),
  };

  if (__GWEN_DEV__) {
    if ("layer" in collider) Object.assign(colliderOpts, { layer: collider.layer });
    if ("mask" in collider) Object.assign(colliderOpts, { mask: collider.mask });
  }
  const group = collider.group ?? defaultGroup;
  if (group !== undefined) colliderOpts.group = group;

  if (collider.offsetX !== undefined) {
    colliderOpts.offsetX = collider.offsetX;
  }
  if (collider.offsetY !== undefined) {
    colliderOpts.offsetY = collider.offsetY;
  }

  if (collider.shape === "ball") {
    if (collider.radius === undefined) {
      throw new GwenError(
        Physics2DErrorCodes.INVALID_COLLIDER,
        `Invalid collider config: shape="ball" requires \`radius\` (collider id: ${collider.id ?? "<unnamed>"}).`,
      );
    }
    service.addBallCollider(entityId, collider.radius, colliderOpts);
    return;
  }

  if (collider.shape === "box") {
    if (collider.hw === undefined || collider.hh === undefined) {
      throw new GwenError(
        Physics2DErrorCodes.INVALID_COLLIDER,
        `Invalid collider config: shape="box" requires both \`hw\` and \`hh\` (collider id: ${collider.id ?? "<unnamed>"}).`,
      );
    }
    service.addBoxCollider(entityId, collider.hw, collider.hh, colliderOpts);
    return;
  }

  throw new GwenError(
    Physics2DErrorCodes.INVALID_COLLIDER,
    `Invalid collider shape \`${String(collider.shape)}\` (collider id: ${collider.id ?? "<unnamed>"}).`,
  );
}
