/**
 * @file A real physics3d engine for the composable tests, with a recording view of its service.
 *
 * The engine, the plugin, the actor context and the entity ids are real. The recorder is a set of
 * plain closures that note each call into an array and delegate to the real service method.
 */
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { defineComponent, Types, type EntityId, type GwenEngine } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import type { Vec3 } from "@gwenjs/math";
import "../../src/augment";
import { useStaticBody } from "../../src/composables/use-static-body";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DBodyHandle, Physics3DBodyOptions } from "../../src/types/bodies";
import type { Physics3DColliderOptions } from "../../src/types/colliders";
import type { BulkStaticBoxesOptions, BulkStaticBoxesResult } from "../../src/types/bulk";
import type { Physics3DAPI } from "../../src/types/api";

/** A call the real service received, in the order it arrived. */
export type RecordedCall =
  | {
      readonly method: "createBody";
      readonly entityId: EntityId;
      readonly options: Physics3DBodyOptions | undefined;
      readonly result: Physics3DBodyHandle;
    }
  | { readonly method: "removeBody"; readonly entityId: EntityId }
  | {
      readonly method: "addCollider";
      readonly entityId: EntityId;
      readonly options: Physics3DColliderOptions;
    }
  | {
      readonly method: "removeCollider";
      readonly entityId: EntityId;
      readonly colliderId: number;
    }
  | { readonly method: "applyImpulse"; readonly entityId: EntityId; readonly vector: Partial<Vec3> }
  | { readonly method: "applyTorque"; readonly entityId: EntityId; readonly vector: Partial<Vec3> }
  | {
      readonly method: "applyAngularImpulse";
      readonly entityId: EntityId;
      readonly vector: Partial<Vec3>;
    }
  | {
      readonly method: "setLinearVelocity";
      readonly entityId: EntityId;
      readonly vector: Partial<Vec3>;
    }
  | {
      readonly method: "bulkSpawnStaticBoxes";
      readonly options: BulkStaticBoxesOptions;
      readonly result: BulkStaticBoxesResult;
    };

/** One actor spawned by {@link G3World.spawn}: its entity id and what its setup returned. */
export interface Spawned<T> {
  readonly id: EntityId;
  readonly value: T;
}

/** A real physics3d engine and the calls its service received. */
export interface G3World {
  readonly engine: GwenEngine;
  readonly physics: Physics3DAPI;
  /** Every recorded service call, oldest first. */
  readonly calls: RecordedCall[];
  /** The recorded calls of one method, oldest first. */
  callsOf<M extends RecordedCall["method"]>(method: M): Extract<RecordedCall, { method: M }>[];
  /** Runs `setup` in the factory of a new real actor, so `useEntityId()` answers with its id. */
  spawn<T>(setup: (id: EntityId) => T): Spawned<T>;
  /** Like `spawn`, with a real `useStaticBody()` called first, as a collider composable requires. */
  spawnOnStaticBody<T>(setup: (id: EntityId) => T): Spawned<T>;
  /** Runs one frame of `dt` seconds on the real engine. */
  advance(dt: number): Promise<void>;
}

/** Options of {@link openWorld}. */
export interface OpenWorldOptions {
  /** Layer name to bit index, for a test that names layers. */
  readonly layers?: Record<string, number>;
  /** Entity capacity of the engine and of the plugin. Default 64. */
  readonly maxEntities?: number;
}

const Tag = defineComponent({ name: "G3Tag", schema: { x: Types.f32 } });
const Prefab = definePrefab([{ def: Tag, defaults: { x: 0 } }]);

const opened: RealEngineHandle[] = [];

/**
 * Releases every engine {@link openWorld} opened. Call it in `afterEach`.
 */
export async function closeWorlds(): Promise<void> {
  const handles = opened.splice(0, opened.length);
  const failures: unknown[] = [];
  for (const handle of handles) {
    try {
      await handle.dispose();
    } catch (error: unknown) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw failures[0];
}

/**
 * Opens a real physics3d engine with the real plugin installed and the service recorded.
 *
 * @param options - Layers and capacity.
 * @returns The world. Close it with {@link closeWorlds}.
 */
export async function openWorld(options: OpenWorldOptions = {}): Promise<G3World> {
  const maxEntities = options.maxEntities ?? 64;
  const handle = await createRealEngine({ variant: "physics3d", maxEntities });
  opened.push(handle);
  const engine = handle.engine;
  await engine.use(
    Physics3DPlugin({
      maxEntities,
      ...(options.layers !== undefined ? { layers: options.layers } : {}),
    }),
  );
  let job: (() => void) | undefined;
  const Actor = defineActor(Prefab, () => {
    job?.();
  });
  await engine.use(Actor._plugin);

  const physics = engine.inject("physics3d");
  const calls: RecordedCall[] = [];
  record(physics, calls);

  return {
    engine,
    physics,
    calls,
    callsOf<M extends RecordedCall["method"]>(method: M) {
      return calls.filter((call): call is Extract<RecordedCall, { method: M }> => {
        return call.method === method;
      });
    },
    spawn,
    spawnOnStaticBody<T>(setup: (id: EntityId) => T): Spawned<T> {
      return spawn((id) => {
        useStaticBody();
        return setup(id);
      });
    },
    async advance(dt: number): Promise<void> {
      await handle.advance(1, dt);
    },
  };

  function spawn<T>(setup: (id: EntityId) => T): Spawned<T> {
    const made: Spawned<T>[] = [];
    job = () => {
      const id = useEntityId();
      made.push({ id, value: setup(id) });
    };
    try {
      engine.run(() => Actor._plugin.spawn());
    } finally {
      job = undefined;
    }
    const first = made[0];
    if (first === undefined) throw new Error("the actor setup did not run");
    return first;
  }
}

/** Replaces each recorded method of the real service by a closure that notes the call and delegates. */
function record(physics: Physics3DAPI, calls: RecordedCall[]): void {
  const createBody = physics.createBody;
  physics.createBody = (entityId, options) => {
    const result = createBody(entityId, options);
    calls.push({ method: "createBody", entityId, options, result });
    return result;
  };
  const removeBody = physics.removeBody;
  physics.removeBody = (entityId) => {
    calls.push({ method: "removeBody", entityId });
    return removeBody(entityId);
  };
  const addCollider = physics.addCollider;
  physics.addCollider = (entityId, options) => {
    calls.push({ method: "addCollider", entityId, options });
    return addCollider(entityId, options);
  };
  const removeCollider = physics.removeCollider;
  physics.removeCollider = (entityId, colliderId) => {
    calls.push({ method: "removeCollider", entityId, colliderId });
    return removeCollider(entityId, colliderId);
  };
  const applyImpulse = physics.applyImpulse;
  physics.applyImpulse = (entityId, impulse) => {
    // A copy: the caller may refill the same object on its next frame.
    calls.push({ method: "applyImpulse", entityId, vector: { ...impulse } });
    return applyImpulse(entityId, impulse);
  };
  const applyAngularImpulse = physics.applyAngularImpulse;
  physics.applyAngularImpulse = (entityId, impulse) => {
    calls.push({ method: "applyAngularImpulse", entityId, vector: { ...impulse } });
    return applyAngularImpulse(entityId, impulse);
  };
  const applyTorque = physics.applyTorque;
  physics.applyTorque = (entityId, torque) => {
    calls.push({ method: "applyTorque", entityId, vector: { ...torque } });
    return applyTorque(entityId, torque);
  };
  const setLinearVelocity = physics.setLinearVelocity;
  physics.setLinearVelocity = (entityId, velocity) => {
    calls.push({ method: "setLinearVelocity", entityId, vector: { ...velocity } });
    return setLinearVelocity(entityId, velocity);
  };
  const bulk = physics.bulkSpawnStaticBoxes;
  physics.bulkSpawnStaticBoxes = (options) => {
    const result = bulk(options);
    calls.push({ method: "bulkSpawnStaticBoxes", options, result });
    return result;
  };
}
