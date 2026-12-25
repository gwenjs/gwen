/** The 2D encoder of the actor body of physics-core. The public index does not reach this file. */
import { onDestroy, onFactoryEnd, useEntityId } from "#gwen/actor";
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
  readonly layer?: ColliderOptions["layer"] | undefined; // Default of every collider.
  readonly mask?: ColliderOptions["mask"] | undefined;
  readonly pose?: { readonly x: number; readonly y: number; readonly angle?: number | undefined };
};
/** One collider of an actor, in world units. */
export type Collider2D = Omit<ColliderOptions, "colliderId"> &
  (
    | { readonly shape: "box"; readonly hw: number; readonly hh: number }
    | { readonly shape: "ball"; readonly radius: number }
    | { readonly shape: "capsule"; readonly radius: number; readonly halfHeight: number }
  );

/** Keeps the index of a collider removed before the build: no size and no mass. */
const REMOVED: Collider2D = { shape: "ball", radius: 0, density: 0 };

/** One collider with the defaults; `numbers` go from `COLLIDER_A` to `COLLIDER_DENSITY`. */
function partOf({ maskOf }: BodySeam, c: Collider2D, body: Body2D | undefined) {
  const [kind, a, b] =
    c.shape === "box"
      ? ([0, c.hw, c.hh] as const)
      : c.shape === "ball"
        ? ([1, c.radius, 0] as const)
        : ([2, c.radius, c.halfHeight] as const);
  const { offsetX = 0, offsetY = 0, friction = 0.5, restitution = 0, density = 1 } = c;
  const { layer = body?.layer, mask = body?.mask } = c; // The collider wins, 0 included.
  return {
    kind,
    numbers: [a, b, offsetX, offsetY, friction, restitution, density] as const,
    groups: [maskOf(layer, "layer"), maskOf(mask, "mask")] as const,
    sensor: c.isSensor ? 1 : 0,
    oneWay: c.oneWay ? 1 : 0,
  };
}

/** The box and ball adds check no number: refuse here what the capsule add refuses. */
function checkLate(numbers: ReturnType<typeof partOf>["numbers"]): void {
  const [a, b, , , , , density] = numbers;
  let why: string | undefined;
  if (numbers.some((value) => !Number.isFinite(Math.fround(value)))) why = "is not finite";
  else if (a < 0 || b < 0 || density < 0) why = "must not be negative";
  else if (a > 1e7 || b > 1e7) why = "is larger than the accepted magnitude"; // MAX_WORLD_EXTENT
  if (why === undefined) return;
  throw new GwenError(Physics2DErrorCodes.INVALID_COLLIDER, `collider refused: a value ${why}`);
}

/** Dev only. The size warning of the service adds, from the two sizes across the collider. */
function warnSize({ st, cfg }: BodySeam, c: Collider2D): void {
  if (__GWEN_DEV__) {
    const [width, height] = c.shape === "box" ? [c.hw, c.hh] : [c.radius, c.radius];
    warnSuspectCollider(st, cfg, 2 * width, 2 * height);
  }
}

function removeCollider({ st, surface }: BodySeam, slot: number, id: number): void {
  callPhysicsExport(st, "physics_remove_collider", () =>
    surface.exports.physics_remove_collider(slot, id),
  );
  if (__GWEN_DEV__) removeShape(st, slot, id);
}

/** Writes the record in the build buffer, builds it and records the owner of the body. */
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
  // Before the reserve call: an unknown layer throws here.
  const parts = colliders.map((collider) => partOf(seam, collider ?? REMOVED, body));
  const length = at.BODY_WORDS + parts.length * at.COLLIDER_WORDS;
  const address = pb.physics_reserve_body_buffer(length);
  const memory = surface.memory;
  // Read after the reserve call, which can move it. Address 0: no room, and no write there.
  if (memory === null || address === 0) {
    throw new GwenError(Physics2DErrorCodes.INVALID_BODY_RECORD, "no room for the build buffer.");
  }
  const words = new Uint32Array(memory.buffer, address, length).fill(0);
  const floats = new Float32Array(memory.buffer, address, length);
  const slot = entityIndex(entityId);
  const { kind = "fixed", ccdEnabled: ccd, initialVelocity: speed } = body ?? {};
  const pose = atNode && kind !== "kinematic" ? undefined : body?.pose;
  const flags =
    (pose ? at.BODY_FLAG_POSE : 0) |
    (body?.fixedRotation ? at.BODY_FLAG_FIXED_ROTATION : 0) |
    (ccd === undefined ? 0 : at.BODY_FLAG_CCD_SET) |
    (ccd ? at.BODY_FLAG_CCD_ON : 0);
  // Each `set` follows the order of the layout, from the word it names.
  words.set([slot, BODY_KIND_CODE[kind], flags, parts.length], at.BODY_SLOT);
  const { mass = 0, gravityScale = 1, linearDamping = 0, angularDamping = 0 } = body ?? {};
  const motion = [mass, gravityScale, linearDamping, angularDamping];
  floats.set([pose?.x ?? 0, pose?.y ?? 0, ...motion, speed?.vx ?? 0, speed?.vy ?? 0], at.BODY_X);
  parts.forEach(({ kind: shape, numbers, groups, sensor, oneWay }, id) => {
    const base = at.BODY_WORDS + id * at.COLLIDER_WORDS;
    const bits = sensor * at.COLLIDER_FLAG_SENSOR + oneWay * at.COLLIDER_FLAG_ONE_WAY;
    words.set([shape, bits], base + at.COLLIDER_KIND);
    floats.set(numbers, base + at.COLLIDER_A);
    words.set(groups, base + at.COLLIDER_MEMBERSHIP);
  });
  callPhysicsExport(st, "physics_build_bodies", () => pb.physics_build_bodies(length));
  // A new view: the build can grow the memory. The slot word now holds the raw body handle.
  const [handle = 0] = new Uint32Array(memory.buffer, address + at.BODY_SLOT * 4, 1);
  setOwner(st, slot, entityId, handle);
  st.kindBySlot.set(slot, kind);
  // Here, not in the composable: a service call or a scene wake builds too. Through the export:
  // the service would build this record again.
  if (kind === "kinematic" && pose) {
    callPhysicsExport(st, "physics_set_kinematic_position", () =>
      pb.physics_set_kinematic_position(slot, pose.x, pose.y, pose.angle || 0),
    );
  }
  colliders.forEach((collider, id) => {
    if (collider === undefined) removeCollider(seam, slot, id);
    else if (__GWEN_DEV__) {
      warnSize(seam, collider);
      addShape(st, slot, id, collider);
    }
  });
}

const bodies = new WeakMap<Physics2DAPI, () => ActorBody<Body2D, Collider2D>>();

function bodiesOf(physics: Physics2DAPI): () => ActorBody<Body2D, Collider2D> {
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
      const pb = surface.exports;
      const handle = st.handleBySlot.get(entityIndex(entityId));
      // The service removed the body in the factory: this collider makes a new one, alone.
      if (handle === undefined) {
        const removed = Array.from({ length: id }, () => undefined);
        return build(seam, entityId, body, [...removed, collider], false);
      }
      const { kind, numbers, groups, sensor, oneWay } = partOf(seam, collider, body);
      checkLate(numbers);
      const [a, b, x, y, friction, restitution, density] = numbers;
      // As the build: a dynamic body with a mass takes colliders that weigh nothing.
      const massed = body?.kind === "dynamic" && (body.mass ?? 0) > 0;
      const surfaceArgs = [restitution, friction, sensor, massed ? 0 : density] as const;
      const rest = [...groups, id, x, y] as const;
      if (kind === 0) {
        callPhysicsExport(st, "physics_add_box_collider", () =>
          pb.physics_add_box_collider(handle, a, b, ...surfaceArgs, ...rest, oneWay),
        );
        // The ball add has no one-way flag: a one-way ball is a capsule of half height `b`, 0.
      } else if (kind === 1 && oneWay === 0) {
        callPhysicsExport(st, "physics_add_ball_collider", () =>
          pb.physics_add_ball_collider(handle, a, ...surfaceArgs, ...rest),
        );
      } else {
        callPhysicsExport(st, "physics_add_capsule_collider", () =>
          pb.physics_add_capsule_collider(handle, a, b, ...surfaceArgs, ...rest, oneWay),
        );
      }
      if (__GWEN_DEV__) {
        warnSize(seam, collider);
        addShape(st, entityIndex(entityId), id, collider);
      }
    },
    remove: (entityId, id) => removeCollider(seam, entityIndex(entityId), id),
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

/** The record of the body of the actor being built, in the world of `physics`. Factory only. */
export function useActorBody2D(physics: Physics2DAPI): ActorBody<Body2D, Collider2D> {
  const record = (bodies.get(physics) ?? bodiesOf(physics))();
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
