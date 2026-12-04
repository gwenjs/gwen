// packages/camera-core/tests/helpers/follow-target.ts
import { unpackEntityId, type EntityId, type GwenEngine } from "@gwenjs/core";
import {
  defineActor,
  definePrefab,
  useEntityId,
  useTransform,
  useTransform3D,
} from "@gwenjs/core/actor";
import { Camera, FollowTarget } from "../../src/components.js";
import { getCameraStores } from "../../src/camera-stores.js";

export type TargetKind = "2d" | "3d";

let actorCount = 0;

/** Asks for the transform history of `id`, so the first `advance` already reads it (else Pending). */
export function primeReads(engine: GwenEngine, id: EntityId, kind: TargetKind = "2d"): void {
  if (kind === "2d") engine.inject("transform:2d").track(id);
  else engine.inject("transform:3d").track(id);
}

/** Transform-only actors (no `Camera` component): what a camera follows. `actor` can be pooled. */
export async function makeTargets(engine: GwenEngine, kind: TargetKind = "2d") {
  const writers = new Map<EntityId, (x: number, y: number, z: number) => void>();
  const actor = defineActor(
    `FollowTransformTarget${kind}${actorCount++}`,
    definePrefab([]),
    (pose?: { x: number; y: number; z: number }) => {
      const id = useEntityId();
      if (kind === "3d") {
        const transform = useTransform3D();
        writers.set(id, (x, y, z) => transform.setPosition(x, y, z));
      } else {
        const transform = useTransform();
        writers.set(id, (x, y) => transform.setPosition(x, y));
      }
      if (pose) writers.get(id)?.(pose.x, pose.y, pose.z);
    },
  );
  await engine.use(actor._plugin);
  return {
    actor,
    /** A target at the given pose. Its reads are primed unless `prime` is false. */
    spawn(x: number, y = 0, z = 0, prime = true): EntityId {
      const id = actor._plugin.spawn({ x, y, z });
      if (prime) primeReads(engine, id, kind);
      return id;
    },
    move(id: EntityId, x: number, y = 0, z = 0): void {
      writers.get(id)?.(x, y, z);
    },
    despawn(id: EntityId): void {
      actor._plugin.despawn(id);
    },
  };
}

export interface FollowerFields {
  target?: EntityId;
  x?: number;
  y?: number;
  z?: number;
  projectionType?: 0 | 1;
  lerp?: number;
  offsetX?: number;
  offsetY?: number;
  offsetZ?: number;
  source?: 0 | 1 | 2;
}

/** A camera on `viewport` that follows `fields.target`. */
export function addFollower(
  engine: GwenEngine,
  viewport: string,
  fields: FollowerFields = {},
): EntityId {
  const { target, x = 0, y = 0, z = 0, projectionType = 0, lerp = 1 } = fields;
  const { offsetX = 0, offsetY = 0, offsetZ = 0, source = 0 } = fields;
  const id = engine.createEntity();
  engine.addComponent(id, Camera, { active: 1, projectionType, x, y, z, zoom: 1 });
  const follow = { lerp, offsetX, offsetY, offsetZ, source };
  const entityId = target === undefined ? {} : { entityId: unpackEntityId(target) };
  engine.addComponent(id, FollowTarget, { ...entityId, ...follow });
  getCameraStores(engine).viewports.set(id, viewport);
  return id;
}
