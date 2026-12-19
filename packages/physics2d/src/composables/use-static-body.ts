/**
 * @file useStaticBody() — registers a static (non-moving) physics body for the current actor.
 */
import { useEntityId } from "#gwen/actor";
import { BodyLifecycle } from "@gwenjs/physics-core";
import { useEngine } from "#gwen/core";
import type { StaticBodyHandle, ColliderOptions } from "../types/index";
import type { StaticBodyOptions } from "@gwenjs/physics-core";
import { usePhysics2D } from "../composables";
import { ShapeComponent } from "../shape-component";
import { followPoolLife } from "./body-slot";

/**
 * Registers the current actor's entity as a static (non-moving) physics body.
 *
 * Must be called inside a `defineActor()` factory function so that the entity ID
 * can be resolved from the active actor spawn context. The body starts at the pose of the
 * actor's transform (`placeActor({ at })`, `useTransform()`).
 *
 * @param options - Optional body and collider configuration.
 * @returns A {@link StaticBodyHandle} for enabling/disabling the body at runtime.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 *
 * @example
 * ```typescript
 * const GroundActor = defineActor(GroundPrefab, () => {
 *   const body = useStaticBody({ shape: 'box', layer: Layers.wall })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useStaticBody(options: StaticBodyOptions<"2d"> = {}): StaticBodyHandle {
  const engine = useEngine("useStaticBody");
  const physics = usePhysics2D();
  const entityId = useEntityId("useStaticBody");

  // Stored creation options so enable() can re-register the body after disable().
  const colliderOpts: ColliderOptions = {
    ...(options.isSensor !== undefined ? { isSensor: options.isSensor } : {}),
    ...(options.layer !== undefined ? { layer: options.layer } : {}),
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
  };

  let _bodyHandle: number;

  /** Register the rigid body and collider with the physics system. */
  function _createBody(): void {
    // No pose: the body starts at the pose of the entity's transform.
    _bodyHandle = physics.addRigidBody(entityId, "fixed");

    // Read shared Shape component for dimensions — allows useShape() to set once per actor.
    const shapeData = engine.getComponent(entityId, ShapeComponent);

    // No Shape: a one-metre box or a ball of one-metre diameter, in world units.
    const half = physics.pixelsPerMeter / 2;
    if (options.shape === "ball") {
      const radius = shapeData?.radius && shapeData.radius > 0 ? shapeData.radius : half;
      physics.addBallCollider(entityId, radius, colliderOpts);
    } else {
      // Default to box collider for 'box', 'capsule', or unspecified shape
      const hw = shapeData?.w && shapeData.w > 0 ? shapeData.w / 2 : half;
      const hh = shapeData?.h && shapeData.h > 0 ? shapeData.h / 2 : half;
      physics.addBoxCollider(entityId, hw, hh, colliderOpts);
    }
  }

  const lifecycle = new BodyLifecycle(_createBody, () => physics.removeBody(entityId));
  followPoolLife(lifecycle);

  return {
    get bodyId() {
      return _bodyHandle;
    },
    get active() {
      return lifecycle.active;
    },
    enable() {
      // Re-registers the body so physics calls operate on a valid body handle.
      lifecycle.enable();
    },
    disable() {
      lifecycle.disable();
    },
    teleport(x: number, y: number) {
      if (!lifecycle.active) return;
      physics.teleportBody(entityId, x, y);
    },
  };
}
