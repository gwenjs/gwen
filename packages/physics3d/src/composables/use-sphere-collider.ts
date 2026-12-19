/**
 * @file useSphereCollider() — attaches a sphere-shaped collider to the current entity.
 */
import type { SphereColliderOptions } from "@gwenjs/physics-core";
import type { SphereColliderHandle3D, Physics3DColliderOptions } from "../types/colliders";
import { usePhysics3D } from "../composables";
import { useEntityId } from "#gwen/actor";
import { nextColliderId } from "./collider-id";

/**
 * Attach a sphere-shaped collider to the current entity.
 *
 * Must be called after {@link useStaticBody} or {@link useDynamicBody} has
 * registered the body for this entity.
 *
 * @param options - Sphere radius and optional material, friction, restitution, sensor and layer config.
 * @returns A {@link SphereColliderHandle3D} with a stable `colliderId` and a `remove()` method.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 *
 * @example
 * ```typescript
 * const BallActor = defineActor(BallPrefab, () => {
 *   useDynamicBody({ mass: 1 })
 *   useSphereCollider({ radius: 0.5 })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useSphereCollider(options: SphereColliderOptions<"3d">): SphereColliderHandle3D {
  const physics = usePhysics3D();
  const entityId = useEntityId("useSphereCollider");
  const colliderId = nextColliderId();

  const collider: Physics3DColliderOptions = {
    shape: {
      type: "sphere",
      radius: options.radius,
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
