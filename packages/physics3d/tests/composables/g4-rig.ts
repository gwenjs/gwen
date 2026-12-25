/**
 * @file Real-path rig for the collider and kinematic composable tests.
 *
 * It builds a real engine with the real `Physics3DPlugin`, runs a composable inside a real
 * actor (real `useEntityId`, real collider ids) and records each service call into plain arrays.
 * The recording wrapper delegates to the real service: it never replaces what it records.
 */
import { createEngine } from "@gwenjs/core/node";
import { defineComponent, Types, type EntityId, type GwenEngine } from "#gwen/core";
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { Physics3DPlugin } from "../../src/plugin/index";
import "../../src/augment";
import type { Physics3DAPI } from "../../src/types/api";

/** One recorded service call: its arguments, what the real service returned, or the error it threw. */
export interface RecordedCall<A extends readonly unknown[], R> {
  readonly args: A;
  result?: R;
  error?: unknown;
}

/** Every service call the composables under test make, in call order. */
export interface RigCalls {
  readonly createBody: RecordedCall<
    Parameters<Physics3DAPI["createBody"]>,
    ReturnType<Physics3DAPI["createBody"]>
  >[];
  readonly removeBody: RecordedCall<
    Parameters<Physics3DAPI["removeBody"]>,
    ReturnType<Physics3DAPI["removeBody"]>
  >[];
  readonly addCollider: RecordedCall<
    Parameters<Physics3DAPI["addCollider"]>,
    ReturnType<Physics3DAPI["addCollider"]>
  >[];
  readonly removeCollider: RecordedCall<
    Parameters<Physics3DAPI["removeCollider"]>,
    ReturnType<Physics3DAPI["removeCollider"]>
  >[];
  readonly rebuildMeshCollider: RecordedCall<
    Parameters<Physics3DAPI["rebuildMeshCollider"]>,
    ReturnType<Physics3DAPI["rebuildMeshCollider"]>
  >[];
  readonly setKinematicPosition: RecordedCall<
    Parameters<Physics3DAPI["setKinematicPosition"]>,
    ReturnType<Physics3DAPI["setKinematicPosition"]>
  >[];
}

/** A real engine, the real physics service and the recorded calls. */
export interface Physics3DRig {
  readonly engine: GwenEngine;
  /** The real service the plugin provides. Calls through it are not recorded. */
  readonly physics: Physics3DAPI;
  readonly calls: RigCalls;
  /**
   * Runs `setup` inside a real actor and returns its result with the actor's entity id.
   * The entity gets a static body first, unless `body` is `false`.
   */
  inActor<T>(setup: () => T, options?: { readonly body?: boolean }): Promise<ActorRun<T>>;
  dispose(): Promise<void>;
}

/** What `inActor` returns. */
export interface ActorRun<T> {
  readonly entity: EntityId;
  readonly result: T;
}

/** Wraps `fn` so that each call is appended to `log` with its result, or the error it threw. */
function record<A extends readonly unknown[], R>(
  fn: (...args: A) => R,
  log: RecordedCall<A, R>[],
): (...args: A) => R {
  return (...args: A): R => {
    const entry: RecordedCall<A, R> = { args };
    log.push(entry);
    try {
      const result = fn(...args);
      entry.result = result;
      return result;
    } catch (err: unknown) {
      entry.error = err;
      throw err;
    }
  };
}

let actorCount = 0;

/**
 * Builds the rig on a real physics3d core: the plugin refuses any other variant, so the service
 * runs on the real Rapier backend.
 *
 * @param config - Options of the `Physics3DPlugin`, for instance the named layers.
 * @returns The rig. Call `dispose()` in `finally` or `afterEach`.
 */
export async function createPhysics3DRig(
  config: Parameters<typeof Physics3DPlugin>[0] = {},
): Promise<Physics3DRig> {
  // maxDeltaSeconds 10: advance() caps dt at 0.1 by default, which would hide a dt of 0.5 or 1.
  const engine = await createEngine({ variant: "physics3d", maxEntities: 64, maxDeltaSeconds: 10 });
  const calls: RigCalls = {
    createBody: [],
    removeBody: [],
    addCollider: [],
    removeCollider: [],
    rebuildMeshCollider: [],
    setKinematicPosition: [],
  };
  try {
    await engine.use(Physics3DPlugin(config));
    // Recorded on the service itself: the actor record knows that object only.
    const service = engine.inject("physics3d");
    const physics = { ...service };
    Object.assign(service, {
      createBody: record(physics.createBody, calls.createBody),
      removeBody: record(physics.removeBody, calls.removeBody),
      addCollider: record(physics.addCollider, calls.addCollider),
      removeCollider: record(physics.removeCollider, calls.removeCollider),
      rebuildMeshCollider: record(physics.rebuildMeshCollider, calls.rebuildMeshCollider),
      setKinematicPosition: record(physics.setKinematicPosition, calls.setKinematicPosition),
    });
    return {
      engine,
      physics,
      calls,
      async inActor<T>(setup: () => T, options: { readonly body?: boolean } = {}) {
        actorCount += 1;
        const Tag = defineComponent({ name: `G4Actor${actorCount}`, schema: { x: Types.f32 } });
        const Prefab = definePrefab([{ def: Tag, defaults: { x: 0 } }]);
        const runs: ActorRun<T>[] = [];
        const Actor = defineActor(Prefab, () => {
          const entity = useEntityId("g4-rig");
          if (options.body !== false) physics.createBody(entity, { kind: "fixed" });
          runs.push({ entity, result: setup() });
        });
        await engine.use(Actor._plugin);
        engine.run(() => Actor._plugin.spawn());
        const run = runs[0];
        if (run === undefined) throw new Error("the actor factory did not run");
        return run;
      },
      async dispose() {
        await engine.stop();
      },
    };
  } catch (err: unknown) {
    await engine.stop();
    throw err;
  }
}
