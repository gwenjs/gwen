/**
 * @file useBoxCollider() — attaches a box-shaped collider to the current entity.
 */
import type { BoxColliderOptions } from "@gwenjs/physics-core";
import type { BoxColliderHandle3D, Physics3DColliderOptions } from "../types/colliders";
import { usePhysics3D } from "../composables";
import { useEntityId } from "#gwen/actor";
import { nextColliderId } from "./collider-id";

/**
 * Attach a box-shaped collider to the current entity.
 *
 * Must be called after {@link useStaticBody} or {@link useDynamicBody} has
 * registered the body for this entity.
 *
 * @param options - Box dimensions and optional material, friction, restitution, sensor and layer config.
 * @returns A {@link BoxColliderHandle3D} with a stable `colliderId` and a `remove()` method.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 *
 * @example
 * ```typescript
 * const PlatformActor = defineActor(PlatformPrefab, () => {
 *   useStaticBody()
 *   useBoxCollider({ w: 10, h: 1, d: 2 })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useBoxCollider(options: BoxColliderOptions<"3d">): BoxColliderHandle3D {
  const physics = usePhysics3D();
  const entityId = useEntityId("useBoxCollider");
  const colliderId = nextColliderId();

  const collider: Physics3DColliderOptions = {
    shape: {
      type: "box",
      halfX: options.w / 2,
      halfY: options.h / 2,
      halfZ: (options.d ?? options.w) / 2,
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
