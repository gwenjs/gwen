/**
 * @file useCapsuleCollider() — attaches a capsule-shaped collider to the current entity.
 */
import type { LayerSelector } from "@gwenjs/physics-core";
import type { CapsuleColliderHandle3D, Physics3DColliderOptions } from "../types";
import { usePhysics3D } from "../composables";
import { _getActorEntityId } from "@gwenjs/core/internal";
import { nextColliderId } from "./collider-id";

/**
 * Options for configuring a capsule-shaped 3D collider.
 */
export interface CapsuleColliderOptions3D {
  /** Capsule radius in metres. */
  radius: number;
  /**
   * Full height of the capsule cylinder in metres (half-extent = height / 2).
   * Does not include the two hemispherical end-caps.
   */
  height: number;
  /**
   * Primary axis of the capsule.
   * @default 'y'
   */
  axis?: "x" | "y" | "z";
  /** Local-space X offset of the collider centre relative to the body origin. */
  offsetX?: number;
  /** Local-space Y offset of the collider centre relative to the body origin. */
  offsetY?: number;
  /** Local-space Z offset of the collider centre relative to the body origin. */
  offsetZ?: number;
  /** Mark as sensor — generates events but no physical response. @default false */
  isSensor?: boolean;
  /** Collision layer. A number is a raw bitmask, a string is a name, an array is OR-ed. */
  layer?: LayerSelector;
  /** Collision mask. Same shapes as `layer`. */
  mask?: LayerSelector;
  /**
   * Material preset name. Built-in names are `default`, `ice`, `rubber`, and `metal`.
   * An unknown name throws `PHYSICS3D:UNKNOWN_MATERIAL`. Resolved on the WASM backend only.
   */
  material?: string;
  /**
   * Surface friction coefficient (≥ 0). An explicit number, `0` included, overrides the
   * `material` preset friction. Left out, the preset (or `default`) applies.
   */
  friction?: number;
  /**
   * Bounciness, `0` for none. An explicit number, `0` included, overrides the `material`
   * preset restitution. Left out, the preset (or `default`) applies.
   */
  restitution?: number;
}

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
export function useCapsuleCollider(options: CapsuleColliderOptions3D): CapsuleColliderHandle3D {
  const physics = usePhysics3D();
  const entityId = _getActorEntityId("useCapsuleCollider");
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
