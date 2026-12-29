/**
 * @file `useTransform()` — ergonomic transform composable for actors.
 *
 * ## Architecture: two-phase transform pipeline
 *
 * The WASM TransformSystem uses a **write-local / read-world** model:
 *
 * ### Phase 1 — local writes (any time during the frame)
 * - `translate_entity(idx, dx, dy)` — adds a delta to local position
 * - `set_entity_local_position(idx, x, y)` — sets local position absolutely
 * - `set_entity_local_rotation(idx, angle)` — sets local rotation
 * - `set_entity_local_scale(idx, sx, sy)` — sets local scale
 *
 * None of these update world transforms immediately.
 *
 * ### Registration prerequisite
 * Before any write or read can work, the entity **must** be registered in
 * the TransformSystem via `add_entity_transform(idx, x, y, rot, sx, sy)`.
 * Without this call, all bridge functions are silent no-ops.
 * `useTransform()` handles this registration automatically at spawn time. It keeps a 2D node the
 * entity already has.
 *
 * ### Phase 2 — world propagation (once per frame, phase 5 of `_runFrame`)
 * `update_transforms()` walks the parent-child hierarchy and propagates
 * local→world values. Only after this call do `get_entity_world_x/y/rotation`
 * return up-to-date values.
 *
 * ### Frame loop order
 * ```
 * onBeforeUpdate  → user logic (reads world from previous frame)
 * physics step    → physics integration
 * update_transforms() ← phase 5: propagates local→world
 * onUpdate        → user logic (reads current-frame world values,
 *                              writes local via translate/setPosition)
 * onAfterUpdate / onRender
 * ```
 *
 * ### Consequence for onUpdate
 * `world.x/y` read inside `onUpdate` reflects the state AFTER the previous
 * frame's writes (not the writes done in the same `onUpdate` call). This
 * is a one-frame lag, identical to most game engines. For immediate feedback,
 * track position separately in a component.
 *
 * @example
 * ```typescript
 * const KartActor = defineActor(KartPrefab, () => {
 *   const t = useTransform()
 *   const id = useEntityId()
 *   html.follow(id)  // the element is placed on every display frame, under a moving camera too
 *   onUpdate((dt) => {
 *     t.translate(velocity.x * dt, velocity.y * dt)
 *   })
 * })
 * ```
 */

import { _getActorEntityId, _getActorEngine } from "./define-actor";
import { getWasmBridge, WasmBridgeImpl } from "../../bridge/wasm-bridge";
import { transformBridge } from "../../bridge/transform-bridge";
import { entityIndex, type EntityId } from "../../engine/engine-api";
import { TransformReader2DImpl } from "../../engine/transform-reader-2d";

/** Sentinel index passed to `set_entity_parent` to signal "detach from parent". */
const DETACH_SENTINEL = 0xffffffff;

/**
 * Returns a `TransformHandle` for reading and writing the current actor's transform.
 *
 * Must be called synchronously inside a `defineActor()` factory.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor spawn context.
 *
 * @example
 * ```typescript
 * const Actor = defineActor(Prefab, () => {
 *   const t = useTransform()
 *   onUpdate((dt) => {
 *     t.translate(velocity.x * dt, velocity.y * dt)
 *   })
 *   return {}
 * })
 * ```
 */
export function useTransform(): TransformHandle {
  const entityId = _getActorEntityId("useTransform");
  const engine = _getActorEngine("useTransform");
  const idx = entityIndex(entityId);

  const bridgeOwner = getWasmBridge("useTransform");
  const bridge = transformBridge(bridgeOwner);
  const parentBridge = bridgeOwner instanceof WasmBridgeImpl ? bridgeOwner : null;

  // Register the entity in the WASM TransformSystem if not already present.
  // Without this call, translate_entity / get_entity_world_x are no-ops.
  // An existing 2D node keeps its pose and its parent: a second call and a hot swap read it as is.
  if (bridge.hasEntityTransform(idx) !== true) bridge.addEntityTransform(idx, 0, 0, 0, 1, 1);

  // Stable world-transform view — created once per actor spawn, not on every
  // `transform.world` access. Getter functions close over `bridge` and `idx`
  // exactly like the other methods, so WASM reads happen lazily on property access.
  const rawX = (): number => bridge.getEntityWorldX(idx) ?? 0;
  const rawY = (): number => bridge.getEntityWorldY(idx) ?? 0;
  const rawRotation = (): number => bridge.getEntityWorldRotation(idx) ?? 0;
  const rawScaleX = (): number => bridge.getEntityWorldScaleX(idx) ?? 1;
  const rawScaleY = (): number => bridge.getEntityWorldScaleY(idx) ?? 1;

  // The engine's reader, resolved once. `renderedPose` is the interpolated pose while rendering.
  const reader = engine.tryInject("transform:2d");
  const rendered = reader instanceof TransformReader2DImpl ? reader : undefined;

  const world = Object.freeze({
    get x() {
      return rendered?.renderedPose(idx)?.x ?? rawX();
    },
    get y() {
      return rendered?.renderedPose(idx)?.y ?? rawY();
    },
    get z() {
      return 0;
    },
    get rotation() {
      return rendered?.renderedPose(idx)?.rotation ?? rawRotation();
    },
    get scaleX() {
      return rendered?.renderedPose(idx)?.scaleX ?? rawScaleX();
    },
    get scaleY() {
      return rendered?.renderedPose(idx)?.scaleY ?? rawScaleY();
    },
  });

  const worldRaw = Object.freeze({
    get x() {
      return rawX();
    },
    get y() {
      return rawY();
    },
    get z() {
      return 0;
    },
    get rotation() {
      return rawRotation();
    },
    get scaleX() {
      return rawScaleX();
    },
    get scaleY() {
      return rawScaleY();
    },
  });

  return {
    translate(dx, dy) {
      bridge.translateEntity(idx, dx, dy ?? 0);
    },

    setPosition(x, y) {
      bridge.setEntityLocalPosition(idx, x, y ?? 0);
    },

    rotateTo(angle) {
      bridge.setEntityLocalRotation(idx, angle);
    },

    rotate(delta) {
      const current = bridge.getEntityLocalRotation(idx) ?? 0;
      bridge.setEntityLocalRotation(idx, current + delta);
    },

    scaleTo(sx, sy) {
      bridge.setEntityLocalScale(idx, sx, sy ?? sx);
    },

    get world() {
      return world;
    },

    get worldRaw() {
      return worldRaw;
    },

    teleport(x, y) {
      bridge.setEntityLocalPosition(idx, x, y ?? 0);
      bridge.markEntityTeleport(idx);
    },

    get hasParent() {
      return bridge.hasEntityParent(idx) ?? false;
    },

    setParent(handleOrId, keepWorldPos = false) {
      const parentId = typeof handleOrId === "bigint" ? handleOrId : handleOrId.entityId;
      const parentIndex = entityIndex(parentId);
      if (parentBridge) {
        parentBridge.setEntityParent(idx, parentIndex, keepWorldPos);
        return;
      }
      bridge.setEntityParent(idx, parentIndex, keepWorldPos);
    },

    detach(keepWorldPos = false) {
      if (!bridge.has("set_entity_parent")) return;
      if (parentBridge) {
        parentBridge.setEntityParent(idx, DETACH_SENTINEL, keepWorldPos);
        return;
      }
      bridge.setEntityParent(idx, DETACH_SENTINEL, keepWorldPos);
    },
  };
}

/**
 * Handle returned by `useTransform()`.
 *
 * Provides ergonomic access to entity transform operations via the WASM bridge.
 */
export interface TransformHandle {
  /** Move entity by (dx, dy) world units — single WASM call. */
  translate(dx: number, dy: number): void;
  /** Set local position to absolute (x, y), in world units. */
  setPosition(x: number, y: number): void;
  /** Set local rotation to `angle` radians. */
  rotateTo(angle: number): void;
  /** Add `delta` radians to local rotation. */
  rotate(delta: number): void;
  /** Set local scale. `sy` defaults to `sx` if omitted. */
  scaleTo(sx: number, sy?: number): void;
  /**
   * World transform. During `engine:render`, when history views are installed
   * and the current slot has a transform, `x`, `y`, `rotation`, `scaleX` and `scaleY`
   * are interpolated. Otherwise the values are the raw world reads. The scale is `1`
   * without a 2D transform. Under a parent a mirror is a negative `scaleY`: read it
   * with `rotation`. The skew from a rotated, non-uniform parent is not in it.
   */
  readonly world: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly rotation: number;
    readonly scaleX: number;
    readonly scaleY: number;
  };
  /** Raw world reads. Never interpolated. */
  readonly worldRaw: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly rotation: number;
    readonly scaleX: number;
    readonly scaleY: number;
  };
  /** Set the local position and mark the next history commit as a teleport. */
  teleport(x: number, y: number): void;
  /** True if this entity has a parent in the TransformSystem. */
  readonly hasParent: boolean;
  /** Set a new parent. */
  setParent(handleOrId: { entityId: EntityId } | EntityId, keepWorldPos?: boolean): void;
  /** Detach from parent, becoming a root entity. */
  detach(keepWorldPos?: boolean): void;
}
