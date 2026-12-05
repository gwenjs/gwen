// packages/camera-core/tests/helpers/pooled-target.ts
/**
 * @file Pooled follow targets. The prefab holds one component row: the pool marks only a slot that
 * has a row dormant (packages/core/src/engine/entity-dormancy.ts:18-19). Kind `"none"` keeps the
 * row and adds no transform.
 */
import { defineComponent, Types, type EntityId, type GwenEngine } from "@gwenjs/core";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActorPool,
  useEntityId,
  useTransform,
  useTransform3D,
} from "@gwenjs/core/actor";
import { primeReads, type TargetKind } from "./follow-target.js";

/** The transform a pooled target holds: `"none"` is a component row with no transform. */
export type PooledKind = TargetKind | "none";

let poolCount = 0;

/** A pool of `size` transform targets (no `Camera` component) in `engine`. */
export async function makePooledTargets(engine: GwenEngine, size: number, kind: PooledKind = "2d") {
  const name = `FollowPooledTarget${kind}${poolCount++}`;
  const Row = defineComponent({ name: `${name}Row`, schema: { value: Types.u32 } });
  const writers = new Map<EntityId, (x: number, y: number, z: number) => void>();
  const actor = defineActor(name, definePrefab([{ def: Row, defaults: { value: 1 } }]), () => {
    const id = useEntityId();
    if (kind === "3d") {
      const transform = useTransform3D();
      writers.set(id, (x, y, z) => transform.setPosition(x, y, z));
    } else if (kind === "2d") {
      const transform = useTransform();
      writers.set(id, (x, y) => transform.setPosition(x, y));
    }
  });
  await engine.use(actor._plugin);
  const definition = defineActorPool(actor, { size });
  await engine.use(definition.plugin);
  const pool = engine.run(() => useActorPool(definition));
  return {
    pool,
    /** Acquires a slot, places it at the given pose and primes its reads. */
    acquire(x: number, y = 0, z = 0): EntityId {
      const id = pool.acquire();
      writers.get(id)?.(x, y, z);
      if (kind !== "none") primeReads(engine, id, kind);
      return id;
    },
    move(id: EntityId, x: number, y = 0, z = 0): void {
      writers.get(id)?.(x, y, z);
    },
  };
}
