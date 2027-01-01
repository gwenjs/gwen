/**
 * @fileoverview Character controller creation and management.
 */

import type { Vec3 } from "@gwenjs/math";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";
import type { CharacterControllerOpts, CharacterControllerHandle } from "../types/joints";
import type { Physics3DAPI } from "../types/api";
import { entitySlot, guardOwned, ownedSlot } from "./entity-owner";
import { entityIndexToId } from "./plugin-helpers";
import type { PluginContext } from "./plugin-context";
import { callPhysics3DExport, mapPhysics3DError } from "./wasm-errors";
import { uncheckedAt } from "@gwenjs/kit";
import { liveWasmBridge } from "../internal/unchecked";

/**
 * Returns a {@link CharacterControllerHandle} whose `move()` is a no-op and
 * all state properties return safe defaults. Used when the entity owns no body
 * (the TypeScript registry check, before any WASM call). A full controller pool is not
 * this case: it throws. A bridge that lacks `physics3d_add_character_controller` is not
 * this case either: the call throws a `TypeError` that names it.
 */
function createInertCharacterControllerHandle(): CharacterControllerHandle {
  const zero: Vec3 = { x: 0, y: 0, z: 0 };
  return {
    get isGrounded() {
      return false;
    },
    get groundNormal() {
      return null;
    },
    get groundEntity() {
      return null;
    },
    get lastTranslation() {
      return zero;
    },
    move(_desiredVelocity: Vec3, _dt: number) {
      // The entity owns no body: nothing to move.
    },
  } satisfies CharacterControllerHandle;
}

/**
 * Throws before `move()` or `face()` writes anything when the plugin was torn down.
 *
 * A context is built once per `setup()` and never revived: teardown sets its engine to `null`,
 * and a second `setup()` builds a new context. A handle kept from the old world therefore keeps
 * reading `null` here.
 *
 * @throws {GwenError} `PHYSICS3D:NOT_INITIALIZED` when the plugin has no engine.
 */
export function requireLiveController(ctx: PluginContext, entityId: EntityId, call = "move"): void {
  if (ctx._engine !== null) return;
  throw new GwenError(
    Physics3DErrorCodes.NOT_INITIALIZED,
    `CharacterControllerHandle.${call}() for entity ${String(entityId)} needs a live physics3d engine; the plugin was torn down.`,
  );
}

/**
 * Puts the body of `entityId` at a world position, and its 3D node with it, under a parent too.
 * The node and its subtree are not interpolated. `false`, with nothing written: no body.
 *
 * @throws {GwenError} `PHYSICS3D:STALE_ENTITY` for a destroyed entity.
 */
export function teleportCharacter(
  ctx: PluginContext,
  entityId: EntityId,
  x: number,
  y: number,
  z: number,
): boolean {
  // The operation `teleport()` has always named in its error: it writes the body state.
  const slot = guardOwned(ctx, entityId, "setBodyState");
  if (slot === undefined) return false;
  return callPhysics3DExport(ctx, "physics3d_teleport_body", () =>
    liveWasmBridge(ctx.wasmBridge).physics3d_teleport_body(slot, x, y, z, true),
  );
}

/**
 * Asks the controller of `entityId` to turn its hero so that +Z looks along `(x, z)`, at the next
 * physics step where it fits. `false`, with nothing asked: no controller. A game calls it at each
 * frame, so it builds no object and no closure.
 *
 * @throws {GwenError} `PHYSICS3D:INVALID_QUERY` for a number that is not finite.
 */
export function faceCharacter(
  ctx: PluginContext,
  entityId: EntityId,
  x: number,
  z: number,
): boolean {
  const slot = entitySlot(entityId);
  if (!ctx.ccRegistrations.has(slot)) return false;
  try {
    liveWasmBridge(ctx.wasmBridge).physics3d_character_face(slot, x, z);
  } catch (err: unknown) {
    throw mapPhysics3DError(ctx, err, "physics3d_character_face");
  }
  return true;
}

export function createCharacterControllerMethods(
  ctx: PluginContext,
): Pick<Physics3DAPI, "addCharacterController" | "removeCharacterController"> {
  return {
    addCharacterController(
      entityId: EntityId,
      opts: CharacterControllerOpts = {},
    ): CharacterControllerHandle {
      const {
        stepHeight = 0.35,
        slopeLimit = 45,
        skinWidth = 0.02,
        snapToGround = 0.2,
        slideOnSteepSlopes = true,
        applyImpulsesToDynamic = true,
      } = opts;

      const entityIndex = guardOwned(ctx, entityId, "addCharacterController");
      if (entityIndex === undefined) return createInertCharacterControllerHandle();

      if (ctx.backendMode === "wasm") {
        // A full pool throws PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED. Rust checks
        // before it inserts, so the pool is unchanged and nothing is registered here.
        const slotIndex = callPhysics3DExport(ctx, "physics3d_add_character_controller", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_add_character_controller(
            entityIndex,
            stepHeight,
            slopeLimit,
            skinWidth,
            snapToGround,
            slideOnSteepSlopes,
            applyImpulsesToDynamic,
          ),
        );
        ctx.ccRegistrations.set(entityIndex, { slotIndex, entityIndex });

        // Numbers of the last move, as doubles: translation x, y, z, then ground normal x, y, z.
        // `move` writes them here and builds no object: a getter does, at its first read.
        const last = new Float64Array(6);
        let _translation: Vec3 | undefined;
        let _grounded = false;
        let _groundNormal: Vec3 | undefined;
        let _groundEntity: EntityId | null = null;

        const handle: CharacterControllerHandle = {
          get isGrounded() {
            return _grounded;
          },
          get groundNormal() {
            if (!_grounded) return null;
            _groundNormal ??= {
              x: uncheckedAt(last, 3),
              y: uncheckedAt(last, 4),
              z: uncheckedAt(last, 5),
            };
            return _groundNormal;
          },
          get groundEntity() {
            return _groundEntity;
          },
          get lastTranslation() {
            _translation ??= {
              x: uncheckedAt(last, 0),
              y: uncheckedAt(last, 1),
              z: uncheckedAt(last, 2),
            };
            return _translation;
          },
          move: (desiredVelocity: Vec3, dt: number) => {
            requireLiveController(ctx, entityId);
            // A pause: the move that waits for the step stays, and so does what the handle says.
            if (dt === 0) return;
            // Per-frame call: `try` here, no closure. A controller that was removed is
            // skipped, as before; a registered one that Rust rejects throws.
            if (ctx.ccRegistrations.get(entityIndex)?.slotIndex === slotIndex) {
              try {
                liveWasmBridge(ctx.wasmBridge).physics3d_character_controller_move(
                  entityIndex,
                  desiredVelocity.x,
                  desiredVelocity.y,
                  desiredVelocity.z,
                  dt,
                );
              } catch (err: unknown) {
                throw mapPhysics3DError(ctx, err, "physics3d_character_controller_move");
              }
            }
            const view = ctx.ccState === null ? null : ctx.ccState.array;
            if (view !== null) {
              const base = slotIndex * ctx.CC_STATE_STRIDE;
              _grounded = view[base] !== 0;
              last[3] = uncheckedAt(view, base + 1);
              last[4] = uncheckedAt(view, base + 2);
              last[5] = uncheckedAt(view, base + 3);
              const groundBits = uncheckedAt(view, base + 4);
              ctx._castF32[0] = groundBits;
              const groundIdx = uncheckedAt(ctx._castU32, 0);
              const groundId =
                _grounded && groundIdx !== 0xffffffff && groundIdx !== 0xfffffffe
                  ? entityIndexToId(ctx, groundIdx)
                  : undefined;
              _groundEntity = groundId ?? null;
            } else {
              _grounded = false;
              _groundEntity = null;
            }
            _groundNormal = undefined;

            last[0] = desiredVelocity.x * dt;
            last[1] = desiredVelocity.y * dt;
            last[2] = desiredVelocity.z * dt;
            _translation = undefined;
          },
        };
        return handle;
      }

      // Local mode: return an inert handle with position-update fallback
      let lastTranslation: Vec3 = { x: 0, y: 0, z: 0 };
      return {
        get isGrounded() {
          return false;
        },
        get groundNormal() {
          return null;
        },
        get groundEntity() {
          return null;
        },
        get lastTranslation() {
          return lastTranslation;
        },
        move: (v: Vec3, dt: number) => {
          requireLiveController(ctx, entityId);
          if (dt === 0) return;
          if (__GWEN_DEV__) {
            if (!ctx._emittedCCLocalWarning) {
              ctx.log.warn("CharacterController uses local fallback — step-up/slope not supported");
              ctx._emittedCCLocalWarning = true;
            }
          }
          const state = ctx.stateByEntity.get(entityIndex);
          if (state) {
            state.position = {
              x: state.position.x + v.x * dt,
              y: state.position.y + v.y * dt,
              z: state.position.z + v.z * dt,
            };
          }
          lastTranslation = { x: v.x * dt, y: v.y * dt, z: v.z * dt };
        },
      } satisfies CharacterControllerHandle;
    },

    removeCharacterController(entityId: EntityId): void {
      const owned = ownedSlot(ctx, entityId);
      if (!owned) return;
      const entityIndex = owned.slot;
      // Idempotent through the registry: a second remove, or a body without a controller,
      // is a no-op and never reaches Rust, which would answer CHARACTER_CONTROLLER_NOT_FOUND.
      if (!ctx.ccRegistrations.has(entityIndex)) return;
      if (ctx.backendMode === "wasm") {
        callPhysics3DExport(ctx, "physics3d_remove_character_controller", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_remove_character_controller(entityIndex),
        );
      }
      ctx.ccRegistrations.delete(entityIndex);
    },
  };
}
