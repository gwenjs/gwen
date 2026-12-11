/**
 * `onContact`, `onSensorEnter` and `onSensorExit` follow one rule in 2D and 3D:
 * inside an actor they bind to that actor, anywhere else they are global.
 * Every test runs a real WASM engine and releases it in `afterEach`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { defineComponent, Types, type EntityId } from "@gwenjs/core";
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "@gwenjs/physics2d";
import type { CollisionContact } from "@gwenjs/physics2d";
import {
  Physics2DPlugin,
  onContact as onContact2d,
  onSensorEnter as onSensorEnter2d,
} from "@gwenjs/physics2d";
import { _dispatchSensorEnter as dispatchSensor2d } from "@gwenjs/physics2d/internal";
import "@gwenjs/physics3d";
import {
  Physics3DPlugin,
  onContact as onContact3d,
  onSensorEnter as onSensorEnter3d,
} from "@gwenjs/physics3d";
import { _dispatchSensorEnter as dispatchSensor3d } from "@gwenjs/physics3d/internal";

const DT = 1 / 60;
const FRAMES = 6;

const Marker = defineComponent({ name: "ContactActorRuleMarker", schema: { v: Types.u32 } });
const Prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);

type ContactCb = (contact: CollisionContact) => void;

interface Dimension {
  readonly name: "2D" | "3D";
  readonly variant: "physics2d" | "physics3d";
  /** Register the physics plugin of this dimension on the engine. */
  install(handle: RealEngineHandle): Promise<void>;
  onContact(cb: ContactCb, entityId?: EntityId): () => void;
  onSensorEnter(sensorId: number, cb: (entityId: bigint) => void): () => void;
  dispatchSensor(sensorId: number, entityId: EntityId): void;
  /** A dynamic body without gravity, with a box of half size `half` at `x`. */
  addBox(handle: RealEngineHandle, id: EntityId, x: number, half: number): void;
}

const dimension2d: Dimension = {
  name: "2D",
  variant: "physics2d",
  async install(handle) {
    await handle.engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
  },
  onContact: onContact2d,
  onSensorEnter: onSensorEnter2d,
  dispatchSensor: dispatchSensor2d,
  addBox(handle, id, x, half) {
    const physics = handle.engine.inject("physics2d");
    physics.addRigidBody(id, "dynamic", x, 0, { gravityScale: 0 });
    physics.addBoxCollider(id, half, half);
  },
};

const dimension3d: Dimension = {
  name: "3D",
  variant: "physics3d",
  async install(handle) {
    await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
  },
  onContact: onContact3d,
  onSensorEnter: onSensorEnter3d,
  dispatchSensor: dispatchSensor3d,
  addBox(handle, id, x, half) {
    const physics = handle.engine.inject("physics3d");
    physics.createBody(id, {
      kind: "dynamic",
      gravityScale: 0,
      initialPosition: { x, y: 0, z: 0 },
    });
    physics.addCollider(id, {
      colliderId: 0,
      shape: { type: "box", halfX: half, halfY: half, halfZ: half },
    });
  },
};

const dimensions: readonly Dimension[] = [dimension2d, dimension3d];

/** Order-free key of the two entities of a contact. */
function pairKey(contact: CollisionContact): string {
  const [low, high] =
    contact.entityA < contact.entityB
      ? [contact.entityA, contact.entityB]
      : [contact.entityB, contact.entityA];
  return `${low}-${high}`;
}

function keyOf(first: EntityId, second: EntityId): string {
  return pairKey({ entityA: first, entityB: second, started: true });
}

function startedCount(seen: readonly CollisionContact[]): number {
  return seen.filter((contact) => contact.started).length;
}

describe("contact and sensor callbacks follow the actor rule", () => {
  // Every engine a test opens is pushed here. afterEach releases them all.
  const opened: RealEngineHandle[] = [];

  afterEach(async () => {
    const handles = opened.splice(0);
    for (const handle of handles) await handle.dispose();
  });

  async function open(dim: Dimension): Promise<RealEngineHandle> {
    const handle = await createRealEngine({ variant: dim.variant, maxEntities: 32 });
    opened.push(handle);
    await dim.install(handle);
    return handle;
  }

  interface Scene {
    readonly handle: RealEngineHandle;
    /** Actor entity, at the left end of the big body. */
    readonly a: EntityId;
    /** Plain entity, at the right end of the big body. */
    readonly b: EntityId;
    /** Big body that touches both. */
    readonly c: EntityId;
    /** One list of received contacts per `onContact` call made inside the actor. */
    readonly seen: CollisionContact[][];
  }

  /** A touches C, B touches C, A and B never touch. A registers `registrations` callbacks. */
  async function buildScene(dim: Dimension, registrations: number): Promise<Scene> {
    const handle = await open(dim);
    const seen: CollisionContact[][] = [];
    const Actor = defineActor(Prefab, () => {
      for (let index = 0; index < registrations; index += 1) {
        const list: CollisionContact[] = [];
        seen.push(list);
        dim.onContact((contact) => {
          list.push(contact);
        });
      }
    });
    await handle.engine.use(Actor._plugin);
    const a = handle.engine.run(() => Actor._plugin.spawn());
    const b = handle.engine.createEntity();
    const c = handle.engine.createEntity();
    dim.addBox(handle, a, -2.4, 0.5);
    dim.addBox(handle, c, 0, 2);
    dim.addBox(handle, b, 2.4, 0.5);
    return { handle, a, b, c, seen };
  }

  it("in an actor onContact receives only its own contacts, 2D and 3D", async () => {
    for (const dim of dimensions) {
      const scene = await buildScene(dim, 1);
      await scene.handle.advance(FRAMES, DT);
      const keys = new Set((scene.seen[0] ?? []).map(pairKey));
      expect(keys, dim.name).toEqual(new Set([keyOf(scene.a, scene.c)]));
      expect(startedCount(scene.seen[0] ?? []), dim.name).toBe(1);
    }
  });

  it("two engines and a second registration never cross or double the contacts of an actor", async () => {
    for (const dim of dimensions) {
      const first = await buildScene(dim, 2);
      const second = await buildScene(dim, 1);
      await first.handle.advance(FRAMES, DT);
      await second.handle.advance(FRAMES, DT);
      const expected = new Set([keyOf(first.a, first.c)]);
      // Both registrations of the same actor: each callback gets A-C once, not twice.
      for (const list of first.seen) {
        expect(new Set(list.map(pairKey)), dim.name).toEqual(expected);
        expect(startedCount(list), dim.name).toBe(1);
      }
      // The other engine runs the same scene. Its contacts never reach the first engine.
      const mirror = second.seen[0] ?? [];
      expect(new Set(mirror.map(pairKey)), dim.name).toEqual(new Set([keyOf(second.a, second.c)]));
      expect(first.seen[0]?.length, dim.name).toBe(mirror.length);
    }
  });

  it("in a system onContact receives every contact, 2D and 3D", async () => {
    for (const dim of dimensions) {
      const touching = await open(dim);
      const apart = await open(dim);
      const touchingSeen: CollisionContact[] = [];
      const apartSeen: CollisionContact[] = [];
      touching.engine.run(() => {
        dim.onContact((contact) => {
          touchingSeen.push(contact);
        });
      });
      apart.engine.run(() => {
        dim.onContact((contact) => {
          apartSeen.push(contact);
        });
      });
      const left = touching.engine.createEntity();
      const right = touching.engine.createEntity();
      dim.addBox(touching, left, 0, 0.5);
      dim.addBox(touching, right, 0.8, 0.5);
      const far = apart.engine.createEntity();
      const farther = apart.engine.createEntity();
      dim.addBox(apart, far, 0, 0.5);
      dim.addBox(apart, farther, 10, 0.5);
      await touching.advance(FRAMES, DT);
      await apart.advance(FRAMES, DT);
      expect(new Set(touchingSeen.map(pairKey)), dim.name).toEqual(new Set([keyOf(left, right)]));
      expect(startedCount(touchingSeen), dim.name).toBe(1);
      expect(apartSeen, dim.name).toHaveLength(0);
    }
  });

  it("destroying an actor removes its contact entries and spares a reused slot", async () => {
    for (const dim of dimensions) {
      const handle = await open(dim);
      const { engine } = handle;
      // The list the next actor writes to is chosen before it spawns.
      let sink: CollisionContact[] = [];
      const Actor = defineActor(Prefab, () => {
        const list = sink;
        dim.onContact((contact) => {
          list.push(contact);
        });
      });
      await engine.use(Actor._plugin);
      const actorSeen: CollisionContact[] = [];
      const explicitSeen: CollisionContact[] = [];
      sink = actorSeen;
      const a = engine.run(() => Actor._plugin.spawn());
      // The explicit id of a system call: it follows A too.
      engine.run(() => {
        dim.onContact((contact) => {
          explicitSeen.push(contact);
        }, a);
      });
      const w = engine.createEntity();
      dim.addBox(handle, a, 0, 0.5);
      dim.addBox(handle, w, 0.8, 0.5);
      await handle.advance(FRAMES, DT);
      // Both callbacks of A hear A-W while A lives.
      expect(new Set(actorSeen.map(pairKey)), dim.name).toEqual(new Set([keyOf(a, w)]));
      expect(new Set(explicitSeen.map(pairKey)), dim.name).toEqual(new Set([keyOf(a, w)]));
      const actorBefore = actorSeen.length;
      const explicitBefore = explicitSeen.length;

      engine.destroyEntity(a);

      // The next actor may take the slot of A. It keeps its own callback.
      const nextSeen: CollisionContact[] = [];
      sink = nextSeen;
      const next = engine.run(() => Actor._plugin.spawn());
      expect(next, dim.name).not.toBe(a);
      const z = engine.createEntity();
      const x = engine.createEntity();
      const y = engine.createEntity();
      dim.addBox(handle, next, 20, 0.5);
      dim.addBox(handle, z, 20.8, 0.5);
      dim.addBox(handle, x, 40, 0.5);
      dim.addBox(handle, y, 40.8, 0.5);
      await handle.advance(FRAMES, DT);

      expect(actorSeen.length, dim.name).toBe(actorBefore);
      expect(explicitSeen.length, dim.name).toBe(explicitBefore);
      expect(new Set(nextSeen.map(pairKey)), dim.name).toEqual(new Set([keyOf(next, z)]));
    }
  });

  it("onSensorEnter in an actor gets only its own entity and leaves on destroy, 2D and 3D", async () => {
    for (const dim of dimensions) {
      const handle = await open(dim);
      const { engine } = handle;
      const hits = new Map<EntityId, bigint[]>();
      const Actor = defineActor(Prefab, () => {
        const id = useEntityId();
        const list: bigint[] = [];
        hits.set(id, list);
        dim.onSensorEnter(0, (entered) => {
          list.push(entered);
        });
      });
      await engine.use(Actor._plugin);
      const a = engine.run(() => Actor._plugin.spawn());
      const b = engine.run(() => Actor._plugin.spawn());
      engine.run(() => {
        dim.dispatchSensor(0, a);
        dim.dispatchSensor(0, b);
      });
      expect(hits.get(a), dim.name).toEqual([a]);
      expect(hits.get(b), dim.name).toEqual([b]);

      // A watcher registers on sensor 99, which no entity of the watcher owns: a zone spawned elsewhere.
      const watched: bigint[] = [];
      const Watcher = defineActor(Prefab, () => {
        dim.onSensorEnter(99, (entered) => {
          watched.push(entered);
        });
      });
      await engine.use(Watcher._plugin);
      const watcher = engine.run(() => Watcher._plugin.spawn());
      engine.run(() => {
        dim.dispatchSensor(99, watcher);
      });
      expect(watched, dim.name).toEqual([watcher]);

      engine.destroyEntity(watcher);
      engine.run(() => {
        dim.dispatchSensor(99, watcher);
      });
      expect(watched, dim.name).toEqual([watcher]);
      engine.destroyEntity(a);
      engine.run(() => {
        dim.dispatchSensor(0, a);
      });
      expect(hits.get(a), dim.name).toEqual([a]);
    }
  });
});
