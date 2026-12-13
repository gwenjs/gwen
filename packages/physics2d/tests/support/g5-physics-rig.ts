/**
 * @file Typed fake of the physics2d service and a real engine to run the composables on.
 *
 * physics2d has no TypeScript fallback backend: the real service needs WASM. The fake is a plain
 * object typed against `Physics2DAPI`; plain closures record every call into arrays. The engine, the
 * actor context and the entity ids are real.
 */
import { createEngine } from "@gwenjs/core/node";
import { defineActor, definePrefab } from "#gwen/actor";
import type { GwenEngine } from "#gwen/core";
import type { EntityId } from "@gwenjs/schema";
import type {
  BodyKind,
  ColliderOptions,
  Physics2DAPI,
  Physics2DPose,
  Physics2DVelocity,
} from "../../src/types/index";
// Type import: augments GwenProvides with 'physics2d'.
import type {} from "../../src/augment";

type RigidBodyOptions = NonNullable<Parameters<Physics2DAPI["addRigidBody"]>[4]>;
/** The arguments of one `addRigidBody` call, as the composable passed them. */
type RigidBodyArgs = [EntityId, BodyKind, number?, number?, RigidBodyOptions?];

/** Every call the fake service recorded, one array per method, in call order. */
export interface PhysicsLog {
  readonly addRigidBody: RigidBodyArgs[];
  readonly addBoxCollider: [EntityId, number, number, ColliderOptions | undefined][];
  readonly addBallCollider: [EntityId, number, ColliderOptions | undefined][];
  readonly removeBody: [EntityId][];
  readonly applyImpulse: [EntityId, number, number][];
  readonly setLinearVelocity: [EntityId, number, number][];
  readonly teleportBody: [EntityId, number, number][];
  readonly setKinematicPosition: [EntityId, number, number][];
  readonly setKinematicPositionWithAngle: [EntityId, number, number, number][];
}

/** What the fake service answers. Change a field between two calls to change the answer. */
export interface PhysicsAnswers {
  /** Handle `addRigidBody` returns. */
  bodyHandle: number;
  /** Velocity `getLinearVelocity` returns, `null` for "no body". */
  velocity: Physics2DVelocity | null;
  /** Pose `getPosition` returns, `null` for "no body". */
  pose: Physics2DPose | null;
}

/** A fake physics2d service with its call log and its answers. */
export interface FakePhysics2D {
  readonly service: Physics2DAPI;
  readonly log: PhysicsLog;
  readonly answers: PhysicsAnswers;
  /** Empties every array of the log. */
  clear(): void;
}

/** A method the composables under test never reach: it fails loudly if a test reaches it. */
function unused(name: string): () => never {
  return () => {
    throw new Error(`fake physics2d: ${name} is not used by the composables under test`);
  };
}

/**
 * Builds the fake service.
 *
 * @param pixelsPerMeter - World units per metre the service reports. Default 50.
 * @param bodyHandle - Handle `addRigidBody` returns at first. Default 99.
 */
export function fakePhysics2D(pixelsPerMeter = 50, bodyHandle = 99): FakePhysics2D {
  const log: PhysicsLog = {
    addRigidBody: [],
    addBoxCollider: [],
    addBallCollider: [],
    removeBody: [],
    applyImpulse: [],
    setLinearVelocity: [],
    teleportBody: [],
    setKinematicPosition: [],
    setKinematicPositionWithAngle: [],
  };
  const answers: PhysicsAnswers = {
    bodyHandle,
    velocity: { x: 0, y: 0 },
    pose: { x: 0, y: 0, rotation: 0 },
  };
  /** The two overloads of the service: a pose, or none. */
  function addRigidBody(
    entityId: EntityId,
    type: BodyKind,
    x: number,
    y: number,
    opts?: RigidBodyOptions,
  ): number;
  function addRigidBody(
    entityId: EntityId,
    type: BodyKind,
    x?: undefined,
    y?: undefined,
    opts?: RigidBodyOptions,
  ): number;
  function addRigidBody(...args: RigidBodyArgs): number {
    log.addRigidBody.push(args);
    return answers.bodyHandle;
  }
  const service: Physics2DAPI = {
    pixelsPerMeter,
    isDebugEnabled: () => false,
    addRigidBody,
    addBoxCollider(entityId, hw, hh, opts) {
      log.addBoxCollider.push([entityId, hw, hh, opts]);
    },
    addBallCollider(entityId, radius, opts) {
      log.addBallCollider.push([entityId, radius, opts]);
    },
    removeBody(entityId) {
      log.removeBody.push([entityId]);
    },
    hasBody: () => false,
    getBodyKind: () => undefined,
    setKinematicPosition(entityId, x, y) {
      log.setKinematicPosition.push([entityId, x, y]);
    },
    setKinematicPositionWithAngle(entityId, x, y, angle) {
      log.setKinematicPositionWithAngle.push([entityId, x, y, angle]);
    },
    teleportBody(entityId, x, y) {
      log.teleportBody.push([entityId, x, y]);
    },
    bulkStepKinematics: unused("bulkStepKinematics"),
    applyImpulse(entityId, x, y) {
      log.applyImpulse.push([entityId, x, y]);
    },
    setLinearVelocity(entityId, vx, vy) {
      log.setLinearVelocity.push([entityId, vx, vy]);
    },
    getLinearVelocity(_entityId, out) {
      const v = answers.velocity;
      if (v === null) return null;
      if (out === undefined) return { x: v.x, y: v.y };
      out.x = v.x;
      out.y = v.y;
      return out;
    },
    getCollisionEventsBatch: unused("getCollisionEventsBatch"),
    getCollisionContacts: unused("getCollisionContacts"),
    queryRadius: unused("queryRadius"),
    queryRect: unused("queryRect"),
    pointQuery: unused("pointQuery"),
    setLinearDamping: unused("setLinearDamping"),
    getPosition(_entityId, out) {
      const p = answers.pose;
      if (p === null) return null;
      if (out === undefined) return { x: p.x, y: p.y, rotation: p.rotation };
      out.x = p.x;
      out.y = p.y;
      out.rotation = p.rotation;
      return out;
    },
    getSensorState: unused("getSensorState"),
    updateSensorState: unused("updateSensorState"),
    findPath: unused("findPath"),
    loadTilemapPhysicsChunk: unused("loadTilemapPhysicsChunk"),
    unloadTilemapPhysicsChunk: unused("unloadTilemapPhysicsChunk"),
    patchTilemapPhysicsChunk: unused("patchTilemapPhysicsChunk"),
  };
  const clear = (): void => {
    for (const calls of Object.values(log)) calls.length = 0;
  };
  return { service, log, answers, clear };
}

/** What a mounted factory returned, and the entity id of the real actor it ran in. */
export interface Mounted<T> {
  readonly result: T;
  readonly entityId: EntityId;
}

/** A real engine that provides the fake service, and runs factories as real actors. */
export interface PhysicsRig extends FakePhysics2D {
  readonly engine: GwenEngine;
  /** Runs `factory` inside a real actor factory: real `useEntityId`, real frame scope. */
  mount<T>(factory: () => T): Promise<Mounted<T>>;
  /** Stops the engine. */
  stop(): Promise<void>;
}

/**
 * Starts a real engine in local mode, provides the fake `physics2d` service on it.
 *
 * @param options - `maxDeltaSeconds` is the cap `advance()` puts on a frame. `pixelsPerMeter` and
 *   `bodyHandle` go to {@link fakePhysics2D}.
 */
export async function physicsRig(
  options: { maxDeltaSeconds?: number; pixelsPerMeter?: number; bodyHandle?: number } = {},
): Promise<PhysicsRig> {
  const fake = fakePhysics2D(options.pixelsPerMeter, options.bodyHandle);
  const engine = await createEngine(
    options.maxDeltaSeconds === undefined ? {} : { maxDeltaSeconds: options.maxDeltaSeconds },
  );
  engine.provide("physics2d", fake.service);
  const prefab = definePrefab([]);
  return {
    ...fake,
    engine,
    async mount<T>(factory: () => T): Promise<Mounted<T>> {
      let result: { value: T } | undefined;
      const actor = defineActor(prefab, () => {
        result = { value: factory() };
      });
      await engine.use(actor._plugin);
      const entityId = engine.run(() => actor._plugin.spawn());
      if (result === undefined) throw new Error("the actor factory did not run");
      return { result: result.value, entityId };
    },
    stop: () => engine.stop(),
  };
}
