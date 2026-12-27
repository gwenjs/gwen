/**
 * Configuration normalization for the Physics3D plugin.
 */

import type { Vec3 } from "@gwenjs/math";
import { GwenConfigError, formatReceived, type GwenConfigIssue } from "@gwenjs/schema";
import type { Physics3DConfig, QualityPreset, ResolvedPhysics3DConfig } from "./types/config";

export { QUALITY_PRESET_CODE } from "./types/config";

/** Full default gravity. A caller-supplied object is stored as given. */
const DEFAULT_GRAVITY = { x: 0, y: -9.81, z: 0 };

/** A missing component uses DEFAULT_GRAVITY (`packages/physics3d/src/config.ts:21`). */
export function readGravityAxis(gravity: Partial<Vec3>, key: "x" | "y" | "z"): number {
  const value = gravity[key];
  if (value !== undefined) return value;
  return DEFAULT_GRAVITY[key];
}

/** Fully-resolved default configuration values. */
export const DEFAULT_PHYSICS3D_CONFIG: ResolvedPhysics3DConfig = {
  gravity: DEFAULT_GRAVITY,
  maxEntities: 10_000,
  qualityPreset: "medium",
  debug: false,
  coalesceEvents: true,
  maxLinearVelocity: 400,
};

/**
 * Normalize a partial `Physics3DConfig` into a fully-resolved config.
 *
 * Missing fields are filled with {@link DEFAULT_PHYSICS3D_CONFIG} values.
 * The stored gravity object is kept as given. Its components are not filled in.
 *
 * @param config - Partial configuration from the plugin constructor.
 * @returns A fully-resolved configuration object.
 * @throws {GwenConfigError} If `maxLinearVelocity` is not finite or not positive.
 */
export function normalizePhysics3DConfig(config: Physics3DConfig = {}): ResolvedPhysics3DConfig {
  const qualityPreset: QualityPreset =
    config.qualityPreset ?? DEFAULT_PHYSICS3D_CONFIG.qualityPreset;

  if (
    config.maxLinearVelocity !== undefined &&
    (!Number.isFinite(config.maxLinearVelocity) || config.maxLinearVelocity <= 0)
  ) {
    throw new GwenConfigError("maxLinearVelocity", config.maxLinearVelocity, {
      hint: "Must be finite and greater than 0. The default is 400.",
    });
  }

  return {
    gravity: config.gravity ?? DEFAULT_PHYSICS3D_CONFIG.gravity,
    maxEntities: config.maxEntities ?? DEFAULT_PHYSICS3D_CONFIG.maxEntities,
    qualityPreset,
    debug: config.debug ?? DEFAULT_PHYSICS3D_CONFIG.debug,
    coalesceEvents: config.coalesceEvents ?? DEFAULT_PHYSICS3D_CONFIG.coalesceEvents,
    maxLinearVelocity: config.maxLinearVelocity ?? DEFAULT_PHYSICS3D_CONFIG.maxLinearVelocity,
  };
}

/** A `layers` other than `undefined` uses path `layers`, in every build. */
export function checkPhysics3DConfig(config: Readonly<Physics3DConfig>): GwenConfigIssue[] {
  if (!("layers" in config) || config.layers === undefined) return [];
  return [
    {
      path: "layers",
      expected: "no value: use `defineCollisions`",
      received: formatReceived(config.layers),
      owner: "@gwenjs/physics3d",
    },
  ];
}
