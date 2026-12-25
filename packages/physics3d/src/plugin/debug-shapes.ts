/**
 * Dev only: `physics3d:debug`. Every use sits under `__GWEN_DEV__`. The shapes and their options
 * come from `ctx.localColliders`: noted here is only what that record lacks, or holds in a form
 * that is not the world's (a mesh, a heightfield).
 */
import { uncheckedAt } from "@gwenjs/kit";
import { quatMultiply, quatRotateVec3, type Quat } from "@gwenjs/math";
import { entityGeneration, type DebugCollider3D } from "@gwenjs/schema";
import type { GwenPlugin, PhysicsDebug3D } from "@gwenjs/schema";
import type { Physics3DBodyHandle } from "../types/bodies";
import type { Physics3DColliderOptions, Physics3DColliderShape } from "../types/colliders";
import { parseBodyState } from "./physics3d-utils";
import type { PluginContext } from "./plugin-context";

/** Colliders with `enabled = false`, bodies the world disabled. A note ends with its object. */
const off = new WeakSet<Physics3DColliderOptions | Physics3DBodyHandle>();
/** The box of a body of `bulkSpawnStaticBoxes`: the WASM backend keeps no record of it. */
const bulk = new WeakMap<Physics3DBodyHandle, Physics3DColliderOptions>();
/** Where a collider sits on its body, and whether it is a sensor. */
type Placement = Pick<Physics3DColliderOptions, "offsetX" | "offsetY" | "offsetZ" | "isSensor">;
/** What the world got at the last accepted add, load or rebuild of a mesh or a heightfield. */
const held = new WeakMap<
  Physics3DColliderOptions,
  Placement & { readonly shape: DebugCollider3D["shape"] }
>();

/** The turns that take +Y, the axis of a capsule, onto X and onto Z. */
const ALONG_X: Quat = { x: 0, y: 0, z: -Math.SQRT1_2, w: Math.SQRT1_2 };
const ALONG_Z: Quat = { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 };

/** `halves`: three sizes for all the boxes, else three for each. Copied: it is the caller's. */
export function noteBulkBox(body: Physics3DBodyHandle, halves: Float32Array, index: number): void {
  const first = halves.length === 3 ? 0 : index * 3;
  const halfX = uncheckedAt(halves, first);
  const halfY = uncheckedAt(halves, first + 1);
  const halfZ = uncheckedAt(halves, first + 2);
  bulk.set(body, { shape: { type: "box", halfX, halfY, halfZ } });
}

function hold(
  record: Physics3DColliderOptions,
  shape: DebugCollider3D["shape"],
  { offsetX, offsetY, offsetZ, isSensor }: Placement,
): void {
  // The world adds it enabled, over a disabled one too.
  off.delete(record);
  // The tag is in a production bundle only if a call of a note is not under `__GWEN_DEV__`.
  const note = { [Symbol.toStringTag]: "physics3d-debug-geometry", shape };
  held.set(record, { ...note, offsetX, offsetY, offsetZ, isSensor });
}

/** Copied: the arrays are the caller's, or go to the worker. Empty for a baked mesh. */
export function noteMesh(
  record: Physics3DColliderOptions,
  vertices: Float32Array,
  indices: Uint32Array,
  placement: Placement = record,
): void {
  const arrays = { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
  hold(record, { kind: "mesh", ...arrays }, placement);
}

/** No placement: the world reads neither an offset nor `isSensor` for a heightfield. */
export function noteHeightfield(
  record: Physics3DColliderOptions,
  field: Extract<Physics3DColliderShape, { type: "heightfield" }>,
): void {
  const { rows, cols, scaleX = 1, scaleY = 1, scaleZ = 1 } = field;
  const heights = new Float32Array(field.heights);
  hold(record, { kind: "heightfield", rows, cols, heights, scaleX, scaleY, scaleZ }, {});
}

export function noteEnabled(ctx: PluginContext, slot: number, id: number, enabled: boolean): void {
  const record = ctx.localColliders.get(slot)?.find((one) => one.colliderId === id);
  if (record === undefined) return;
  if (enabled) off.delete(record);
  else off.add(record);
}

/** The disabled slots of a step, as `[slot, reason]` pairs. Nothing turns such a body back on. */
export function noteDisabled(ctx: PluginContext, pairs: Uint32Array): void {
  for (let index = 0; index < pairs.length; index += 2) {
    const body = ctx.bodyByEntity.get(uncheckedAt(pairs, index));
    if (body !== undefined) off.add(body);
  }
}

/** `undefined` for a mesh or a heightfield: its note holds it, once the world has it. */
function shapeOf(shape: Physics3DColliderShape): DebugCollider3D["shape"] | undefined {
  if (shape.type === "box") {
    return { kind: "box", hw: shape.halfX, hh: shape.halfY, hd: shape.halfZ };
  }
  if (shape.type === "sphere") return { kind: "sphere", radius: shape.radius };
  if (shape.type === "capsule") {
    return { kind: "capsule", radius: shape.radius, halfHeight: shape.halfHeight };
  }
  if (shape.type !== "convex") return undefined;
  const { vertices } = shape;
  const points = Array.from({ length: Math.floor(vertices.length / 3) }, (_, index) => ({
    x: uncheckedAt(vertices, index * 3),
    y: uncheckedAt(vertices, index * 3 + 1),
    z: uncheckedAt(vertices, index * 3 + 2),
  }));
  return { kind: "convex", points };
}

/** Reads the maps and the world only: it builds no pending body and wakes none. */
function colliders(ctx: PluginContext): DebugCollider3D[] {
  const listed: DebugCollider3D[] = [];
  const pb = ctx.wasmBridge; // Null once torn down: there is no world to read.
  if (pb === null) return listed;
  const bridge = ctx._engine?.tryInject("wasm:bridge");
  for (const [slot, body] of ctx.bodyByEntity) {
    const { entityId, kind } = body;
    // A body the world disabled, or frozen with its dormant entity, touches nothing.
    if (off.has(body) || bridge?.isEntityDormant(slot, entityGeneration(entityId))) continue;
    const words = pb.physics3d_get_body_state(slot);
    if (words.length < 13) continue;
    const { position, rotation } = parseBodyState(words);
    const asleep = kind === "dynamic" && pb.physics3d_is_body_sleeping(slot);
    const state = kind === "fixed" ? "static" : asleep ? "asleep" : kind;
    const box = bulk.get(body);
    const records = ctx.localColliders.get(slot) ?? [];
    for (const record of box === undefined ? records : [box, ...records]) {
      // A note wins: a rebuild can put a mesh under the id of another shape.
      const note = held.get(record);
      const shape = off.has(record) ? undefined : (note?.shape ?? shapeOf(record.shape));
      if (shape === undefined) continue;
      const { offsetX = 0, offsetY = 0, offsetZ = 0, isSensor = false } = note ?? record;
      const { colliderId } = record;
      const offset = quatRotateVec3(rotation, { x: offsetX, y: offsetY, z: offsetZ });
      const axis = shape.kind === "capsule" && "axis" in record ? record.axis : undefined;
      const along = axis === "x" ? ALONG_X : axis === "z" ? ALONG_Z : undefined;
      listed.push({
        shape,
        x: position.x + offset.x,
        y: position.y + offset.y,
        z: position.z + offset.z,
        rotation: along === undefined ? rotation : quatMultiply(rotation, along),
        state,
        sensor: isSensor,
        entityId,
        ...(colliderId === undefined ? {} : { colliderId }),
      });
    }
  }
  return listed;
}

export function debugShapes(ctx: PluginContext): PhysicsDebug3D {
  const service = {
    [Symbol.toStringTag]: "physics3d-debug-shapes",
    visible: ctx.cfg.debug,
    colliders: () => colliders(ctx),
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
      const provides = Object.freeze([...(plugin.provides ?? []), "physics3d:debug"]);
      return Object.defineProperty(plugin, "provides", { value: provides, enumerable: true });
    };
  }
  return factory;
}
