import type { CollisionContact, SensorState } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";

export type { CollisionContact, SensorState };

// ─── Plugin hooks ──────────────────────────────────────────────────────────────

/**
 * `physics3d:body-disabled` payload.
 * The plugin emits this after a step that disabled a body, including one Rapier quarantined.
 */
export interface Physics3DBodyDisabled {
  readonly entity: EntityId;
  readonly reason: "non-finite" | "out-of-bounds" | "velocity";
}

/**
 * Hooks emitted by the Physics3D plugin.
 *
 * `physics:collision` and `physics:sensor:changed` come from `@gwenjs/physics-core`.
 * Register the package hook via `engine.hooks.hook('physics3d:body-disabled', ...)`.
 */
export interface Physics3DPluginHooks {
  /**
   * Fired when a step disables a body: a dynamic body that left the accepted world, or a body Rapier quarantined.
   * `reason` is `non-finite`, `out-of-bounds` or `velocity`.
   */
  "physics3d:body-disabled": (payload: Physics3DBodyDisabled) => void;
}
