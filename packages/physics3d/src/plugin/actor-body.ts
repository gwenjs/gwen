/** The 3D encoder of the actor body of physics-core. The public index does not reach this file. */
import { onDestroy, onEnable, onFactoryEnd, tryUseEntityId, useEntityId } from "#gwen/actor";
import {
  createActorBodies,
  ownsBody,
  type ActorBody,
  type ColliderSurface,
} from "@gwenjs/physics-core";
import type { Quat, Vec3 } from "@gwenjs/math";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";
import { liveWasmBridge } from "../internal/unchecked";
import type { Physics3DAPI } from "../types/api";
import type { BodyKind, Physics3DBodyHandle, Physics3DBodyOptions } from "../types/bodies";
import type { Physics3DColliderOptions, Physics3DColliderShape } from "../types/colliders";
import type { MeshHook } from "./actor-mesh";
import { applyWasmBodyOptions } from "./body-management";
import * as at from "./body-record";
import { addColliderImpl, trackLocalCollider } from "./collider-management";
import { noteEnabled } from "./debug-shapes";
import { onRecordBody, warnIgnoredDensity, withoutSolidDensity } from "./density-warning";
import { entitySlot, setBodyOwner } from "./entity-owner";
import { kindToU8, resolveColliderMaterial } from "./physics3d-utils";
import { bodySeams, bvhKey, type PluginContext } from "./plugin-context";
import { callPhysics3DExport } from "./wasm-errors";

type Pose = { readonly position: Partial<Vec3>; readonly rotation?: Partial<Quat> | undefined };
/** With no `pose`, the body starts at the actor's node. `mass` is the total mass. */
export type Body3D = Omit<
  Physics3DBodyOptions,
  "kind" | "colliders" | "initialPosition" | "initialRotation"
> & {
  readonly kind: BodyKind;
  readonly pose?: () => Pose | undefined; // Read at each build.
};
type Shape<T> = Extract<Physics3DColliderShape, { type: T }>;
type Never = "isSensor" | "offsetX" | "offsetY" | "offsetZ" | "oneWay";
/** One collider of an actor. The types refuse what the exports of its shape cannot do. */
export type Collider3D = Omit<
  Physics3DColliderOptions,
  "colliderId" | "shape" | "__bvhUrl" | keyof ColliderSurface
> &
  ColliderSurface &
  (
    | {
        readonly shape: Shape<"box" | "sphere" | "capsule">;
        readonly oneWay?: boolean;
        readonly axis?: "x" | "y" | "z"; // Capsule only.
      }
    | {
        readonly shape: Shape<"mesh" | "convex">;
        readonly oneWay?: never;
        readonly mesh?: MeshHook; // Not for a convex.
      }
    | ({ readonly shape: Shape<"heightfield">; readonly mesh?: MeshHook } & {
        readonly [K in Never]?: never;
      })
  );

type RoundShape = Shape<"box" | "sphere" | "capsule">;
/** A collider the build record can hold. */
type Recorded = Extract<Collider3D, { readonly shape: RoundShape }>;

function isRecorded(collider: Collider3D | undefined): collider is Recorded {
  const type = collider?.shape.type;
  return type === "box" || type === "sphere" || type === "capsule";
}

/** Kind and sizes of a shape in the build record. */
function sizesOf(shape: RoundShape) {
  if (shape.type === "box") return [0, shape.halfX, shape.halfY, shape.halfZ] as const;
  if (shape.type === "sphere") return [1, shape.radius, 0, 0] as const;
  return [2, shape.radius, shape.halfHeight, 0] as const;
}

/** The collider with its id. */
function optionsOf(id: number, collider: Collider3D) {
  return { ...collider, colliderId: id };
}

/** `addColliderImpl`, or the `mesh` hook of a mesh or a heightfield that has one. */
function addShape(ctx: PluginContext, entityId: EntityId, options: ReturnType<typeof optionsOf>) {
  let sent = options;
  const slot = entitySlot(entityId);
  if (onRecordBody(ctx, slot)) {
    // Here: the service sees no `density` left to warn about.
    if (__GWEN_DEV__) {
      if (!options.isSensor) warnIgnoredDensity(ctx, slot, options);
    }
    sent = withoutSolidDensity(options);
  }
  if ("mesh" in sent && sent.mesh) return sent.mesh(ctx, entityId, sent);
  addColliderImpl(ctx, entityId, sent);
}

/** A mesh still loading, failed or aborted: Rust holds no collider to write. */
function isAbsent(ctx: PluginContext, slot: number, id: number): boolean {
  const load = ctx._pendingBvhLoads.get(bvhKey(slot, id));
  return load?.landed === false && load.body === ctx.bodyByEntity.get(slot);
}

/** Puts the body of `slot` at `position`, and its node there too with the rotation of the body. */
function teleport(ctx: PluginContext, slot: number, { x, y, z }: Vec3): void {
  callPhysics3DExport(ctx, "physics3d_teleport_body", () =>
    // A placement, not a game teleport: the turn a hero waits for stays.
    liveWasmBridge(ctx.wasmBridge).physics3d_teleport_body(slot, x, y, z, false),
  );
}

/** Writes the record in the build buffer and builds it. */
function writeAndBuild(
  ctx: PluginContext,
  handle: Physics3DBodyHandle,
  body: Body3D | undefined,
  colliders: readonly Recorded[],
): void {
  const pb = liveWasmBridge(ctx.wasmBridge);
  // All three before the reserve call: a 33rd group throws here, and a warning or the pose
  // of the node can grow the memory, which detaches the views.
  const pose = body?.pose?.();
  const parts = colliders.map((collider, id) => {
    const options = withoutSolidDensity(optionsOf(id, collider));
    return [collider, options, ctx.layerRegistry.bitsOf(options, ctx)] as const;
  });
  const length = at.BODY_WORDS + colliders.length * at.COLLIDER_WORDS;
  const address = pb.physics3d_reserve_body_buffer(length);
  const memory = ctx.coreBridge?.memory;
  // Read after the reserve call, which can move it. Address 0: no room, and no write there.
  if (!memory || address === 0) {
    throw new GwenError(Physics3DErrorCodes.INVALID_BODY_RECORD, "no room for the build buffer.");
  }
  const words = new Uint32Array(memory.buffer, address, length).fill(0);
  const floats = new Float32Array(memory.buffer, address, length);
  const ccd = body?.ccdEnabled;
  const flags =
    (pose ? at.BODY_FLAG_POSE : 0) |
    (body?.fixedRotation ? at.BODY_FLAG_FIXED_ROTATION : 0) |
    (ccd === undefined ? 0 : at.BODY_FLAG_CCD_SET) |
    (ccd ? at.BODY_FLAG_CCD_ON : 0);
  const slot = entitySlot(handle.entityId);
  words.set([slot, kindToU8(handle.kind), flags, colliders.length], at.BODY_SLOT);
  const { x = 0, y = 0, z = 0 } = pose?.position ?? {};
  const { x: qx = 0, y: qy = 0, z: qz = 0, w = 1 } = pose?.rotation ?? {};
  const { x: vx = 0, y: vy = 0, z: vz = 0 } = body?.initialLinearVelocity ?? {};
  const { x: ax = 0, y: ay = 0, z: az = 0 } = body?.initialAngularVelocity ?? {};
  // A dynamic body always has a mass, so its shapes weigh nothing.
  const mass = handle.kind === "dynamic" ? handle.mass : 0;
  const damping = [handle.linearDamping, handle.angularDamping] as const;
  floats.set([x, y, mass, body?.gravityScale ?? 1, ...damping, vx, vy], at.BODY_X);
  floats.set([z, qx, qy, qz, w, vz, ax, ay, az], at.BODY_Z);
  parts.forEach(([collider, options, groups], id) => {
    const base = at.BODY_WORDS + id * at.COLLIDER_WORDS;
    const [kind, a, b, c] = sizesOf(collider.shape);
    const { friction, restitution, density } = resolveColliderMaterial(options);
    const { offsetX = 0, offsetY = 0, offsetZ = 0, isSensor, oneWay } = collider;
    const axis = "axis" in collider ? collider.axis : undefined;
    const bits =
      (isSensor ? at.COLLIDER_FLAG_SENSOR : 0) |
      (oneWay ? at.COLLIDER_FLAG_ONE_WAY : 0) |
      (options.density === undefined ? at.COLLIDER_FLAG_DENSITY_LEFT_OUT : 0) |
      (axis === "x" ? at.COLLIDER_FLAG_AXIS_X : axis === "z" ? at.COLLIDER_FLAG_AXIS_Z : 0);
    words.set([kind, bits], base + at.COLLIDER_KIND);
    floats.set([a, b, offsetX, offsetY, friction, restitution, density], base + at.COLLIDER_A);
    words.set(groups, base + at.COLLIDER_MEMBERSHIP);
    floats.set([c, offsetZ], base + at.COLLIDER_C);
  });
  callPhysics3DExport(ctx, "physics3d_build_bodies", () => pb.physics3d_build_bodies(length));
  // The node takes the start pose now: a picture before the first step draws it there.
  if (pose && handle.kind !== "fixed") teleport(ctx, slot, { x, y, z });
  applyWasmBodyOptions(ctx, slot, body?.quality ? { quality: body.quality } : {});
}

/** The id of the body it makes, `undefined` when the shapes join a body of the service. */
function build(
  ctx: PluginContext,
  physics: Physics3DAPI,
  entityId: EntityId,
  body: Body3D | undefined,
  colliders: readonly (Collider3D | undefined)[],
): number | undefined {
  const served = ownsBody(ctx, entityId);
  // A body composable and `physics.createBody` in one actor.
  if (served && body !== undefined) {
    throw new GwenError(Physics3DErrorCodes.BODY_ALREADY_EXISTS, "the actor already has a body.");
  }
  // The late adds below name the actor: they must not build it again.
  const record = ctx.pending.get(entityId);
  ctx.pending.delete(entityId);
  if (served) {
    colliders.forEach((collider, id) => {
      if (collider) addShape(ctx, entityId, optionsOf(id, collider));
    });
    if (record) ctx.pending.set(entityId, record);
    return undefined;
  }
  const slot = entitySlot(entityId);
  const { kind = "fixed", mass = 1, linearDamping = 0, angularDamping = 0 } = body ?? {};
  // A build that removes its body takes no bit.
  const taken = ctx.layerRegistry.taken;
  try {
    const handle: Physics3DBodyHandle = {
      bodyId: ctx.nextBodyId++,
      entityId,
      kind,
      mass: Math.max(0.0001, mass),
      linearDamping: Math.max(0, linearDamping),
      angularDamping: Math.max(0, angularDamping),
    };
    // The record stops at the first entry it cannot hold, a removed one too. The rest is added
    // late, each at its index: a stand-in would leave its mark on the CCD thickness of the body.
    const recorded: Recorded[] = [];
    for (const collider of colliders) {
      if (!isRecorded(collider)) break;
      recorded.push(collider);
    }
    writeAndBuild(ctx, handle, body, recorded);
    ctx.recordBodies.add(handle);
    setBodyOwner(ctx, slot, handle);
    colliders.forEach((collider, id) => {
      if (collider === undefined) return;
      const options = optionsOf(id, collider);
      if (id < recorded.length) {
        ctx.group(entityId, id, options.group);
        if (__GWEN_DEV__) warnIgnoredDensity(ctx, slot, options);
        return void trackLocalCollider(ctx, slot, options, id);
      }
      addShape(ctx, entityId, options);
    });
    return handle.bodyId;
  } catch (err: unknown) {
    ctx.layerRegistry.freeAfter(taken);
    physics.removeBody(entityId);
    throw err;
  } finally {
    if (record) ctx.pending.set(entityId, record);
  }
}

/** One world pose of `transform3d_read_world`: ten floats, position then rotation then scale. */
const NODE_BYTES = 40;

/**
 * The world pose of the node of `entityId`, `undefined` with none. No `useTransform3D()`: it makes
 * a node, and one made before the build of a body with a start pose would stay at the origin.
 */
function nodePose(ctx: PluginContext, entityId: EntityId) {
  const core = ctx._engine?.tryInject("wasm:bridge");
  if (!core) return;
  const address = core.allocSharedBuffer(NODE_BYTES);
  try {
    const memory = core.getLinearMemory();
    if (!memory || !core.engine().transform3d_read_world(entitySlot(entityId), address)) return;
    // Read after the call, which can move the memory.
    const world = new Float32Array(memory.buffer, address, NODE_BYTES / 4);
    const [x = 0, y = 0, z = 0, qx = 0, qy = 0, qz = 0, qw = 1] = world;
    return { position: { x, y, z }, rotation: { x: qx, y: qy, z: qz, w: qw } };
  } finally {
    core.freeSharedBuffer(address, NODE_BYTES);
  }
}

type Bodies = {
  readonly use: ReturnType<typeof createActorBodies<Body3D, Collider3D>>;
  /** The id of the last body a record with no body composable made, by actor. */
  readonly lone: Map<EntityId, number>;
};

const bodies = new WeakMap<Physics3DAPI, Bodies>();

function bodiesOf(physics: Physics3DAPI): Bodies {
  const ctx = bodySeams.get(physics);
  if (ctx === undefined) {
    throw new GwenError(Physics3DErrorCodes.NOT_INITIALIZED, "no physics3d plugin made it.");
  }
  const call = (name: string, run: () => unknown) => void callPhysics3DExport(ctx, name, run);
  const bridge = () => liveWasmBridge(ctx.wasmBridge);
  const lone = new Map<EntityId, number>();
  // One object per actor life, so a hot swap or a new actor starts with none.
  const built = new WeakSet<Body3D>();
  const make = (
    entityId: EntityId,
    body: Body3D | undefined,
    colliders: readonly (Collider3D | undefined)[],
    atNode = false,
  ): void => {
    // At a later build a dynamic body starts at its node. One never built keeps its start pose.
    const moved = atNode && body?.kind === "dynamic" && built.has(body);
    const from = moved ? { ...body, pose: () => nodePose(ctx, entityId) ?? body.pose?.() } : body;
    const made = build(ctx, physics, entityId, from, colliders);
    if (body === undefined) {
      if (made !== undefined) lone.set(entityId, made);
    } else built.add(body);
  };
  const use = createActorBodies<Body3D, Collider3D>({
    build: make,
    removeBody: (entityId) => void physics.removeBody(entityId),
    // With its joints, its character controller and the shapes of the service.
    keeps: (entityId) => ownsBody(ctx, entityId),
    // Spread, so a production build has no such property.
    ...(__GWEN_DEV__
      ? {
          hasOtherCollider: (entityId: EntityId) =>
            ctx.pending.get(entityId)?.shaped === true ||
            (ctx.localColliders.get(entitySlot(entityId))?.length ?? 0) > 0,
        }
      : {}),
    refuseSecondBody(first, second) {
      throw new GwenError(
        Physics3DErrorCodes.BODY_ALREADY_EXISTS,
        `${first}() and ${second}() in one actor, which holds one body. Keep one body composable.`,
      );
    },
    warnNoCollider(actor) {
      if (__GWEN_DEV__) {
        ctx.log.warn(
          `[PHYSICS3D:BODY_WITHOUT_COLLIDER] The body of actor "${actor}" has no collider: ` +
            `nothing can touch it. Add a collider in the factory of the actor.`,
        );
      }
    },
    add(entityId, id, collider, body) {
      if (ownsBody(ctx, entityId)) {
        addShape(ctx, entityId, optionsOf(id, collider));
        // Rapier adds it enabled even on a body that is off.
        this.setEnabled(entityId, id, true);
        return;
      }
      // The service removed the body in the factory: this collider makes a new one, alone.
      const removed = Array.from({ length: id }, () => undefined);
      make(entityId, body, [...removed, collider]);
    },
    // Without a build: a service call reads this too.
    freeIndex(entityId, from) {
      if (!ownsBody(ctx, entityId)) return from;
      const held = ctx.localColliders.get(entitySlot(entityId));
      let id = from;
      while (held?.some((collider) => collider.colliderId === id)) id += 1;
      return id;
    },
    remove: (entityId, id) => void physics.removeCollider(entityId, id),
    setEnabled(entityId, id, on) {
      const slot = entitySlot(entityId);
      if (isAbsent(ctx, slot, id)) return;
      call("physics3d_set_collider_enabled", () =>
        bridge().physics3d_set_collider_enabled(slot, id, on),
      );
      if (__GWEN_DEV__) noteEnabled(ctx, slot, id, on);
    },
    setMaterial(entityId, id, collider) {
      const { friction, restitution } = resolveColliderMaterial(collider);
      const slot = entitySlot(entityId);
      if (isAbsent(ctx, slot, id)) return;
      call("physics3d_set_collider_material", () =>
        bridge().physics3d_set_collider_material(slot, id, friction, restitution),
      );
    },
    setGroup(entityId, id, collider, inWorld) {
      // One call: a `setGroup` that WASM refuses takes no bit of the world.
      ctx.layerRegistry.whole(() => {
        // Before the tests: a 33rd group throws for a mesh still loading too.
        const [membership, filter] = ctx.layerRegistry.bitsOf(collider, ctx);
        const slot = entitySlot(entityId);
        if (!inWorld || isAbsent(ctx, slot, id)) return;
        call("physics3d_set_collider_groups", () =>
          bridge().physics3d_set_collider_groups(slot, id, membership, filter),
        );
        ctx.group(entityId, id, collider.group);
      });
    },
  });
  const made = { use, lone };
  bodies.set(physics, made);
  return made;
}

/**
 * Puts the node of a body moved out of its build at the pose of that body, so a picture before the
 * next step draws it there. A fixed body keeps its node.
 */
export function placeNodeAtBody(physics: Physics3DAPI, entityId: EntityId): void {
  const ctx = bodySeams.get(physics);
  const at = physics.getBodyState(entityId)?.position;
  if (ctx === undefined || at === undefined) return;
  const slot = entitySlot(entityId);
  if (ctx.bodyByEntity.get(slot)?.kind !== "fixed") teleport(ctx, slot, at);
}

/** The id of the body `entityId` has in the world of `physics`, `undefined` with none. */
export function bodyIdOf(physics: Physics3DAPI, entityId: EntityId): number | undefined {
  const ctx = bodySeams.get(physics);
  // By owner: the slot of a destroyed actor serves another entity.
  if (ctx === undefined || !ownsBody(ctx, entityId)) return undefined;
  return ctx.bodyByEntity.get(entitySlot(entityId))?.bodyId;
}

/** Dev: the actors whose factory declares a joint. */
const jointed = new Set<EntityId>();

/** A factory declares a joint: its end needs the body of the actor, in a dormant hot swap too. */
export function noteJoint(owner: EntityId): void {
  if (__GWEN_DEV__) {
    jointed.add(owner);
    onDestroy(() => void jointed.delete(owner));
  }
}

/**
 * Dev, before `use()`, so before the end that the record registers: a dormant hot swap builds no
 * body there, and a joint made after that end would find none.
 */
function buildForJoint(physics: Physics3DAPI): void {
  const owner = tryUseEntityId();
  const pending = bodySeams.get(physics)?.pending;
  if (owner === undefined || pending === undefined || pending.has(owner)) return;
  onFactoryEnd(() => {
    if (jointed.has(owner)) pending.get(owner)?.build();
  });
}

/**
 * The record of the body of the actor being built, in the world of `physics`. Factory only:
 * a refusal names `composable`.
 */
export function useActorBody3D(
  physics: Physics3DAPI,
  composable?: string,
): ActorBody<Body3D, Collider3D> {
  const { use, lone } = bodies.get(physics) ?? bodiesOf(physics);
  if (__GWEN_DEV__) buildForJoint(physics);
  const record = use(composable);
  const entityId = useEntityId("useActorBody3D");
  // Until the factory ends, a service call that names the actor builds the record first.
  const pending = bodySeams.get(physics)?.pending;
  if (pending !== undefined && !pending.has(entityId)) {
    pending.set(entityId, record);
    const forget = (): void => void pending.delete(entityId);
    onFactoryEnd(forget);
    // A factory that throws has no end.
    onDestroy(forget);
    // A lone body is kept over a pool reuse: it moves to the node, where a new one starts.
    onEnable(() => {
      const made = lone.get(entityId);
      const ctx = bodySeams.get(physics);
      if (made === undefined || !ctx || bodyIdOf(physics, entityId) !== made) return;
      const pose = nodePose(ctx, entityId);
      if (pose) physics.setBodyState(entityId, pose);
    });
    onDestroy(() => void lone.delete(entityId));
  }
  return record;
}
