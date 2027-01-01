// ─── Config ───────────────────────────────────────────────────────────────────

import type { PhysicsConfigBase } from "@gwenjs/physics-core";

export type { QualityPreset } from "@gwenjs/physics-core";
export { QUALITY_PRESET_CODE } from "@gwenjs/physics-core";

export type PhysicsEventMode = "pull" | "hybrid";

/**
 * 2D plugin options. Gravity, quality and the speed cap come from
 * {@link PhysicsConfigBase}. Every length is in world units (the pixel at zoom 1).
 * Gravity defaults to `{ x: 0, y: 9.81 * pixelsPerMeter }` and the speed cap to
 * `400 * pixelsPerMeter`.
 */
export interface Physics2DConfig extends PhysicsConfigBase<"2d"> {
  /**
   * World units per metre. The world scales its solver tolerances with this value
   * (Rapier `length_unit`). Gravity and the speed cap defaults follow it. Set `1` to
   * write sizes in metres.
   * Must be a finite number above 0.
   * @default 50
   */
  pixelsPerMeter?: number;
  /**
   * Dev warnings `PHYSICS2D:SUSPECT_COLLIDER_SIZE`, `PHYSICS2D:SUSPECT_GRAVITY`,
   * `PHYSICS2D:TRANSFORM_OWNED_BY_BODY` and `PHYSICS2D:TILEMAP_KEY_SHARED`. `false` turns all
   * four off for this world. Production builds never log them, so they also skip the check that
   * this value is a boolean.
   * @default true
   */
  suspectWarnings?: boolean;
  /**
   * Collision event delivery mode.
   * - `pull`: first-class path via `getCollisionEventsBatch()`
   * - `hybrid`: pull + convenience hook dispatch in `onUpdate`
   * @default 'pull'
   */
  eventMode?: PhysicsEventMode;
  /**
   * CCD of the bodies with no `ccdEnabled` of their own. The option of a body wins.
   * A fast body already stops at static bodies; the option also stops it at kinematic and dynamic ones.
   * Two fast dynamic bodies that both take the world option pass through each other,
   * like two bodies with their own `ccdEnabled: true`.
   * Fast: more than half its thickness in one step.
   * @default `true` with `qualityPreset` `'high'` or `'esport'`, else `false`
   */
  ccdEnabled?: boolean;
}
