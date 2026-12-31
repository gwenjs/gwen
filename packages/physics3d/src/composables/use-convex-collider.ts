/**
 * @file useConvexCollider() — attaches a convex hull collider to the current entity.
 *
 * **3D only — not available in \@gwenjs/physics2d.**
 *
 * A convex collider computes the convex hull of a point cloud. It is significantly
 * cheaper than a trimesh collider and suitable for dynamic bodies when primitive
 * shapes (box, sphere, capsule) do not approximate the geometry closely enough.
 */
import type { PhysicsGroup } from "@gwenjs/physics-core";
import { useEntityId } from "#gwen/actor";
import { usePhysics3D } from "../composables";
import { useActorBody3D } from "../plugin/actor-body";
import { checkZoneDensity } from "../plugin/density-warning";
import type { ConvexColliderHandle3D } from "../types/colliders";

/**
 * Options for configuring a convex hull 3D collider.
 *
 * **3D only — not available in \@gwenjs/physics2d.**
 */
export interface ConvexColliderOptions {
  /**
   * Flat array of vertex positions in metres.
   * Layout: `[x0, y0, z0, x1, y1, z1, ...]`.
   * The Rapier3D engine computes the convex hull automatically.
   * Length must be a multiple of 3. The array is copied at the call.
   */
  vertices: Float32Array;
  /** Events only, holds nothing. @default false */
  sensor?: boolean;
  /** Renamed to `sensor`. */
  isSensor?: never;
  /** A group of `defineCollisions`. */
  group?: PhysicsGroup;
  /**
   * In kg/m³, 0 or more. On an actor, a `density` above 0 only says that the zone counts, for the
   * centre and the turn: each shape counts the same per volume. The weight stays the `mass` of
   * the body, 1 kg with none, so `0.1` and `5` give the same. A zone at 0 changes nothing.
   *
   * The number is in kg/m³ only for the colliders of the service. A solid of an actor ignores it,
   * with the dev warning `PHYSICS3D:DENSITY_IGNORED`. A solid on a body of `physics.createBody`
   * reads it. A zone with NaN, infinite or negative throws `PHYSICS3D:INVALID_COLLIDER`.
   */
  density?: number;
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
 * Attach a convex hull collider to the current entity.
 *
 * **3D only — not available in \@gwenjs/physics2d.**
 *
 * The hull goes on the one body of the actor, in any order with the body composable. With none,
 * that body is static, at the actor's node. A hull takes no offset: give the vertices their place.
 *
 * @param options - Vertex point cloud and optional material, friction, restitution, `sensor`,
 *   `density`, group config.
 * @returns A {@link ConvexColliderHandle3D} whose `colliderId` is its index in the actor.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} When the build of the body refuses the hull (`PHYSICS3D:INVALID_SHAPE`,
 *   `PHYSICS3D:INVALID_COLLIDER`), as `addCollider` of the service does.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const CrateActor = defineActor(CratePrefab, () => {
 *   useConvexCollider({ vertices: cratePoints })
 *   useDynamicBody({ mass: 50 })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useConvexCollider(options: ConvexColliderOptions): ConvexColliderHandle3D {
  const physics = usePhysics3D();
  // Outside an actor, the error names this composable.
  useEntityId("useConvexCollider");

  const { vertices, sensor: isSensor = false, ...hull } = options;
  checkZoneDensity(isSensor, hull.density);
  // A copy: the body is built later, and again at each rebuild.
  const shape = { type: "convex", vertices: new Float32Array(vertices) } as const;
  return useActorBody3D(physics, "useConvexCollider").add({ ...hull, shape, isSensor });
}
