/**
 * @file useCharacterController() — the kinematic body of the current actor, driven by the 3D
 * character controller: ground, slopes, steps and moving platforms.
 */
import { onDisable, onFactoryEnd, useEntityId } from "#gwen/actor";
import { uncheckedAt } from "@gwenjs/kit";
import type { Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";

import { usePhysics3D } from "../composables";
import { bodyIdOf } from "../plugin/actor-body";
import { requireLiveController } from "../plugin/character-controller";
import { entitySlot } from "../plugin/entity-owner";
import { bodySeams } from "../plugin/plugin-context";
import type { CharacterControllerHandle, CharacterControllerOpts } from "../types/joints";
import { useDeclaredBody } from "./body-pose";

/** How much an f32 ground normal can miss the slope it has: about 6e-6 on its `y`. */
const NORMAL_ERROR = 1e-5;

/**
 * Handle returned by {@link useCharacterController}.
 * The three reads describe the ground at the end of the last `move()`. They are `false` and
 * `null` before the first one, and again after a disable, a pool release or a hot swap.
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
   * @param velocity - Wanted velocity in m/s. Add the gravity yourself. `y > 0` is a jump.
   * @param dt - Frame time in seconds.
   * @throws {GwenError} `PHYSICS3D:NOT_INITIALIZED` after the plugin teardown,
   * `PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED` for a new body when the world is full.
   */
  move(velocity: Vec3, dt: number): void;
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
 *
 * @example
 * ```typescript
 * const hero = useCharacterController({ stepHeight: 0.4 })
 * useCapsuleCollider({ radius: 0.3, height: 1 })
 * onUpdate((dt) => {
 *   velocity.y = hero.grounded ? (jump.pressed ? 6 : 0) : velocity.y - 20 * dt
 *   hero.move(velocity, dt)
 * })
 * ```
 */
export function useCharacterController(
  options: CharacterControllerOpts = {},
): UseCharacterControllerHandle {
  const physics = usePhysics3D();
  const entityId = useEntityId("useCharacterController");
  const { record } = useDeclaredBody(physics, entityId, "useCharacterController", {
    kind: "kinematic",
  });
  const ctx = bodySeams.get(physics);
  const slot = entitySlot(entityId);
  const settings = { ...options };
  const minUp = Math.cos(((options.slopeLimit ?? 45) * Math.PI) / 180) - NORMAL_ERROR;

  let controller: CharacterControllerHandle | undefined;
  // The body it was made for: a new body needs a new controller.
  let madeFor: number | undefined;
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
    }
    return controller;
  }

  // At the spawn: a full pool of controllers fails the spawn, and leaves no actor.
  onFactoryEnd(() => void live());
  onDisable(() => {
    movedFor = undefined;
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
      const current = live();
      if (current === undefined) return;
      current.move(velocity, dt);
      movedFor = madeFor;
      // The ground normal of the move, read in place: its `y` alone, with no object.
      const registration = ctx.ccRegistrations.get(slot);
      const view = ctx.ccState?.array;
      walkable =
        current.isGrounded &&
        registration !== undefined &&
        view !== undefined &&
        uncheckedAt(view, registration.slotIndex * ctx.CC_STATE_STRIDE + 2) >= minUp;
    },
  };
}
