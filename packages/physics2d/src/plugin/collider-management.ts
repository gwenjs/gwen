import { createEntityId } from "@gwenjs/schema";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import type { WorldGroups } from "@gwenjs/physics-core";
import type { ColliderOptions } from "../types/index";
import type { NormalizedPhysics2DConfig } from "../config";
import { addShape } from "./debug-shapes";
import { guard } from "./entity-owner";
import type { P2State } from "./plugin-context";
import { callPhysicsExport, noBodyError } from "./wasm-errors";
import type { Physics2DWasmBridge } from "./wasm-surface";

/**
 * Dev warning bounds, in metres, applied to the smallest dimension of a collider. At 60 Hz on
 * the real WASM a 3-box stack of 0.04 m boxes errs by about 10 % of the half-extent, one of
 * 0.02 m by about 20 %. Two probes disagree on the upper side (no jitter up to 10000 m in one,
 * jitter at 1000 m in the other): 200 is the design value, kept on purpose.
 */
const SUSPECT_COLLIDER_MIN_METRES = 0.04;
const SUSPECT_COLLIDER_MAX_METRES = 200;
/** Dev only. `PHYSICS2D:SUSPECT_COLLIDER_SIZE` logs once per engine state, not once per body. */
export const suspectColliderWarned = new WeakSet<object>();

/** The bridge of this engine. It throws when the engine is torn down, so each method calls it first. */
type BridgeGetter = () => Physics2DWasmBridge;

/** Rounds a value for a message: 0.1962, not 0.19620000000000001. */
export function show(value: number): string {
  return String(Number(value.toPrecision(6)));
}

/** A service shape on an actor still in its factory: its body is not a bare one. */
function markShaped(st: P2State, entityId: EntityId): void {
  const actor = st.pending.get(entityId);
  if (actor !== undefined) actor.shaped = true;
}

function colliderHandle(
  st: P2State,
  entityId: EntityId,
  operation: "addBoxCollider" | "addBallCollider",
): number {
  const slot = entityIndex(entityId);
  const tilemapHandle = st.tilemapHandleBySlot.get(slot);
  if (tilemapHandle !== undefined && entityId === createEntityId(slot, 0)) return tilemapHandle;
  const owned = guard(st, entityId, operation);
  if (owned === undefined) throw noBodyError(operation);
  const handle = st.handleBySlot.get(owned);
  if (handle === undefined) throw noBodyError(operation);
  return handle;
}

/**
 * Dev only. Warns once per engine when the smallest dimension of a collider is under
 * `0.04 * pixelsPerMeter` or over `200 * pixelsPerMeter` world units. The smallest
 * dimension keeps a long thin floor quiet: only a collider big in every dimension trips
 * the upper bound. A box passes `2 * hw` and `2 * hh`, a ball passes its diameter twice.
 */
export function warnSuspectCollider(
  st: P2State,
  cfg: NormalizedPhysics2DConfig,
  width: number,
  height: number,
): void {
  if (__GWEN_DEV__) {
    if (!cfg.suspectWarnings || suspectColliderWarned.has(st)) return;
    const ppm = cfg.pixelsPerMeter;
    const lower = SUSPECT_COLLIDER_MIN_METRES * ppm;
    const upper = SUSPECT_COLLIDER_MAX_METRES * ppm;
    const smallest = Math.min(width, height);
    const tooSmall = smallest < lower;
    const tooBig = smallest > upper;
    if (!tooSmall && !tooBig) return;
    suspectColliderWarned.add(st);
    const bound = tooSmall ? `under ${show(lower)}` : `over ${show(upper)}`;
    const fix = tooSmall
      ? "Sizes are world units (pixels at zoom 1), not metres: " +
        "multiply by pixelsPerMeter or set pixelsPerMeter: 1."
      : "Sizes are world units (pixels at zoom 1): raise pixelsPerMeter if one metre is " +
        "bigger than that in your game, or shrink the collider.";
    st.log.warn(
      `[PHYSICS2D:SUSPECT_COLLIDER_SIZE] A collider is ${show(smallest)} world units ` +
        `(${show(smallest / ppm)} m) in its smallest dimension at pixelsPerMeter ${show(ppm)}, ` +
        `${bound} world units. ${fix} Set suspectWarnings: false to silence this warning.`,
    );
  }
}

export function addBoxCollider(
  st: P2State,
  live: BridgeGetter,
  layers: WorldGroups,
  cfg: NormalizedPhysics2DConfig,
  entityId: EntityId,
  hw: number,
  hh: number,
  opts: ColliderOptions = {},
): void {
  const pb = live();
  const handle = colliderHandle(st, entityId, "addBoxCollider");
  // A refused call takes no bit.
  layers.whole(() => {
    const [layer, mask] = layers.bitsOf(opts, st);
    callPhysicsExport(st, "physics_add_box_collider", () =>
      pb.physics_add_box_collider(
        handle,
        hw,
        hh,
        opts.restitution ?? 0,
        opts.friction ?? 0.5,
        opts.isSensor ? 1 : 0,
        opts.density,
        layer,
        mask,
        opts.colliderId,
        opts.offsetX,
        opts.offsetY,
        opts.oneWay ? 1 : 0,
      ),
    );
  });
  // A tilemap chunk has a pseudo entity, with bit 31: it has no contact, so no row.
  if (entityIndex(entityId) < 0x80000000) st.group(entityId, opts.colliderId ?? -1, opts.group);
  if (__GWEN_DEV__) {
    markShaped(st, entityId);
    warnSuspectCollider(st, cfg, 2 * hw, 2 * hh);
    addShape(st, entityIndex(entityId), opts.colliderId, { ...opts, shape: "box", hw, hh });
  }
}

export function addBallCollider(
  st: P2State,
  live: BridgeGetter,
  layers: WorldGroups,
  cfg: NormalizedPhysics2DConfig,
  entityId: EntityId,
  radius: number,
  opts: ColliderOptions = {},
): void {
  const pb = live();
  const handle = colliderHandle(st, entityId, "addBallCollider");
  layers.whole(() => {
    const [layer, mask] = layers.bitsOf(opts, st);
    callPhysicsExport(st, "physics_add_ball_collider", () =>
      pb.physics_add_ball_collider(
        handle,
        radius,
        opts.restitution ?? 0,
        opts.friction ?? 0.5,
        opts.isSensor ? 1 : 0,
        opts.density,
        layer,
        mask,
        opts.colliderId,
        opts.offsetX,
        opts.offsetY,
      ),
    );
  });
  if (entityIndex(entityId) < 0x80000000) st.group(entityId, opts.colliderId ?? -1, opts.group);
  if (__GWEN_DEV__) {
    markShaped(st, entityId);
    warnSuspectCollider(st, cfg, 2 * radius, 2 * radius);
    addShape(st, entityIndex(entityId), opts.colliderId, { ...opts, shape: "ball", radius });
  }
}
