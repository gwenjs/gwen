/**
 * The kinematic body check of each physics2d service, read by the kinematic sync system. Not
 * exported from a package entry. The plugin registers a check that reads its body and kind maps
 * directly, so the sync skips an entity that does not own a kinematic body without a service call
 * per entity.
 */
import type { GroupSelector, LayerRegistry } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";

import type { NormalizedPhysics2DConfig } from "../config";
import type { P2State } from "../plugin/plugin-context";
import type { Physics2DSurface } from "../plugin/wasm-surface";

/** `true` when `entityId` owns a KINEMATIC body in the world of one physics2d service. */
export type KinematicBodyCheck = (entityId: EntityId) => boolean;

// Keyed by the service object the plugin provides: `engine.inject` returns that same object.
// The entry goes away with the service, so dispose removes nothing.
const checks = new WeakMap<object, KinematicBodyCheck>();

/** The plugin registers the check of `service` once per install. @internal */
export function registerKinematicBodyCheck(service: object, check: KinematicBodyCheck): void {
  checks.set(service, check);
}

/** The check of `service`, or `undefined` for a service the plugin did not make. @internal */
export function kinematicBodyCheckOf(service: object): KinematicBodyCheck | undefined {
  return checks.get(service);
}

export interface BodySeam {
  readonly st: P2State;
  readonly surface: Physics2DSurface;
  readonly maskOf: (selector: GroupSelector | undefined, role: string) => number;
  readonly layers: LayerRegistry;
  readonly cfg: NormalizedPhysics2DConfig;
}

/** By service. The plugin sets it once per install. @internal */
export const bodySeams = new WeakMap<object, BodySeam>();
