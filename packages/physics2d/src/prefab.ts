import type {
  PhysicsColliderDef,
  Physics2DPrefabExtension,
  ColliderOptions,
  Physics2DAPI,
} from "./types/index";
import { PHYSICS_MATERIAL_PRESETS } from "./types/index";
import type { LayerRegistry } from "@gwenjs/physics-core";
import { LAYER_ALL } from "./config";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Physics2DErrorCodes } from "./errors";

/**
 * Resolves a material definition from presets or overrides.
 */
export function resolveMaterial(
  material: PhysicsColliderDef["material"] | Physics2DPrefabExtension["material"] | undefined,
  overrides: Pick<PhysicsColliderDef, "friction" | "restitution" | "density">,
  fallback: { friction: number; restitution: number; density: number },
) {
  const base = typeof material === "string" ? PHYSICS_MATERIAL_PRESETS[material] : (material ?? {});

  return {
    friction: overrides.friction ?? base.friction ?? fallback.friction,
    restitution: overrides.restitution ?? base.restitution ?? fallback.restitution,
    density: overrides.density ?? base.density ?? fallback.density,
  };
}

/**
 * Adds a collider to a rigid body based on a prefab definition.
 */
export function addPrefabCollider(
  service: Physics2DAPI,
  entityId: EntityId,
  collider: PhysicsColliderDef,
  registry: LayerRegistry,
  colliderId?: number,
  defaultFriction = 0,
): void {
  const material = resolveMaterial(collider.material, collider, {
    friction: defaultFriction,
    restitution: 0,
    density: 1.0,
  });
  const colliderOpts: ColliderOptions = {
    restitution: material.restitution,
    friction: material.friction,
    isSensor: collider.isSensor ?? false,
    density: material.density,
    layer: collider.layer === undefined ? LAYER_ALL : registry.resolve(collider.layer, "layer"),
    mask: collider.mask === undefined ? LAYER_ALL : registry.resolve(collider.mask, "mask"),
    ...(colliderId !== undefined ? { colliderId } : {}),
  };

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
