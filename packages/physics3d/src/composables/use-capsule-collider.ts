/**
 * @file useCapsuleCollider() — attaches a capsule-shaped collider to the current entity.
 */
import type { CapsuleColliderOptions } from "@gwenjs/physics-core";
import type { CapsuleColliderHandle3D, Physics3DColliderOptions } from "../types/colliders";
import { usePhysics3D } from "../composables";
import { useEntityId } from "#gwen/actor";
import { nextColliderId } from "./collider-id";

/**
 * Attach a capsule-shaped collider to the current entity.
 *
 * A capsule is ideal for character controllers because it avoids snagging on
 * flat surfaces that boxes encounter at corners.
 *
 * Must be called after {@link useStaticBody} or {@link useDynamicBody} has
 * registered the body for this entity.
 *
 * @param options - Capsule dimensions and optional material, friction, restitution, sensor and layer config.
 * @returns A {@link CapsuleColliderHandle3D} with a stable `colliderId` and a `remove()` method.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 *
 * @example
 * ```typescript
 * const CharacterActor = defineActor(CharacterPrefab, () => {
 *   useDynamicBody({ mass: 80, linearDamping: 0.5 })
 *   useCapsuleCollider({ radius: 0.4, height: 1.8 })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useCapsuleCollider(options: CapsuleColliderOptions<"3d">): CapsuleColliderHandle3D {
  const physics = usePhysics3D();
  const entityId = useEntityId("useCapsuleCollider");
  const colliderId = nextColliderId();

  // axis is stored for future WASM bridge use; the current bridge uses Y-up by default
  void options.axis;

  const collider: Physics3DColliderOptions = {
    shape: {
      type: "capsule",
      radius: options.radius,
      halfHeight: options.height / 2,
    },
    colliderId,
    ...(options.offsetX !== undefined ? { offsetX: options.offsetX } : {}),
    ...(options.offsetY !== undefined ? { offsetY: options.offsetY } : {}),
    ...(options.offsetZ !== undefined ? { offsetZ: options.offsetZ } : {}),
    ...(options.isSensor !== undefined ? { isSensor: options.isSensor } : {}),
    ...(options.layer !== undefined ? { layer: options.layer } : {}),
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
    ...(options.material !== undefined ? { material: options.material } : {}),
    ...(options.friction !== undefined ? { friction: options.friction } : {}),
    ...(options.restitution !== undefined ? { restitution: options.restitution } : {}),
  };
  physics.addCollider(entityId, collider);

  return {
    get colliderId() {
      return colliderId;
    },
    remove() {
      physics.removeCollider(entityId, colliderId);
    },
  };
}
