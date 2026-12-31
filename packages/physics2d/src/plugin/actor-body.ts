/** The 2D encoder of the actor body of physics-core. The public index does not reach this file. */
import { onDestroy, onFactoryEnd, useEntityId } from "#gwen/actor";
import { uncheckedAt } from "@gwenjs/kit";
import { createActorBodies, ownsBody, type ActorBody } from "@gwenjs/physics-core";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";
import { Physics2DErrorCodes } from "../errors";
import { bodySeams, type BodySeam } from "../internal/body-owner.js";
import { BODY_KIND_CODE } from "../types/index";
import type { BodyKind, ColliderOptions, Physics2DAPI } from "../types/index";
import * as at from "./body-record";
import { warnSuspectCollider } from "./collider-management";
import { addShape, enableShape, removeShape } from "./debug-shapes";
import { setOwner } from "./entity-owner";
import { callPhysicsExport } from "./wasm-errors";

type RigidBodyOptions = NonNullable<Parameters<Physics2DAPI["addRigidBody"]>[4]>;
/**
 * The body of one actor. No `pose`: the body starts at the pose of the actor's node. A kinematic
 * `pose` wins over the node at every build, and `angle` (default 0) is the aim of that build.
 */
export type Body2D = Omit<RigidBodyOptions, "additionalSolverIterations"> & {
  readonly kind: BodyKind;
  readonly pose?: { readonly x: number; readonly y: number; readonly angle?: number | undefined };
};
/** The points of one collider in a build record, after the words of the records. */
export type PointsTail = {
  /** Its words. */
  readonly length: number;
  /** Writes its points from word `start`, and in the record at `base` its kind and where they are. */
  write(words: Uint32Array, floats: Float32Array, base: number, start: number): void;
};
/** One collider of an actor, in world units. */
export type Collider2D = Omit<ColliderOptions, "colliderId"> &
  (
    | { readonly shape: "box"; readonly hw: number; readonly hh: number }
    | { readonly shape: "ball"; readonly radius: number }
    | { readonly shape: "capsule"; readonly radius: number; readonly halfHeight: number }
    // Made by `points.ts` alone. The points are from the body, before the offset.
    | {
        readonly shape: "polygon" | "polyline";
        readonly points: readonly { readonly x: number; readonly y: number }[];
        readonly tail: PointsTail;
      }
  );

/** Keeps the index of a collider removed before the build: no size and no mass. */
const REMOVED: Collider2D = { shape: "ball", radius: 0, density: 0 };

/** One collider with the defaults; `numbers` go from `COLLIDER_A` to `COLLIDER_DENSITY`. */
function partOf({ layers, st }: BodySeam, c: Collider2D) {
  const [kind, a, b] =
    c.shape === "box"
      ? ([0, c.hw, c.hh] as const)
      : c.shape === "ball"
        ? ([1, c.radius, 0] as const)
        : c.shape === "capsule"
          ? ([2, c.radius, c.halfHeight] as const)
          : ([0, 0, 0] as const); // Its tail writes these three words.
  const { offsetX = 0, offsetY = 0, friction = 0.5, restitution = 0, density = 1 } = c;
  return {
    kind,
    tail: "tail" in c ? c.tail : undefined,
    numbers: [a, b, offsetX, offsetY, friction, restitution, density] as const,
    groups: layers.bitsOf(c, st),
    bits:
      (c.isSensor ? at.COLLIDER_FLAG_SENSOR : 0) |
      (c.oneWay ? at.COLLIDER_FLAG_ONE_WAY : 0) |
      // Rust decides what such a sensor weighs: 1 and "none" must not look the same.
      (c.density === undefined ? at.COLLIDER_FLAG_DENSITY_LEFT_OUT : 0),
  };
}

/** Dev only. The two sizes across a collider: of a polygon, those of the box around it. */
function sizesOf(c: Collider2D): readonly [width: number, height: number] | undefined {
  if (c.shape === "box") return [2 * c.hw, 2 * c.hh];
  if (c.shape === "ball" || c.shape === "capsule") return [2 * c.radius, 2 * c.radius];
  // A polyline has no area: a flat one is not a small collider.
  if (c.shape === "polyline") return undefined;
  const across = (values: readonly number[]) =>
    values.reduce((most, value) => Math.max(most, value), -Infinity) -
    values.reduce((least, value) => Math.min(least, value), Infinity);
  return [across(c.points.map(({ x }) => x)), across(c.points.map(({ y }) => y))];
}

/** Dev only. The size warning of the service adds, from the two sizes across, and the debug list. */
function noteCollider({ st, cfg }: BodySeam, slot: number, id: number, c: Collider2D): void {
  if (__GWEN_DEV__) {
    const sizes = sizesOf(c);
    if (sizes) warnSuspectCollider(st, cfg, ...sizes);
    addShape(st, slot, id, c);
  }
}

function removeCollider({ st, surface }: BodySeam, slot: number, id: number): void {
  callPhysicsExport(st, "physics_remove_collider", () =>
    surface.exports.physics_remove_collider(slot, id),
  );
  if (__GWEN_DEV__) removeShape(st, slot, id);
}

/** {@link writeRecord} with its colliders. Refused, the record takes no bit of the world. */
function buildRecord(
  seam: BodySeam,
  head: Parameters<typeof writeRecord>[1],
  colliders: readonly (Collider2D | undefined)[],
  fill: Parameters<typeof writeRecord>[3],
): number {
  return seam.layers.whole(() => {
    const parts = colliders.map((collider) => partOf(seam, collider ?? REMOVED));
    return writeRecord(seam, head, parts, fill);
  });
}

/**
 * Writes one body record and its colliders in the build buffer, then builds it: all or nothing.
 * `fill` writes the body words after the collider count. Returns the raw handle of the body.
 */
function writeRecord(
  { st, surface }: BodySeam,
  head: readonly [slot: number, kind: number, flags: number],
  parts: readonly ReturnType<typeof partOf>[],
  fill: (words: Uint32Array, floats: Float32Array) => void,
): number {
  const pb = surface.exports;
  const records = at.BODY_WORDS + parts.length * at.COLLIDER_WORDS;
  // The points of the polygons and polylines go after the records.
  let end = parts.reduce((sum, { tail }) => sum + (tail?.length ?? 0), records);
  const address = pb.physics_reserve_body_buffer(end);
  const memory = surface.memory;
  // Read after the reserve call, which can move it. Address 0: no room, and no write there.
  if (memory === null || address === 0) {
    throw new GwenError(Physics2DErrorCodes.INVALID_BODY_RECORD, "no room for the build buffer.");
  }
  const words = new Uint32Array(memory.buffer, address, end).fill(0);
  const floats = new Float32Array(memory.buffer, address, end);
  // Each `set` follows the order of the layout, from the word it names.
  words.set([...head, parts.length], at.BODY_SLOT);
  fill(words, floats);
  parts.forEach(({ kind, numbers, groups, bits, tail }, index) => {
    const base = at.BODY_WORDS + index * at.COLLIDER_WORDS;
    words.set([kind, bits], base + at.COLLIDER_KIND);
    floats.set(numbers, base + at.COLLIDER_A);
    words.set(groups, base + at.COLLIDER_MEMBERSHIP);
    tail?.write(words, floats, base, (end -= tail.length));
  });
  callPhysicsExport(st, "physics_build_bodies", () => pb.physics_build_bodies(records));
  // A new view: the build can grow the memory. The slot word now holds the raw body handle.
  const [handle = 0] = new Uint32Array(memory.buffer, address + at.BODY_SLOT * 4, 1);
  return handle;
}

/**
 * Puts the node of a new body at its start pose, in the world, so a picture before the first step
 * draws it there. Before the aim of the body: a teleport drops the aim.
 */
function placeNode(
  { st, surface }: BodySeam,
  slot: number,
  pose: NonNullable<Body2D["pose"]>,
): void {
  const pb = surface.exports;
  const nodes = st.currentEngine?.tryInject("wasm:bridge")?.engine();
  const memory = surface.memory;
  // A body still to step reads the world rotation of its node: that minus the local one is the parents'.
  if (nodes && memory && pb.physics_read_position(slot)) {
    const read = new Float32Array(memory.buffer, pb.physics_get_read_scratch_ptr(), 3);
    const parents = uncheckedAt(read, 2) - nodes.get_entity_local_rotation(slot);
    nodes.set_entity_local_rotation(slot, (pose.angle || 0) - parents);
  }
  callPhysicsExport(st, "physics_teleport_body", () =>
    pb.physics_teleport_body(slot, pose.x, pose.y),
  );
}

/** Builds the body of an actor with its colliders and records its owner. */
function build(
  seam: BodySeam,
  entityId: EntityId,
  body: Body2D | undefined,
  colliders: readonly (Collider2D | undefined)[],
  atNode: boolean,
): void {
  const { st, surface } = seam;
  const pb = surface.exports;
  // A body composable of its own, or the service, made a body first.
  if (ownsBody(st, entityId)) {
    throw new GwenError(Physics2DErrorCodes.BODY_ALREADY_EXISTS, "the actor already has a body.");
  }
  const slot = entityIndex(entityId);
  const { kind = "fixed", ccdEnabled: ccd, initialVelocity: speed } = body ?? {};
  const pose = atNode && kind !== "kinematic" ? undefined : body?.pose;
  const flags =
    (pose ? at.BODY_FLAG_POSE : 0) |
    (body?.fixedRotation ? at.BODY_FLAG_FIXED_ROTATION : 0) |
    (ccd === undefined ? 0 : at.BODY_FLAG_CCD_SET) |
    (ccd ? at.BODY_FLAG_CCD_ON : 0);
  const { mass = 0, gravityScale = 1, linearDamping = 0, angularDamping = 0 } = body ?? {};
  const motion = [mass, gravityScale, linearDamping, angularDamping];
  const values = [pose?.x ?? 0, pose?.y ?? 0, ...motion, speed?.vx ?? 0, speed?.vy ?? 0];
  const head = [slot, BODY_KIND_CODE[kind], flags] as const;
  const handle = buildRecord(seam, head, colliders, (_, floats) => floats.set(values, at.BODY_X));
  setOwner(st, slot, entityId, handle);
  st.kindBySlot.set(slot, kind);
  // Here, not in the composable: a service call or a scene wake builds too. Through the export:
  // the service would build this record again.
  if (kind === "kinematic" && pose) {
    placeNode(seam, slot, pose);
    callPhysicsExport(st, "physics_set_kinematic_position", () =>
      pb.physics_set_kinematic_position(slot, pose.x, pose.y, pose.angle || 0),
    );
  }
  colliders.forEach((collider, id) => {
    st.group(entityId, id, collider?.group);
    if (collider === undefined) removeCollider(seam, slot, id);
    else if (__GWEN_DEV__) noteCollider(seam, slot, id, collider);
  });
}

type Records = ReturnType<typeof createActorBodies<Body2D, Collider2D>>;

const bodies = new WeakMap<Physics2DAPI, Records>();

function bodiesOf(physics: Physics2DAPI): Records {
  const seam = bodySeams.get(physics);
  if (seam === undefined) {
    throw new GwenError(Physics2DErrorCodes.NOT_INITIALIZED, "no physics2d plugin made it.");
  }
  const { st, surface } = seam;
  const use = createActorBodies<Body2D, Collider2D>({
    build: (entityId, body, colliders, atNode) => build(seam, entityId, body, colliders, atNode),
    removeBody: (entityId) => physics.removeBody(entityId),
    refuseSecondBody(first, second) {
      throw new GwenError(
        Physics2DErrorCodes.BODY_ALREADY_EXISTS,
        `${first}() and ${second}() in one actor, which holds one body. Keep one body composable.`,
      );
    },
    // Spread, so a production build has no such property.
    ...(__GWEN_DEV__
      ? { hasOtherCollider: (entityId: EntityId) => st.pending.get(entityId)?.shaped === true }
      : {}),
    warnNoCollider(actor) {
      if (__GWEN_DEV__) {
        st.log.warn(
          `[PHYSICS2D:BODY_WITHOUT_COLLIDER] The body of actor "${actor}" has no collider: ` +
            `nothing can touch it. Add a collider in the factory of the actor.`,
        );
      }
    },
    add(entityId, id, collider, body) {
      const slot = entityIndex(entityId);
      // The service removed the body in the factory: this collider makes a new one, alone.
      if (!st.handleBySlot.has(slot)) {
        const removed = Array.from({ length: id }, () => undefined);
        return build(seam, entityId, body, [...removed, collider], false);
      }
      // An add record: it only adds. The kind and the mass of the body say whether it weighs.
      const head = [slot, BODY_KIND_CODE[body?.kind ?? "fixed"], at.BODY_FLAG_ADD] as const;
      buildRecord(seam, head, [collider], (words, floats) => {
        floats[at.BODY_MASS] = body?.mass ?? 0;
        words[at.BODY_FIRST_COLLIDER] = id;
      });
      st.group(entityId, id, collider.group);
      if (__GWEN_DEV__) noteCollider(seam, slot, id, collider);
    },
    remove(entityId, id) {
      removeCollider(seam, entityIndex(entityId), id);
      st.group(entityId, id);
    },
    setEnabled(entityId, id, on) {
      callPhysicsExport(st, "physics_set_collider_enabled", () =>
        surface.exports.physics_set_collider_enabled(entityIndex(entityId), id, on),
      );
      if (__GWEN_DEV__) enableShape(st, entityIndex(entityId), id, on);
    },
    setMaterial(entityId, id, { friction = 0.5, restitution = 0 }) {
      const slot = entityIndex(entityId);
      callPhysicsExport(st, "physics_set_collider_material", () =>
        surface.exports.physics_set_collider_material(slot, id, friction, restitution),
      );
    },
    setGroup(entityId, id, collider, inWorld) {
      // One call: a `setGroup` that WASM refuses takes no bit of the world.
      seam.layers.whole(() => {
        // Before the test: a 33rd group of the world throws with no body in the world too.
        const [membership, filter] = seam.layers.bitsOf(collider, st);
        if (!inWorld) return;
        callPhysicsExport(st, "physics_set_collider_groups", () =>
          surface.exports.physics_set_collider_groups(
            entityIndex(entityId),
            id,
            membership,
            filter,
          ),
        );
        st.group(entityId, id, collider.group);
      });
    },
  });
  bodies.set(physics, use);
  return use;
}

/** The handle of the body `entityId` has in the world of `physics`, `undefined` with none. */
export function bodyHandleOf(physics: Physics2DAPI, entityId: EntityId): number | undefined {
  const st = bodySeams.get(physics)?.st;
  // By owner: the slot of a destroyed actor serves another entity.
  return st && ownsBody(st, entityId) ? st.handleBySlot.get(entityIndex(entityId)) : undefined;
}

/**
 * The record of the body of the actor being built, in the world of `physics`. Factory only:
 * a refusal names `composable`.
 */
export function useActorBody2D(
  physics: Physics2DAPI,
  composable?: string,
): ActorBody<Body2D, Collider2D> {
  const record = (bodies.get(physics) ?? bodiesOf(physics))(composable);
  const entityId = useEntityId("useActorBody2D");
  // Until the factory ends, a service call that names the actor builds the record first.
  const pending = bodySeams.get(physics)?.st.pending;
  if (pending !== undefined && !pending.has(entityId)) {
    pending.set(entityId, record);
    const forget = (): void => void pending.delete(entityId);
    onFactoryEnd(forget);
    // A factory that throws has no end.
    onDestroy(forget);
  }
  return record;
}
