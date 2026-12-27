/**
 * A 3D actor is drawn where its body is: real WASM, real `defineActor` and `defineActorPool`.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useTransform3D,
} from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p3 from "@gwenjs/physics3d";
import { entityIndex, type EntityId, type TransformSample3D } from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: p3.Physics3DAPI;
  }
}

let handle: RealEngineHandle | undefined;

afterEach(async () => {
  await handle?.dispose();
  handle = undefined;
});

const Prefab = definePrefab([]);
const round = (value: number | undefined) => Math.round((value ?? Number.NaN) * 100) / 100;

describe("3D actors and their nodes", () => {
  it("3D nodes follow", async () => {
    handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
    const world = handle;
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
      const def = defineActor(Prefab, () => {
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
    const kinds = [
      (start: p3.KinematicBodyOptions<"3d">) =>
        void p3.useDynamicBody({ ...start, gravityScale: 0 }),
      (start: p3.KinematicBodyOptions<"3d">) => void p3.useKinematicBody(start),
    ];
    for (const body of kinds) {
      for (const placed of [false, true]) {
        const def = defineActor(Prefab, () => {
          body(placed ? {} : { initialPosition: { x: 5, y: 0, z: 0 } });
          return {};
        });
        await engine.use(def._plugin);
        const poolDef = defineActorPool(def, { size: 1 });
        await engine.use(poolDef.plugin);
        const pool = engine.run(() => useActorPool(poolDef));
        const first = engine.run(() => pool.acquire());
        physics.setBodyState(first, { position: { x: 9 } });
        await world.advance(3, 1 / 60);
        pool.release(first);
        await world.advance(1, 1 / 60);
        const next = engine.run(() => (placed ? pool.acquire({ at: [5, 0, 0] }) : pool.acquire()));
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
  });
});
