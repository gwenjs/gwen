/**
 * Dev only: `physics2d:debug`. Every use sits under `__GWEN_DEV__`. The world reads no size back,
 * so each collider is noted as it enters and leaves. A removed body needs no note: no slot has it.
 * A tilemap chunk differs: its slot is never taken again, so its shapes are dropped when it leaves.
 */
import { uncheckedAt } from "@gwenjs/kit";
import { entityGeneration, type DebugCollider2D } from "@gwenjs/schema";
import type { GwenPlugin, PhysicsDebug2D } from "@gwenjs/schema";
import type { ColliderOptions } from "../types/index";
import { listRays } from "./debug-rays";
import type { P2State } from "./plugin-context";
import type { Physics2DWasmBridge } from "./wasm-surface";

/** The sizes a service add or an actor collider states. */
type Added = Pick<ColliderOptions, "offsetX" | "offsetY" | "isSensor"> &
  (
    | { readonly shape: "box"; readonly hw: number; readonly hh: number }
    | { readonly shape: "ball"; readonly radius: number }
    | { readonly shape: "capsule"; readonly radius: number; readonly halfHeight: number }
    | {
        readonly shape: "polygon" | "polyline";
        readonly points: readonly { readonly x: number; readonly y: number }[];
      }
  );

interface Part {
  readonly shape: DebugCollider2D["shape"];
  readonly offsetX: number;
  readonly offsetY: number;
  readonly sensor: boolean;
  readonly colliderId: number | undefined;
  enabled: boolean;
}

interface Body {
  readonly parts: Part[];
  /** The world disabled the body. Nothing turns it back on: only a new body is listed. */
  disabled?: boolean;
}

/** The bodies of one plugin instance on one engine, by slot. */
const worlds = new WeakMap<P2State, Map<number, Body>>();

function bodyAt(st: P2State, slot: number): Body {
  let world = worlds.get(st);
  if (world === undefined) worlds.set(st, (world = new Map()));
  let body = world.get(slot);
  if (body === undefined) world.set(slot, (body = { parts: [] }));
  return body;
}

/** A new body takes `slot`: what an earlier one held is gone. */
export function forgetShapes(st: P2State, slot: number): void {
  worlds.get(st)?.delete(slot);
}

export function addShape(
  st: P2State,
  slot: number,
  colliderId: number | undefined,
  c: Added,
): void {
  const shape: DebugCollider2D["shape"] =
    c.shape === "box"
      ? { kind: "box", hw: c.hw, hh: c.hh }
      : c.shape === "ball"
        ? { kind: "circle", radius: c.radius }
        : c.shape === "capsule"
          ? { kind: "capsule", radius: c.radius, halfHeight: c.halfHeight }
          : { kind: c.shape, points: c.points };
  const { offsetX = 0, offsetY = 0, isSensor: sensor = false } = c;
  bodyAt(st, slot).parts.push({ shape, offsetX, offsetY, sensor, colliderId, enabled: true });
}

/** As the world does: with several colliders of one id, a call acts on the first. */
export function removeShape(st: P2State, slot: number, id: number): void {
  const parts = worlds.get(st)?.get(slot)?.parts;
  const index = parts?.findIndex((part) => part.colliderId === id) ?? -1;
  if (index !== -1) parts?.splice(index, 1);
}

export function enableShape(st: P2State, slot: number, id: number, enabled: boolean): void {
  const body = worlds.get(st)?.get(slot);
  const part = body?.parts.find((one) => one.colliderId === id);
  if (part !== undefined) part.enabled = enabled;
}

/** The disabled slots of the step, noted before a `physics2d:body-disabled` handler reads. */
export function takeDisabled(st: P2State, pb: Physics2DWasmBridge): Uint32Array {
  const pairs = pb.physics_take_disabled_slots();
  for (let index = 0; index < pairs.length; index += 2) {
    bodyAt(st, uncheckedAt(pairs, index)).disabled = true;
  }
  return pairs;
}

function colliders(st: P2State): DebugCollider2D[] {
  const { surface, currentEngine } = st;
  const memory = surface?.memory;
  const listed: DebugCollider2D[] = [];
  // Torn down: there is no world to read.
  if (!surface || !memory || currentEngine === null) return listed;
  const pb = surface.exports;
  const bridge = currentEngine.tryInject("wasm:bridge");
  for (const slot of [...st.handleBySlot.keys(), ...st.tilemapHandleBySlot.keys()]) {
    const body = worlds.get(st)?.get(slot);
    if (body === undefined || body.disabled) continue;
    const entityId = st.ownerBySlot.get(slot); // None: a tilemap chunk.
    // The body of a dormant entity is frozen: it touches nothing.
    if (entityId !== undefined && bridge?.isEntityDormant(slot, entityGeneration(entityId))) {
      continue;
    }
    if (!pb.physics_read_position(slot)) continue;
    const pose = new Float32Array(memory.buffer, pb.physics_get_read_scratch_ptr(), 3);
    const [x, y, angle] = [uncheckedAt(pose, 0), uncheckedAt(pose, 1), uncheckedAt(pose, 2)];
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const kind = st.kindBySlot.get(slot) ?? "fixed";
    const asleep = kind === "dynamic" && pb.physics_is_body_sleeping(slot);
    const state = kind === "fixed" ? "static" : asleep ? "asleep" : kind;
    for (const { shape, offsetX, offsetY, sensor, colliderId, enabled } of body.parts) {
      if (!enabled) continue;
      listed.push({
        shape,
        x: x + cos * offsetX - sin * offsetY,
        y: y + sin * offsetX + cos * offsetY,
        angle,
        state,
        sensor,
        ...(entityId === undefined ? {} : { entityId }),
        ...(colliderId === undefined ? {} : { colliderId }),
      });
    }
  }
  return listed;
}

export function debugShapes(st: P2State, visible: boolean): PhysicsDebug2D {
  const service = {
    [Symbol.toStringTag]: "physics2d-debug-shapes",
    visible,
    colliders: () => colliders(st),
    rays: () => listRays(st),
  };
  return service;
}

/**
 * Dev: adds the key to the services the plugin declares, since an undeclared `provide` throws.
 * Production: the factory itself.
 */
export function declareDebugShapes<A extends unknown[], P extends GwenPlugin>(
  factory: (...args: A) => P,
): (...args: A) => P {
  if (__GWEN_DEV__) {
    return (...args) => {
      const plugin = factory(...args);
      const provides = Object.freeze([...(plugin.provides ?? []), "physics2d:debug"]);
      return Object.defineProperty(plugin, "provides", { value: provides, enumerable: true });
    };
  }
  return factory;
}
