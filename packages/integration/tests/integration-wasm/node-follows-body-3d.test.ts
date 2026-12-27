/**
 * A 3D actor is drawn where its body is: real WASM, real `defineActor` and `defineActorPool`.
 */
import { describe, expect, it } from "vitest";

import { defineComponent } from "#gwen/core";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useTransform3D,
} from "#gwen/actor";
import { createRealEngine } from "@gwenjs/core/testing";
import * as p3 from "@gwenjs/physics3d";
import {
  entityIndex,
  Types,
  type EntityId,
  type SpawnPlace,
  type TransformSample3D,
} from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: p3.Physics3DAPI;
  }
}

const round = (value: number | undefined) => Math.round((value ?? Number.NaN) * 100) / 100;

const kinds = [
  (start: p3.KinematicBodyOptions<"3d">) => void p3.useDynamicBody({ ...start, gravityScale: 0 }),
  (start: p3.KinematicBodyOptions<"3d">) => void p3.useKinematicBody(start),
];

const Marker = defineComponent({ name: "NodeFollows3D", schema: { v: Types.u32 } });
/** A data prefab with no `set.at3d`: no place reaches the 3D node. */
const Data = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

/**
 * For a dynamic and a kinematic body: a first life of a pooled actor ends away from the origin,
 * turned, then a reuse at `place` stands beside a fresh spawn with the same arguments. First with
 * no reader of the nodes, then with one. At the default `physicsHz: 0` with no reader, the engine
 * commits no history.
 */
async function reuseIsFresh(shapes: readonly ("data" | "bare")[], place: SpawnPlace) {
  for (const physicsHz of [60, 0]) await reuseAt(physicsHz, shapes, place);
}

async function reuseAt(physicsHz: number, shapes: readonly ("data" | "bare")[], place: SpawnPlace) {
  const world = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz });
  try {
    const { engine } = world;
    await engine.use(p3.Physics3DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0, z: 0 } }));
    const physics = engine.inject("physics3d");
    const bodyOf = (id: EntityId) => {
      const state = physics.getBodyState(id);
      const at = state?.position;
      const turn = state?.rotation;
      return [at?.x, at?.y, turn?.y, turn?.w].map(round);
    };
    const reader = engine.inject("transform:3d");
    const sample: TransformSample3D = {
      x: 0,
      y: 0,
      z: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
    };
    type Ref = ReturnType<typeof reader.track>;
    const nodeOf = (ref: Ref) =>
      reader.read(ref, sample) ? [sample.x, sample.y, sample.qy, sample.qw].map(round) : [];
    let watched: Ref | undefined;
    let reference: Ref | undefined;
    const drawn: number[][] = [];
    let expected: number[] = [];
    engine.hooks.hook("engine:render", () => {
      if (watched) drawn.push(nodeOf(watched));
      if (reference) expected = nodeOf(reference);
    });
    for (const read of [false, true]) {
      for (const shape of shapes) {
        for (const body of kinds) {
          const setup = () => {
            body({});
            return {};
          };
          const def = shape === "data" ? defineActor(Data, setup) : defineActor(setup);
          await engine.use(def._plugin);
          const poolDef = defineActorPool(def, { size: 1 });
          await engine.use(poolDef.plugin);
          const pool = engine.run(() => useActorPool(poolDef));
          const first = engine.run(() => pool.acquire());
          await world.advance(2, 1 / 60);
          physics.setBodyState(first, {
            position: { x: 9 },
            rotation: { x: 0, y: 0.6, z: 0, w: 0.8 },
          });
          await world.advance(2, 1 / 60);
          pool.release(first);
          await world.advance(1, 1 / 60); // A release takes effect at the end of a frame.
          const fresh = engine.run(() => useActor(def).spawn(place));
          const next = engine.run(() => pool.acquire(place));
          if (read) {
            reference = reader.track(fresh);
            watched = reader.track(next);
          }
          drawn.length = 0;
          // Half steps: a frame between two poses would draw a place between them.
          await world.advance(6, 1 / 120);
          watched = undefined;
          reference = undefined;
          const which = JSON.stringify({
            physicsHz,
            read,
            shape,
            kind: kinds.indexOf(body),
            place,
          });
          expect(bodyOf(next), which).toEqual(bodyOf(fresh));
          if (read) {
            // The node, and no picture at the old place. 0 is the node before its first step.
            expect(drawn.at(-1), which).toEqual(expected);
            const places = drawn.map((node) => node[0]).filter((x) => x !== 0 && x !== expected[0]);
            expect(places, which).toEqual([]);
          }
          engine.destroyEntity(fresh);
          engine.destroyEntity(next);
        }
      }
    }
  } finally {
    await world.dispose();
  }
}

describe("3D actors and their nodes", () => {
  it("3D nodes follow", async () => {
    const world = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
    try {
      const { engine } = world;
      await engine.use(p3.Physics3DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0, z: 0 } }));
      const physics = engine.inject("physics3d");
      const poseOf = (id: EntityId) => {
        const state = physics.getBodyState(id);
        const at = state?.position;
        const turn = state?.rotation;
        return [at?.x, at?.y, turn?.y, turn?.w].map(round);
      };
      const spawn = async (setup: () => void) => {
        const def = defineActor(() => {
          setup();
          return {};
        });
        await engine.use(def._plugin);
        return engine.run(() => useActor(def).spawn());
      };

      // A later enable() starts a dynamic body at its node, in the world, not at its start pose.
      let lifted: p3.DynamicBodyHandle | undefined;
      const id = await spawn(() => {
        lifted = p3.useDynamicBody({
          initialPosition: { x: 5 },
          initialLinearVelocity: { y: 2 },
          initialAngularVelocity: { y: 1 },
          gravityScale: 0,
        });
      });
      const holder = engine.createEntity();
      const nodes = world.bridge.engine();
      nodes.transform3d_add(entityIndex(holder), 10, 0, 0, 0, 0, 0, 1, 1, 1, 1);
      nodes.transform3d_set_parent(entityIndex(id), entityIndex(holder));
      await world.advance(60, 1 / 60);
      const before = poseOf(id);
      lifted?.disable();
      lifted?.enable();
      expect(poseOf(id)).toEqual(before);
      physics.setBodyState(id, { linearVelocity: { y: 2 } });
      expect(poseOf(id)).toEqual(before);
      expect(before.slice(0, 2)).toEqual([5, 2]);

      // A body never built yet has no place of its own: it starts at its `initialPosition`.
      let late: p3.DynamicBodyHandle | undefined;
      const sleeper = await spawn(() => {
        useTransform3D().setPosition(1, 0, 0);
        late = p3.useDynamicBody({ initialPosition: { x: 5 }, gravityScale: 0 });
        late.disable();
      });
      late?.enable();
      expect(poseOf(sleeper).slice(0, 2)).toEqual([5, 0]);

      // A pool reuse is drawn at its new place only, with no slide from the last one.
      const reader = engine.inject("transform:3d");
      const sample: TransformSample3D = {
        x: 0,
        y: 0,
        z: 0,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
      };
      let watched: ReturnType<typeof reader.track> | undefined;
      const drawn: number[] = [];
      engine.hooks.hook("engine:render", () => {
        if (watched) drawn.push(reader.read(watched, sample) ? round(sample.x) : Number.NaN);
      });
      for (const body of kinds) {
        for (const placed of [false, true]) {
          const def = defineActor(() => {
            body(placed ? {} : { initialPosition: { x: 5, y: 0, z: 0 } });
            return {};
          });
          await engine.use(def._plugin);
          const poolDef = defineActorPool(def, { size: 1 });
          await engine.use(poolDef.plugin);
          const pool = engine.run(() => useActorPool(poolDef));
          const first = engine.run(() => pool.acquire());
          watched = reader.track(first);
          await world.advance(2, 1 / 60);
          physics.setBodyState(first, { position: { x: 9 } });
          drawn.length = 0;
          await world.advance(6, 1 / 120);
          // The control: a move with no teleport is drawn between its two places.
          expect(drawn.filter((x) => x > 0 && x < 9 && x !== 5)).not.toEqual([]);
          watched = undefined;
          pool.release(first);
          await world.advance(1, 1 / 60); // A release takes effect at the end of a frame.
          const next = engine.run(() =>
            placed ? pool.acquire({ at: [5, 0, 0] }) : pool.acquire(),
          );
          watched = reader.track(next);
          drawn.length = 0;
          // Half steps: a frame between two poses would draw a place between them.
          await world.advance(6, 1 / 120);
          watched = undefined;
          // 0 is the reset node, drawn before the first step of the new life.
          expect(drawn.filter((x) => x !== 0 && x !== 5)).toEqual([]);
          expect([drawn.at(-1), round(physics.getBodyState(next)?.position.x)]).toEqual([5, 5]);
          engine.destroyEntity(next);
        }
      }
    } finally {
      await world.dispose();
    }
  });

  it("a reuse with a flat at", async () => {
    await reuseIsFresh(["data", "bare"], { at: [5, 0] });
  });

  it("a reuse with a rotation alone", async () => {
    await reuseIsFresh(["data", "bare"], { rotation: 0.5 });
  });

  it("a reuse of a data prefab with three numbers", async () => {
    await reuseIsFresh(["data"], { at: [5, 0, 0] });
  });
});
