/**
 * @file useHeightfieldCollider() — attaches a grid-based heightfield collider
 * to the current entity for efficient terrain collision.
 */
import type { LayerSelector, PhysicsGroup } from "@gwenjs/physics-core";
import type { HeightfieldColliderHandle3D, Physics3DColliderOptions } from "../types/colliders";
import { usePhysics3D } from "../composables";
import { onDestroy, useEntityId } from "#gwen/actor";
import { bodyIdOf, useActorBody3D } from "../plugin/actor-body";
import type { MeshHook } from "../plugin/actor-mesh";
import { addColliderImpl } from "../plugin/collider-management";
import { entitySlot } from "../plugin/entity-owner";
import { bvhKey, type PluginContext } from "../plugin/plugin-context";

/**
 * Options for configuring a grid-based heightfield 3D collider.
 */
export interface HeightfieldColliderOptions {
  /**
   * Row-major flat array of `rows × cols` height values.
   * Index `[r * cols + c]` gives the height at row `r`, column `c`.
   */
  heights: Float32Array;
  /** Number of rows (Z axis). Must be ≥ 2. */
  rows: number;
  /** Number of columns (X axis). Must be ≥ 2. */
  cols: number;
  /** World-space width of the entire heightfield in metres. @default 1 */
  scaleX?: number;
  /** World-space maximum height multiplier in metres. @default 1 */
  scaleY?: number;
  /** World-space depth of the entire heightfield in metres. @default 1 */
  scaleZ?: number;
  /** Surface friction coefficient (≥ 0). @default 0.5 */
  friction?: number;
  /** Bounciness [0, 1]. @default 0 */
  restitution?: number;
  /** Collision layer. A number is a raw bitmask, a string is a name, an array is OR-ed. */
  layer?: LayerSelector;
  /** Collision mask. Same shapes as `layer`. */
  mask?: LayerSelector;
  /** A group of `defineCollisions`. It wins over `layer` and `mask`, and those of the body. */
  group?: PhysicsGroup;
  /**
   * Material preset name. Built-in names are `default`, `ice`, `rubber`, and `metal`.
   * An unknown name throws `PHYSICS3D:UNKNOWN_MATERIAL`. Resolved on the WASM backend only.
   */
  material?: string;
}

/**
 * Attach a grid-based heightfield collider to the current entity.
 *
 * The heightfield is 40× more memory-efficient than a trimesh for regular
 * terrain grids. Use it for open-world terrain, RTS maps, and racing tracks.
 *
 * The field goes on the one body of the actor, in any order with the body composable, and
 * takes its `layer` and `mask` as default. With no body composable, that body is static, at
 * the actor's node. It takes no offset and is never a sensor.
 *
 * @param options - Grid dimensions, height data, scale, and optional material config.
 * @returns A {@link HeightfieldColliderHandle3D}: the collider of the actor, whose `colliderId`
 *   is its index, with `update()` for deformable terrain. `heights` is copied at the call.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} When the build of the body refuses the field (`PHYSICS3D:INVALID_SHAPE`,
 *   `PHYSICS3D:INVALID_COLLIDER`): the spawn or `enable()` throws and no body stays.
 *
 * @example
 * ```typescript
 * const ROWS = 64;
 * const COLS = 64;
 * const heights = new Float32Array(ROWS * COLS).fill(0);
 *
 * const TerrainActor = defineActor(TerrainPrefab, () => {
 *   useStaticBody()
 *   const terrain = useHeightfieldCollider({
 *     heights,
 *     rows: ROWS,
 *     cols: COLS,
 *     scaleX: 128,
 *     scaleY: 20,
 *     scaleZ: 128,
 *   })
 *
 *   // Deform a single cell at runtime:
 *   onUpdate(() => {
 *     heights[32 * COLS + 32] += 0.01
 *     terrain.update(heights)
 *   })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useHeightfieldCollider(
  options: HeightfieldColliderOptions,
): HeightfieldColliderHandle3D {
  const physics = usePhysics3D();
  const entityId = useEntityId("useHeightfieldCollider");
  const { rows, cols, scaleX = 1, scaleY = 1, scaleZ = 1 } = options;
  const { friction, restitution, layer, mask, group, material } = options;
  // A copy: the body is built later, and again at each build.
  const heights = new Float32Array(options.heights);
  const shape = { type: "heightfield" as const, heights, rows, cols, scaleX, scaleY, scaleZ };

  /** The context, the options and the body of the last add. */
  let plugin: PluginContext | undefined;
  let added: Physics3DColliderOptions | undefined;
  let bodyId: number | undefined;
  /** The last `setGroup`: `added` still has the filter of its add. */
  let regrouped: PhysicsGroup | undefined;
  /** A refused `update()` left the collider out of the world. */
  let absent = false;
  let closed = false;
  let gone = false;

  const key = (): string => bvhKey(entitySlot(entityId), base.colliderId);
  const forget = (): void => {
    if (absent) plugin?._pendingBvhLoads.delete(key());
    absent = false;
  };
  /** Kept as a mesh that has not landed: the record then writes nothing to the world for it. */
  const markAbsent = (): void => {
    plugin?._pendingBvhLoads.set(key(), {
      colliderId: -1, // `_getBvhLoadState` never answers with it.
      ac: new AbortController(),
      ready: Promise.resolve(),
      reject: () => undefined,
      body: plugin.bodyByEntity.get(entitySlot(entityId)),
      landed: false,
    });
    absent = true;
  };

  const add: MeshHook = (ctx, id, colliderOptions) => {
    addColliderImpl(ctx, id, colliderOptions);
    forget();
    plugin = ctx;
    added = colliderOptions;
    bodyId = bodyIdOf(physics, id);
  };
  const record = useActorBody3D(physics);
  const base = record.add({
    ...{ shape, mesh: add, layer, mask, group },
    ...(friction === undefined ? {} : { friction }),
    ...(restitution === undefined ? {} : { restitution }),
    ...(material === undefined ? {} : { material }),
  });
  onDestroy(() => {
    gone = true;
    forget();
  });

  return {
    colliderId: base.colliderId,
    isSensor: false,
    get enabled() {
      return base.enabled;
    },
    set enabled(enabled) {
      base.enabled = enabled;
    },
    setMaterial: (next) => base.setMaterial(next),
    setGroup(next) {
      base.setGroup(next);
      regrouped = next;
    },
    get touching() {
      return base.touching;
    },
    onEnter: base.onEnter,
    onExit: base.onExit,
    remove() {
      closed = true;
      base.remove();
      forget();
    },
    update(newHeights) {
      if (closed) return;
      const previous = shape.heights;
      shape.heights = new Float32Array(newHeights);
      // With no body in the world, only the heights of the next build change. A gone actor,
      // or a body the service removed, gets the answer of the service.
      const inWorld = bodyId !== undefined && bodyIdOf(physics, entityId) === bodyId;
      if (!gone && !inWorld && !(added && record.active)) return;
      physics.removeCollider(entityId, base.colliderId);
      try {
        if (!physics.addCollider(entityId, added ?? { shape })) return;
      } catch (error: unknown) {
        if (!gone) {
          shape.heights = previous;
          markAbsent();
        }
        throw error;
      }
      forget();
      // Rapier added it enabled, with the material and the filter of its first add.
      const { enabled } = base;
      base.enabled = enabled;
      if (regrouped) base.setGroup(regrouped);
      base.setMaterial({});
    },
  };
}
