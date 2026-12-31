/** @file useCharacterController() — the actor's kinematic body, moved as a 2D character. */
import { onDestroy, onDisable, useEntityId } from "#gwen/actor";
import type { Vec2 } from "@gwenjs/math";
import { ownerOf, ownsBody, type Contact2D } from "@gwenjs/physics-core";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";

import { usePhysics2D } from "../composables";
import { Physics2DErrorCodes } from "../errors";
import { useActorBody2D } from "../plugin/actor-body";
import { failExport } from "../plugin/wasm-errors";
import { seamOf, viewOf } from "./cast-ray";
import { createMeets } from "./character-meets";
import type { Physics2DAPI } from "../types/index";

/** `u32::MAX`: the ground has no entity, a tilemap chunk for one. */
const NONE = 0xffff_ffff;

/** For each service, what each of its heroes forgets when its body is removed. */
const removals = /* @__PURE__ */ new WeakMap<Physics2DAPI, Map<EntityId, () => void>>();

/**
 * The next body can have the raw handle of the removed one: only the call tells them apart.
 * `removeBody` is wrapped once for each service, at its first hero.
 */
function removalsOf(physics: Physics2DAPI): Map<EntityId, () => void> {
  const known = removals.get(physics);
  if (known !== undefined) return known;
  const heroes = new Map<EntityId, () => void>();
  const { removeBody } = physics;
  physics.removeBody = (id) => {
    removeBody(id);
    heroes.get(id)?.();
  };
  removals.set(physics, heroes);
  return heroes;
}

/** Options of {@link useCharacterController}. */
export interface CharacterControllerOpts {
  /** Steepest ground it walks on, in degrees. Default 45. */
  readonly slopeLimit?: number;
  /** Highest step it climbs, in world units. Default 0.35 times `pixelsPerMeter`. */
  readonly stepHeight?: number;
  /** How far down it sticks to the ground, in world units. Default 0.2 times `pixelsPerMeter`. */
  readonly snapToGround?: number;
}

/**
 * Handle returned by {@link useCharacterController}.
 * The three reads describe the ground at the end of the last `move()`. They are `false` and
 * `null` before the first one, and again after a `teleport()`, a disable, a pool release, a hot
 * swap or the plugin teardown.
 */
export interface UseCharacterControllerHandle {
  /** `true` on a ground no steeper than `slopeLimit`. */
  readonly grounded: boolean;
  /** Normal of that ground, `null` when not grounded. A new object for each move that is read. */
  readonly groundNormal: Vec2 | null;
  /** Entity of that ground. `null` when not grounded, or on a collider with no entity. */
  readonly groundEntity: EntityId | null;
  /**
   * Moves the body by `velocity * dt`, stopped and deflected by what it touches. It is there
   * after the next physics step: call it once per frame. Nothing while there is no live body.
   * A `dt` of 0, as in a pause, does nothing: the move that waits and the three reads stay.
   * @param velocity - Wanted velocity in world units per second. Add the gravity yourself.
   * @param dt - Frame time in seconds.
   * @throws {GwenError} `PHYSICS2D:NOT_INITIALIZED` after the plugin teardown, `INVALID_QUERY`
   * for a refused number, `COLLIDER_NOT_FOUND` for a body with no solid collider.
   */
  move(velocity: Vec2, dt: number): void;
  /**
   * Puts the body and the node at `(x, y)` at once, through a wall too. The angle is kept, and the
   * next `move()` starts from there. Nothing while the hero is disabled, released or destroyed.
   * @param x - Target X in world units, finite and within ±1e7.
   * @param y - Target Y in world units, finite and within ±1e7.
   * @throws {GwenError} `PHYSICS2D:INVALID_POSITION` for a refused number: the hero stays.
   * `CORE:ENGINE_DISPOSED` after the engine teardown.
   */
  teleport(x: number, y: number): void;
  /**
   * Adds a callback for each solid body the hero meets: dynamic, kinematic or static. A tilemap
   * chunk says nothing. It is called at the end of `move()`, once per entity, and again after the
   * two part. It stays for the life of the actor, pool reuses included. A `move()` made in a
   * callback forgets nobody.
   *
   * In one `move()`: what touches the hero at its start, by entity slot, then what the move hits.
   * At most 16 entities are met at each `move()`, the ground always.
   *
   * In a callback, a `despawn`, a `disable`, `physics.removeBody` or a `teleport` of the hero
   * stops the other meetings of that `move()`. A release to a pool ends at the end of the frame.
   *
   * @param cb - `contact` is a new object at each meeting, seen from the hero: `self` is its
   * collider and the normal points toward it.
   */
  onMeet(cb: (other: EntityId, contact: Contact2D) => void): void;
}

/**
 * Makes the current actor a character: a kinematic 2D body that the character controller moves.
 * Call it in a `defineActor()` factory, with a collider before or after it. It is the body of
 * the actor: another body composable beside it throws.
 * @param options - Ground, step and snap settings.
 * @returns A {@link UseCharacterControllerHandle}.
 * @throws {GwenError} `PHYSICS2D:BODY_ALREADY_EXISTS` with another body composable.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const hero = useCharacterController({ stepHeight: 8 })
 * useBoxCollider({ w: 16, h: 32 })
 * onUpdate((dt) => {
 *   // The signs flip when `gravity.y < 0`.
 *   velocity.y = hero.grounded ? (jump.isJustTriggered ? -300 : 0) : velocity.y + 900 * dt
 *   hero.move(velocity, dt)
 * })
 * ```
 */
export function useCharacterController(
  options: CharacterControllerOpts = {},
): UseCharacterControllerHandle {
  const physics = usePhysics2D();
  const entityId = useEntityId("useCharacterController");
  const seam = seamOf(physics);
  const { st, surface, cfg } = seam;
  const record = useActorBody2D(physics, "useCharacterController");
  record.declare({ kind: "kinematic" }, "useCharacterController");
  const slot = entityIndex(entityId);
  const limit = ((options.slopeLimit ?? 45) * Math.PI) / 180;
  const step = options.stepHeight ?? 0.35 * cfg.pixelsPerMeter;
  const snap = options.snapToGround ?? 0.2 * cfg.pixelsPerMeter;

  // The answer of the last move. A typed array: a fraction kept in a variable is boxed.
  const normal = new Float32Array(2);
  let walkable = false;
  let under: EntityId | null = null;
  let read: Vec2 | null = null;
  const meets = createMeets(st);

  /** `lost`: the body left, and not only the place. */
  const forget = (lost = true): void => {
    walkable = false;
    meets.forget(lost);
  };
  onDisable(() => forget());
  // `record.disable()` removes the body through the service, as a game can.
  const heroes = removalsOf(physics);
  heroes.set(entityId, forget);
  onDestroy(() => void heroes.delete(entityId));

  /** True on a walkable ground, after a move of the body the actor has now. */
  const standing = (): boolean => walkable && ownsBody(st, entityId) && record.active;

  return {
    get grounded() {
      return standing();
    },
    get groundNormal() {
      if (!standing()) return null;
      read ??= { x: normal[0] ?? 0, y: normal[1] ?? 0 };
      return read;
    },
    get groundEntity() {
      return standing() ? under : null;
    },
    move(velocity: Vec2, dt: number): void {
      const engine = st.currentEngine;
      if (engine === null) {
        throw new GwenError(
          Physics2DErrorCodes.NOT_INITIALIZED,
          "useCharacterController: move() after the plugin teardown.",
        );
      }
      // A pause: a move of nothing would take the place of the one that waits for the step.
      if (dt === 0) return;
      if (!record.active) return;
      record.build();
      const memory = surface.memory;
      if (memory === null || !ownsBody(st, entityId)) return;
      // Read before the first write: a getter may cast, in the same words.
      const { x, y } = velocity;
      // Bit 2 of word 6 asks Rust for the bodies met.
      const listening = meets.listening;
      let address: number;
      try {
        const pb = surface.exports;
        const at = pb.physics_get_query_buffer_ptr() >>> 0;
        const words = viewOf(seam, memory.buffer);
        words.setFloat32(at, x * dt, true);
        words.setFloat32(at + 4, y * dt, true);
        words.setFloat32(at + 8, dt, true);
        words.setFloat32(at + 12, limit, true);
        words.setFloat32(at + 16, step, true);
        words.setFloat32(at + 20, snap, true);
        words.setFloat32(at + 24, (walkable ? 1 : 0) + (listening ? 2 : 0), true);
        address = pb.physics_move_character(slot) >>> 0;
      } catch (err) {
        return failExport(st, "physics_move_character", err);
      }
      // Grounded, ground slot, normal, move, then the list: its length and its address. The call
      // may have grown the memory.
      const answer = viewOf(seam, memory.buffer);
      walkable = answer.getUint32(address, true) === 1;
      const ground = answer.getUint32(address + 4, true);
      under = ground === NONE ? null : (ownerOf(st, ground) ?? null);
      normal[0] = answer.getFloat32(address + 8, true);
      normal[1] = answer.getFloat32(address + 12, true);
      read = null;
      // Last: a callback reads the new ground, and may move or cast.
      if (listening) {
        const count = answer.getUint32(address + 24, true);
        meets.hear(engine, answer, answer.getUint32(address + 28, true), count);
      }
    },
    teleport(x: number, y: number): void {
      if (!record.active) return;
      record.build();
      physics.teleportBody(entityId, x, y);
      forget(false);
    },
    onMeet(cb: (other: EntityId, contact: Contact2D) => void): void {
      meets.add(cb);
    },
  };
}
