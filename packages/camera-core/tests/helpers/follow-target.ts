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

/** The heading of a target: a `rotation` in radians for a 2D one, a unit quaternion for a 3D. */
export type Turn = number | { x: number; y: number; z: number; w: number };

let actorCount = 0;

/** Asks for the transform history of `id`, so the first `advance` reads it (else Pending). */
export function primeReads(engine: GwenEngine, id: EntityId, kind: TargetKind = "2d"): void {
  if (kind === "2d") engine.inject("transform:2d").track(id);
  else engine.inject("transform:3d").track(id);
}

/** Transform-only actors (no `Camera` component): what a camera follows. `actor` can be pooled. */
export async function makeTargets(engine: GwenEngine, kind: TargetKind = "2d") {
  const writers = new Map<EntityId, (x: number, y: number, z: number) => void>();
  const turners = new Map<EntityId, (turn: Turn) => void>();
  const actor = defineActor(
    `FollowTransformTarget${kind}${actorCount++}`,
    definePrefab([]),
    (pose: { x: number; y: number; z: number; turn?: Turn | undefined } | undefined) => {
      const id = useEntityId();
      if (kind === "3d") {
        const transform = useTransform3D();
        writers.set(id, (x, y, z) => transform.setPosition(x, y, z));
        turners.set(id, (turn) => {
          if (typeof turn === "number") throw new Error("a 3D target turns with a quaternion");
          transform.setRotation(turn.x, turn.y, turn.z, turn.w);
        });
      } else {
        const transform = useTransform();
        writers.set(id, (x, y) => transform.setPosition(x, y));
        turners.set(id, (turn) => {
          if (typeof turn !== "number") throw new Error("a 2D target turns with an angle");
          transform.rotateTo(turn);
        });
      }
      if (pose) writers.get(id)?.(pose.x, pose.y, pose.z);
      if (pose?.turn !== undefined) turners.get(id)?.(pose.turn);
    },
  );
  await engine.use(actor._plugin);
  return {
    actor,
    /**
     * A target at the given pose, facing `turn` (none: no turn). Its reads are primed unless
     * `prime` is false.
     */
    spawn(x: number, y = 0, z = 0, prime = true, turn?: Turn): EntityId {
      const id = actor._plugin.spawn({ x, y, z, turn });
      if (prime) primeReads(engine, id, kind);
      return id;
    },
    move(id: EntityId, x: number, y = 0, z = 0): void {
      writers.get(id)?.(x, y, z);
    },
    /** Turns a target after it spawned: it is read one step later, like `move`. */
    turn(id: EntityId, turn: Turn): void {
      turners.get(id)?.(turn);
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
  /** 0 world, 1 heading. Written as given, so a test can add a value the verb refuses. */
  offsetSpace?: number;
}

/** A camera on `viewport` that follows `fields.target`. */
export function addFollower(
  engine: GwenEngine,
  viewport: string,
  fields: FollowerFields = {},
): EntityId {
  const { target, x = 0, y = 0, z = 0, projectionType = 0, lerp = 1 } = fields;
  const { offsetX = 0, offsetY = 0, offsetZ = 0, source = 0, offsetSpace } = fields;
  const id = engine.createEntity();
  engine.addComponent(id, Camera, { active: 1, projectionType, x, y, z, zoom: 1 });
  const space = offsetSpace === undefined ? {} : { offsetSpace };
  const follow = { lerp, offsetX, offsetY, offsetZ, source, ...space };
  const entityId = target === undefined ? {} : { entityId: unpackEntityId(target) };
  engine.addComponent(id, FollowTarget, { ...entityId, ...follow });
  getCameraStores(engine).viewports.set(id, viewport);
  return id;
}
