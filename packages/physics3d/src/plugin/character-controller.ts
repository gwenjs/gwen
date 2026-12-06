/**
 * @fileoverview Character controller creation and management.
 */

import { useEngine } from "@gwenjs/core";
import type { Vec3 } from "@gwenjs/math";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { engineContext } from "@gwenjs/core/internal";
import { Physics3DErrorCodes } from "../errors/codes";
import type { Physics3DAPI, CharacterControllerOpts, CharacterControllerHandle } from "../types";
import { guardOwned, ownedSlot } from "./entity-owner";
import { entityIndexToId } from "./plugin-helpers";
import type { PluginContext } from "./plugin-context";
import { callPhysics3DExport, mapPhysics3DError } from "./wasm-errors";
import { liveWasmBridge, uncheckedAt } from "../internal/unchecked";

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
 * Throws before `move()` writes anything when the plugin was torn down.
 *
 * A context is built once per `setup()` and never revived: teardown sets its engine to `null`,
 * and a second `setup()` builds a new context. A handle kept from the old world therefore keeps
 * reading `null` here.
 *
 * @throws {GwenError} `PHYSICS3D:NOT_INITIALIZED` when the plugin has no engine.
 */
function requireLiveController(ctx: PluginContext, entityId: EntityId): void {
  if (ctx._engine !== null) return;
  throw new GwenError(
    Physics3DErrorCodes.NOT_INITIALIZED,
    `CharacterControllerHandle.move() for entity ${String(entityId)} needs a live physics3d engine; the plugin was torn down.`,
  );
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

      const engine = useEngine("addCharacterController");
      const withThisEngine = <A extends unknown[], R>(fn: (...args: A) => R) => {
        return (...args: A): R => {
          const previous = engineContext.tryUse() ?? undefined;
          engineContext.set(engine, true);
          try {
            return fn(...args);
          } finally {
            if (engineContext.tryUse() === engine) {
              if (previous !== undefined) engineContext.set(previous, true);
              else engineContext.unset();
            }
          }
        };
      };

      const owned = guardOwned(ctx, entityId, "addCharacterController");
      if (!owned) return createInertCharacterControllerHandle();
      const entityIndex = owned.slot;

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

        const descBuf = ctx.ccDescriptorBuffer;

        let lastTranslation: Vec3 = { x: 0, y: 0, z: 0 };
        let _grounded = false;
        let _groundNormal: Vec3 | null = null;
        let _groundEntity: EntityId | null = null;

        const handle: CharacterControllerHandle = {
          get isGrounded() {
            return _grounded;
          },
          get groundNormal() {
            return _groundNormal;
          },
          get groundEntity() {
            return _groundEntity;
          },
          get lastTranslation() {
            return lastTranslation;
          },
          move: withThisEngine((desiredVelocity: Vec3, dt: number) => {
            requireLiveController(ctx, entityId);
            let myDescSlot = -1;
            let _ccSlotIdx = 0;
            for (const _ccEntry of ctx.ccRegistrations.values()) {
              if (_ccEntry.entityIndex === entityIndex) {
                myDescSlot = _ccSlotIdx;
                break;
              }
              _ccSlotIdx++;
            }
            if (descBuf.view && myDescSlot >= 0) {
              const di = myDescSlot * 4;
              const tmp = new DataView(descBuf.view.buffer, descBuf.view.byteOffset + di * 4, 4);
              tmp.setUint32(0, entityIndex, true);
              descBuf.view[di + 1] = desiredVelocity.x;
              descBuf.view[di + 2] = desiredVelocity.y;
              descBuf.view[di + 3] = desiredVelocity.z;
            }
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
              _groundNormal = _grounded
                ? {
                    x: uncheckedAt(view, base + 1),
                    y: uncheckedAt(view, base + 2),
                    z: uncheckedAt(view, base + 3),
                  }
                : null;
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
              _groundNormal = null;
              _groundEntity = null;
            }

            lastTranslation = {
              x: desiredVelocity.x * dt,
              y: desiredVelocity.y * dt,
              z: desiredVelocity.z * dt,
            };
          }),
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
        move: withThisEngine((v: Vec3, dt: number) => {
          requireLiveController(ctx, entityId);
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
        }),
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
