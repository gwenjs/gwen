/**
 * @file useCharacterController() — the kinematic body of the current actor, driven by the 3D
 * character controller: ground, slopes, steps and moving platforms.
 */
import { onDisable, onFactoryEnd, useEntityId } from "#gwen/actor";
import { useEngine } from "#gwen/core";
import { uncheckedAt } from "@gwenjs/kit";
import type { Vec3 } from "@gwenjs/math";
import type { Contact3D } from "@gwenjs/physics-core";
import { GwenError, type EntityId } from "@gwenjs/schema";

import { usePhysics3D } from "../composables";
import { Physics3DErrorCodes } from "../errors/codes";
import { bodyIdOf } from "../plugin/actor-body";
import {
  faceCharacter,
  requireLiveController,
  teleportCharacter,
} from "../plugin/character-controller";
import { entitySlot } from "../plugin/entity-owner";
import { bodySeams } from "../plugin/plugin-context";
import type { CharacterControllerHandle, CharacterControllerOpts } from "../types/joints";
import { useDeclaredBody } from "./body-pose";
import { createCharacterMeets } from "./character-meets";

/** How much an f32 ground normal can miss the slope it has: about 6e-6 on its `y`. */
const NORMAL_ERROR = 1e-5;
/** The farthest `teleport()` goes on an axis, as in 2D. */
const MAX_EXTENT = 1e7;

/** The body takes a NaN in silence, and the hero is gone: refuse it before the write. */
function requirePosition(x: number, y: number, z: number): void {
  for (const [axis, value] of [
    ["x", x],
    ["y", y],
    ["z", z],
  ] as const) {
    if (Math.abs(value) <= MAX_EXTENT) continue;
    throw new GwenError(
      Physics3DErrorCodes.INVALID_QUERY,
      `useCharacterController: teleport() ${axis} is ${value}; it must be finite and within ±1e7.`,
    );
  }
}

/**
 * Handle returned by {@link useCharacterController}.
 * The three reads describe the ground at the end of the last `move()`. They are `false` and
 * `null` before the first one, and again after a `teleport()`, a disable, a pool release or a hot
 * swap.
 */
export interface UseCharacterControllerHandle {
  /** `true` on a ground no steeper than `slopeLimit`. */
  readonly grounded: boolean;
  /** Normal of that ground, `null` when not grounded. A new object for each move that is read. */
  readonly groundNormal: Vec3 | null;
  /** Entity of that ground. `null` when not grounded, or on a collider with no entity. */
  readonly groundEntity: EntityId | null;
  /**
   * Moves the body by `velocity * dt`, stopped and deflected by what it touches. The body is
   * there after the next physics step. Does nothing while the actor has no live body.
   * A `dt` of 0, as in a pause, does nothing: the move that waits and the three reads stay.
   * @param velocity - Wanted velocity in m/s. Add the gravity yourself. `y > 0` is a jump.
   * @param dt - Frame time in seconds.
   * @throws {GwenError} `PHYSICS3D:NOT_INITIALIZED` after the plugin teardown,
   * `PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED` for a new body when the world is full.
   */
  move(velocity: Vec3, dt: number): void;
  /**
   * Turns the hero around Y so that its front, +Z, looks along `(x, z)`. Its node and its
   * colliders are turned after the next physics step, and stay so. `(0, 0)` keeps the last
   * direction. Beside a wall, a turn that does not fit waits until it does. Nothing while the
   * hero is disabled or released.
   * @param x - World direction, of any length, under a parent too. So is `z`.
   * @throws {GwenError} `PHYSICS3D:INVALID_QUERY` for a number that is not finite: the hero
   * stays. `PHYSICS3D:NOT_INITIALIZED` after the plugin teardown.
   */
  face(x: number, z: number): void;
  /**
   * Puts the body at `(x, y, z)` at once, through a wall too, and the node of `useTransform3D()`
   * with it. The numbers are world units, under a parent too. The angle is kept, and the next
   * `move()` starts from there. Nothing while the hero is disabled or released.
   * @param x - Target X in world units, under a parent too; finite and within ±1e7. So are
   * `y` and `z`.
   * @throws {GwenError} `PHYSICS3D:INVALID_QUERY` for a refused number: the hero stays.
   * `PHYSICS3D:STALE_ENTITY` after the actor is destroyed, `CORE:ENGINE_DISPOSED` after the
   * engine teardown.
   */
  teleport(x: number, y: number, z: number): void;
  /**
   * Adds a callback for each solid body the hero meets. `move()` calls it at its end, once per
   * entity, and again after the two part. The rules are those of the 2D `onMeet`.
   *
   * @param cb - `contact` is a new object at each meeting, seen from the hero: `self` is its
   * collider and the normal points toward it, +Y up.
   */
  onMeet(cb: (other: EntityId, contact: Contact3D) => void): void;
}

/**
 * Makes the current actor a character: a kinematic 3D body that the character controller moves.
 * Must be called inside a `defineActor()` factory. It is the body of the actor, so
 * `useKinematicBody()` or another body composable beside it throws. Add the collider before or
 * after it. The body starts at the pose of the actor's node. A world holds 32 controllers.
 * @param options - Defaults: `stepHeight` 0.35, `slopeLimit` 45, `skinWidth` 0.02,
 * `snapToGround` 0.2, `slideOnSteepSlopes` and `applyImpulsesToDynamic` true.
 * @returns A {@link UseCharacterControllerHandle}.
 * @throws {GwenError} `PHYSICS3D:BODY_ALREADY_EXISTS` with another body composable,
 * `PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED` at the 33rd controller.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const hero = useCharacterController({ stepHeight: 0.4 })
 * useCapsuleCollider({ radius: 0.3, height: 1 })
 * onUpdate((dt) => {
 *   velocity.y = hero.grounded ? (jump.isJustTriggered ? 6 : 0) : velocity.y - 20 * dt
 *   hero.move(velocity, dt)
 * })
 * ```
 */
export function useCharacterController(
  options: CharacterControllerOpts = {},
): UseCharacterControllerHandle {
  const physics = usePhysics3D();
  const entityId = useEntityId("useCharacterController");
  const { record, ready } = useDeclaredBody(physics, entityId, "useCharacterController", {
    kind: "kinematic",
  });
  const ctx = bodySeams.get(physics);
  const slot = entitySlot(entityId);
  const engine = useEngine("useCharacterController");
  // `useDeclaredBody` threw with no context.
  const meets = ctx && createCharacterMeets(ctx, engine, slot);
  const settings = { ...options };
  const minUp = Math.cos(((options.slopeLimit ?? 45) * Math.PI) / 180) - NORMAL_ERROR;

  let controller: CharacterControllerHandle | undefined;
  // The body it was made for: a new body needs a new controller.
  let madeFor: number | undefined;
  // Its slot: the handle moves no other one.
  let madeSlot: number | undefined;
  // The body of the last move, `undefined` once that move is of a past life.
  let movedFor: number | undefined;
  let walkable = false;

  /** The controller of the live body, made when that body has none. */
  function live(): CharacterControllerHandle | undefined {
    if (!record.active) return undefined;
    record.build();
    const bodyId = bodyIdOf(physics, entityId);
    if (bodyId === undefined) return undefined;
    if (bodyId !== madeFor) {
      controller = physics.addCharacterController(entityId, settings);
      madeFor = bodyId;
      madeSlot = ctx?.ccRegistrations.get(slot)?.slotIndex;
      meets?.forget(true);
    }
    return controller;
  }

  // At the spawn: a full pool of controllers fails the spawn, and leaves no actor.
  onFactoryEnd(() => void live());
  onDisable(() => {
    movedFor = undefined;
    meets?.forget(true);
  });

  /** True on a walkable ground, after a move of the body the actor has now. */
  const standing = (): boolean =>
    walkable &&
    movedFor !== undefined &&
    // A plugin torn down has no engine: the record is not asked then.
    ctx !== undefined &&
    ctx._engine !== null &&
    record.active &&
    bodyIdOf(physics, entityId) === movedFor;

  return {
    get grounded() {
      return standing();
    },
    get groundNormal() {
      return standing() ? (controller?.groundNormal ?? null) : null;
    },
    get groundEntity() {
      return standing() ? (controller?.groundEntity ?? null) : null;
    },
    move(velocity: Vec3, dt: number): void {
      if (ctx === undefined) return;
      requireLiveController(ctx, entityId);
      // A pause: no move runs, so no list of the bodies met is there to hear.
      if (dt === 0) return;
      const current = live();
      if (current === undefined) return;
      const registration = ctx.ccRegistrations.get(slot);
      // A handle that moves nothing writes no list: the last one is of another hero.
      const listening = meets?.ask(registration?.slotIndex === madeSlot ? registration : undefined);
      current.move(velocity, dt);
      movedFor = madeFor;
      // The ground normal of the move, read in place: its `y` alone, with no object.
      const view = ctx.ccState?.array;
      walkable =
        current.isGrounded &&
        registration !== undefined &&
        view !== undefined &&
        uncheckedAt(view, registration.slotIndex * ctx.CC_STATE_STRIDE + 2) >= minUp;
      // Last: a callback reads the new ground, and may move or cast.
      if (listening) meets?.hear();
    },
    face(x: number, z: number): void {
      if (ctx === undefined) return;
      requireLiveController(ctx, entityId, "face");
      if (live() !== undefined) faceCharacter(ctx, entityId, x, z);
    },
    teleport(x: number, y: number, z: number): void {
      if (!ready()) return;
      requirePosition(x, y, z);
      if (ctx === undefined || !teleportCharacter(ctx, entityId, x, y, z)) return;
      movedFor = undefined;
      meets?.forget(false);
    },
    onMeet(cb: (other: EntityId, contact: Contact3D) => void): void {
      meets?.add((other, contact) => {
        // `removeBody` is not an actor hook: a callback that took the body stops the next ones.
        if (bodyIdOf(physics, entityId) === madeFor) cb(other, contact);
      });
    },
  };
}
