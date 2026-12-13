import type { EntityId } from "@gwenjs/schema";
import type { Physics2DAPI, Physics2DPose } from "../types/index";

/**
 * Scratch pose for {@link moveKinematicByVelocity}, shared by every engine and call.
 * `pos.x` and `pos.y` are read into the arguments before `setKinematicPosition` runs.
 * `pose` is passed only to `getPosition`, so no call sees a pose another one left.
 * It would break only with a `Physics2DAPI` implementation that keeps `out` after it returns.
 */
const pose: Physics2DPose = { x: 0, y: 0, rotation: 0 };

/**
 * Move a kinematic body by integrating velocity over delta time.
 *
 * Reads the current position via `getPosition` into a reused object, so a call allocates no pose,
 * computes the new position as `pos + velocity * dt`, then calls `setKinematicPosition`. This is a
 * genre-agnostic primitive usable for top-down, shmup, or any other actor style.
 *
 * **No-op conditions:**
 * - `dt <= 0` or non-finite `dt`
 * - no body registered for the given slot
 *
 * @throws {GwenError} `PHYSICS2D:BODY_NOT_KINEMATIC` from `setKinematicPosition` when the body is
 * fixed or dynamic.
 *
 * @param physics - Physics2D service instance.
 * @param entityId - Packed EntityId of the entity to move.
 * @param velocity - Desired velocity vector in world units per second.
 * @param dt - Delta time in seconds. Must be positive.
 *
 * @example
 * ```ts
 * // In a top-down system:
 * moveKinematicByVelocity(physics, slot, { x: input.x * SPEED, y: input.y * SPEED }, dt);
 * ```
 */
export function moveKinematicByVelocity(
  physics: Physics2DAPI,
  entityId: EntityId,
  velocity: { x: number; y: number },
  dt: number,
): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const pos = physics.getPosition(entityId, pose);
  if (!pos) return;
  physics.setKinematicPosition(entityId, pos.x + velocity.x * dt, pos.y + velocity.y * dt);
}

/**
 * Apply an impulse in a given direction, normalizing the direction vector first.
 *
 * The `direction` vector is normalized internally before scaling by `magnitude`,
 * so callers can pass un-normalized input vectors (e.g. raw joystick or tile offsets).
 *
 * **No-op conditions:**
 * - `direction` is a zero vector
 * - `magnitude` is `0` or non-finite
 * - `direction` components are non-finite
 *
 * Outside the no-op conditions, throws `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no
 * rigid body, as `Physics2DAPI.applyImpulse` does.
 *
 * @param physics - Physics2D service instance.
 * @param entityId - Packed EntityId of the entity.
 * @param direction - Direction vector. Will be normalized. Zero vector is ignored.
 * @param magnitude - Impulse magnitude in N·s.
 *
 * @example
 * ```ts
 * // Knockback on hit:
 * applyDirectionalImpulse(physics, slot, { x: -1, y: 0.3 }, KNOCKBACK_FORCE);
 * ```
 */
export function applyDirectionalImpulse(
  physics: Physics2DAPI,
  entityId: EntityId,
  direction: { x: number; y: number },
  magnitude: number,
): void {
  const len = Math.hypot(direction.x, direction.y);
  if (len === 0 || !Number.isFinite(len) || !Number.isFinite(magnitude) || magnitude === 0) return;
  const nx = direction.x / len;
  const ny = direction.y / len;
  physics.applyImpulse(entityId, nx * magnitude, ny * magnitude);
}
