import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenEngine } from "@gwenjs/core";
import type { ComponentDef, LiveQuery, EntityAccessor } from "@gwenjs/core/system";
import type { Physics2DAPI, SensorState } from "./types";
import type {} from "./augment";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Physics2DErrorCodes } from "./errors";
import { kinematicBodyCheckOf, type KinematicBodyCheck } from "./internal/body-owner";

/**
 * A minimal 2D vector with `x` and `y` numeric coordinates.
 * Used when reading position data from the ECS component store.
 */
interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/**
 * Narrows an `unknown` value to {@link Vec2}.
 *
 * @param v - The value to test.
 * @returns `true` when `v` is a non-null object that has numeric `x` and `y` fields.
 * @internal
 */
function isVec2(v: unknown): v is Vec2 {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof Reflect.get(v, "x") === "number" &&
    typeof Reflect.get(v, "y") === "number"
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
 * every frame via a live entity query.
 *
 * The plugin subscribes to the ECS world via `engine.createLiveQuery` during `setup`,
 * so only entities that carry the configured position component are ever visited —
 * O(matched) instead of O(all entities). It skips an entity that has no body. It also skips a
 * body that is not kinematic (fixed or dynamic): physics drives those, so no error is published.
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
  if (Reflect.has(options, "pixelsPerMeter")) {
    throw new GwenError(
      Physics2DErrorCodes.INVALID_OPTION,
      "pixelsPerMeter is set on Physics2DPlugin, not here.",
      { composable: "createPhysicsKinematicSyncSystem" },
    );
  }
  const _positionComponent = options.positionComponent;

  return definePlugin(() => {
    let _physics: Physics2DAPI | null = null;
    let _isKinematic: KinematicBodyCheck | null = null;
    let _liveQuery: LiveQuery<EntityAccessor<readonly ComponentDef[]>> | null = null;
    let _offBeforeUpdate: (() => void) | null = null;

    return {
      /** Unique plugin identifier consumed by the engine registry. */
      name: "PhysicsKinematicSyncSystem",
      requires: { services: ["physics2d"] },

      /**
       * Initialises the plugin: resolves the Physics2D service and registers a
       * live query so only matching entities are visited each frame.
       *
       * @param engine - The running GWEN engine instance.
       */
      setup(engine: GwenEngine): void {
        const physics = engine.inject("physics2d");
        _physics = physics;
        // The plugin's check reads its body and kind maps. A service it did not make answers
        // `getBodyKind`, which is `undefined` for an entity with no body.
        _isKinematic =
          kinematicBodyCheckOf(physics) ??
          ((id: EntityId) => physics.getBodyKind(id) === "kinematic");

        const queried = _positionComponent;
        _liveQuery = engine.createLiveQuery([queried]);

        _offBeforeUpdate = engine.hooks.hook("engine:before-update", (_dt: number): void => {
          if (!_physics || !_liveQuery || !_isKinematic) return;

          for (const entity of _liveQuery) {
            if (!_isKinematic(entity.id)) continue;
            const rawPos: unknown = entity.get(queried);
            if (!isVec2(rawPos)) continue;

            _physics.setKinematicPosition(entity.id, rawPos.x, rawPos.y);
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
        _physics = null;
        _isKinematic = null;
        _liveQuery = null;
      },
    };
  })();
}

// ─── Platformer grounded helper ──────────────────────────────────────────────

/**
 * Opaque sensor identifier for the foot sensor in platformer games.
 *
 * Collider IDs in this range (`0xf000`–`0xf0ff`) are reserved for
 * GWEN built-in sensor helpers.
 *
 * @since 1.0.0
 */
export const SENSOR_ID_FOOT = 0xf007;

/**
 * Configuration options for {@link createPlatformerGroundedSystem}.
 *
 * @since 1.0.0
 */
export interface PlatformerGroundedSystemOptions {
  /**
   * Sensor collider ID used to detect ground contacts.
   * @default SENSOR_ID_FOOT (0xf007)
   */
  sensorId?: number;
}

/**
 * Creates a tree-shakable helper that derives `isGrounded` and `getSensorState`
 * from a foot-sensor collider registered on the entity's rigid body.
 *
 * This helper is intentionally **not** a full plugin — it is a thin wrapper over
 * the Physics2D sensor API designed to be composed inside your own game system.
 *
 * @param options - Physics API reference and optional sensor ID override.
 * @returns An object with `isGrounded(entityId)` and `getSensorState(entityId)`.
 *
 * @example
 * ```typescript
 * import { createPlatformerGroundedSystem } from '@gwenjs/physics2d'
 * import { defineSystem, onUpdate } from '@gwenjs/core'
 * import { usePhysics2D } from '@gwenjs/physics2d'
 *
 * export const playerSystem = defineSystem(() => {
 *   const physics = usePhysics2D()
 *   const grounded = createPlatformerGroundedSystem({ physics })
 *
 *   onUpdate(() => {
 *     if (grounded.isGrounded(playerId)) {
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
  const { physics } = options;
  const sensorId = options.sensorId ?? SENSOR_ID_FOOT;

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
