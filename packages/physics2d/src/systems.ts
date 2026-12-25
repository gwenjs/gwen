import { definePlugin } from "@gwenjs/kit/plugin";
import { useQuery } from "#gwen/system";
import type { GwenEngine } from "#gwen/core";
import type { Physics2DAPI, SensorState } from "./types/index";
import type {} from "./augment";
import { GwenError, type ComponentDef, type EntityId } from "@gwenjs/schema";
import { Physics2DErrorCodes } from "./errors";
import { kinematicBodyCheckOf } from "./internal/body-owner";
import { uncheckedAt } from "@gwenjs/kit";

type NumberColumn = Float32Array | Float64Array | Int32Array | Uint32Array;

/**
 * Narrows a chunk column to an `f32`, `f64`, `i32` or `u32` column. A string or 64-bit field has
 * no column and a vector field is a group of columns, so the sync skips a chunk where `x` or `y`
 * is one of them.
 *
 * @param column - The `x` or `y` entry of a chunk's columns.
 * @returns `true` when `column` is an `f32`, `f64`, `i32` or `u32` column.
 * @internal
 */
function isNumberColumn(column: unknown): column is NumberColumn {
  return (
    column instanceof Float32Array ||
    column instanceof Float64Array ||
    column instanceof Int32Array ||
    column instanceof Uint32Array
  );
}

/**
 * Configuration options for {@link createPhysicsKinematicSyncSystem}.
 */
export interface PhysicsKinematicSyncSystemOptions {
  /**
   * ECS position component. Data must contain `{ x: number; y: number }`.
   * Pass the component definition. A string name is not accepted.
   */
  positionComponent: ComponentDef;
}

/**
 * Creates a reusable plugin that syncs ECS 2D positions into Rapier kinematic bodies
 * every frame.
 *
 * The plugin makes one chunk query with `useQuery` during `setup` and reads the `x` and `y`
 * columns of each chunk, so only entities that carry the configured position component are
 * visited. It allocates nothing per body in a frame where no body was spawned or despawned.
 * It skips a chunk whose `x` or `y` is not an `f32`, `f64`, `i32` or `u32` column, and an entity
 * that has no body. It also skips a body that is not kinematic (fixed or dynamic): physics drives
 * those, so no error is published.
 *
 * Body and collider lifecycle is managed separately by the prefab
 * `extensions.physics2d` block inside the `Physics2DPlugin`.
 *
 * `Physics2DPlugin` must be installed first, else `engine.use` rejects
 * `CORE:PLUGIN_DEPENDENCY_MISSING`.
 *
 * The `Position` value goes to the body as it is, in world units. The scale lives on the
 * plugin: set `pixelsPerMeter` on `Physics2DPlugin`, not here.
 *
 * @param options - The position component definition.
 * @returns A plugin object ready to register with `engine.use()`.
 * @throws {GwenError} Code `Physics2DErrorCodes.INVALID_OPTION` when `options` still holds
 *   `pixelsPerMeter`, which the plugin owns now.
 * @throws {GwenError} Code `Physics2DErrorCodes.POSITION_COMPONENT_REQUIRED` when
 *   `positionComponent` is missing. The check runs at this call, not at `engine.use`.
 *   The parameter is typed optional. `positionComponent` is still required at runtime.
 *
 * @example
 * ```typescript
 * import { createPhysicsKinematicSyncSystem } from '@gwenjs/physics2d'
 *
 * engine.use(
 *   createPhysicsKinematicSyncSystem({ positionComponent: Position })
 * )
 * ```
 *
 * @since 1.0.0
 */
export function createPhysicsKinematicSyncSystem(options?: PhysicsKinematicSyncSystemOptions) {
  if (options === undefined || options.positionComponent === undefined) {
    throw new GwenError(
      Physics2DErrorCodes.POSITION_COMPONENT_REQUIRED,
      "positionComponent is required.",
      { composable: "createPhysicsKinematicSyncSystem" },
    );
  }
  if ("pixelsPerMeter" in options) {
    throw new GwenError(
      Physics2DErrorCodes.INVALID_OPTION,
      "pixelsPerMeter is set on Physics2DPlugin, not here.",
      { composable: "createPhysicsKinematicSyncSystem" },
    );
  }
  const _positionComponent = options.positionComponent;

  return definePlugin(() => {
    let _offBeforeUpdate: (() => void) | null = null;

    return {
      /** Unique plugin identifier consumed by the engine registry. */
      name: "PhysicsKinematicSyncSystem",
      requires: { services: ["physics2d"] },

      /**
       * Initialises the plugin: resolves the Physics2D service and makes the chunk query.
       *
       * @param engine - The running GWEN engine instance.
       */
      setup(engine: GwenEngine): void {
        const physics = engine.inject("physics2d");
        // The plugin's check reads its body and kind maps. A service it did not make answers
        // `getBodyKind`, which is `undefined` for an entity with no body.
        const isKinematic =
          kinematicBodyCheckOf(physics) ??
          ((id: EntityId) => physics.getBodyKind(id) === "kinematic");

        const queried = _positionComponent;
        const query = useQuery([queried]);

        _offBeforeUpdate = engine.hooks.hook("engine:before-update", (_dt: number): void => {
          for (const chunk of query) {
            const columns = chunk.get(queried);
            let xs = columns.x;
            let ys = columns.y;
            if (!isNumberColumn(xs) || !isNumberColumn(ys)) continue;
            for (let row = 0; row < chunk.count; row++) {
              // A body call can grow linear memory and detach the column views held above.
              if (xs.length === 0 || ys.length === 0) {
                const fresh = chunk.get(queried);
                const nextX = fresh.x;
                const nextY = fresh.y;
                if (!isNumberColumn(nextX) || !isNumberColumn(nextY)) break;
                xs = nextX;
                ys = nextY;
              }
              const id = chunk.entityId(row);
              if (!isKinematic(id)) continue;
              physics.setKinematicPosition(id, uncheckedAt(xs, row), uncheckedAt(ys, row));
            }
          }
        });
      },

      /**
       * Releases all references held by this plugin.
       * Must be called when the plugin is removed from the engine.
       */
      teardown(): void {
        if (_offBeforeUpdate) {
          _offBeforeUpdate();
          _offBeforeUpdate = null;
        }
      },
    };
  })();
}

// ─── Platformer grounded helper ──────────────────────────────────────────────

/**
 * Configuration options for {@link createPlatformerGroundedSystem}.
 *
 * @since 1.0.0
 */
export interface PlatformerGroundedSystemOptions {
  /**
   * Sensor collider ID used to detect ground contacts: the `colliderId` of the foot box.
   */
  sensorId: number;
}

/**
 * Creates a tree-shakable helper that derives `isGrounded` and `getSensorState`
 * from a foot-sensor collider registered on the entity's rigid body.
 *
 * This helper is intentionally **not** a full plugin — it is a thin wrapper over
 * the Physics2D sensor API designed to be composed inside your own game system.
 *
 * @param options - Physics API reference and foot sensor ID. `sensorId` is required.
 * @returns An object with `isGrounded(entityId)` and `getSensorState(entityId)`.
 *
 * @example
 * ```typescript
 * import {
 *   createPlatformerGroundedSystem,
 *   useBoxCollider,
 *   useCapsuleCollider,
 *   useDynamicBody,
 *   usePhysics2D,
 * } from '@gwenjs/physics2d'
 * import { defineActor, useEntityId } from '@gwenjs/core/actor'
 * import { onUpdate } from '@gwenjs/core/system'
 *
 * export const Player = defineActor(PlayerPrefab, () => {
 *   useDynamicBody({ fixedRotation: true })
 *   useCapsuleCollider({ radius: 8, height: 32, friction: 0 })
 *   const foot = useBoxCollider({ w: 12, h: 4, offsetY: 18, sensor: true })
 *   const physics = usePhysics2D()
 *   const grounded = createPlatformerGroundedSystem({ physics, sensorId: foot.colliderId })
 *   const id = useEntityId()
 *   onUpdate(() => {
 *     if (grounded.isGrounded(id)) {
 *       // allow jump
 *     }
 *   })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function createPlatformerGroundedSystem(
  options: PlatformerGroundedSystemOptions & { physics: Physics2DAPI },
) {
  const { physics, sensorId } = options;

  return {
    /**
     * Returns `true` if the entity's foot sensor is currently touching ground.
     *
     * @param entityId - The entity whose foot sensor to check.
     * @returns `true` when at least one contact is active on the foot sensor.
     */
    isGrounded(entityId: EntityId): boolean {
      return physics.getSensorState(entityId, sensorId).isActive;
    },

    /**
     * Returns the full sensor state for the entity's foot sensor.
     *
     * @param entityId - The entity whose foot sensor state to read.
     * @returns A {@link SensorState} snapshot for the configured foot sensor.
     */
    getSensorState(entityId: EntityId): SensorState {
      return physics.getSensorState(entityId, sensorId);
    },
  };
}
