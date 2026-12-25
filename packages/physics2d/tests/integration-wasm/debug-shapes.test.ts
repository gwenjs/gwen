/**
 * The dev service `physics2d:debug`: the colliders of the 2D world, on the real WASM, through the
 * public composables and the service. A production bundle proves its absence
 * (`packages/vite/tests/dev-strip.test.ts`).
 */
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab } from "#gwen/actor";
import { useActor, useActorPool, useEntityId } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { setEntityDormant } from "@gwenjs/core/testing";
import { entityIndex, Types, type DebugCollider2D, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics2D } from "../../src/composables";
import {
  useBoxCollider,
  useCapsuleCollider,
  useDynamicBody,
  useKinematicBody,
  useSphereCollider,
  useStaticBody,
} from "../../src/composables/index";
import { useActorBody2D } from "../../src/plugin/actor-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { BodyKind, Physics2DConfig, TilemapPhysicsChunkMap } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const Marker = defineComponent({
  name: "DebugShapesMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

afterEach(disposeWorlds);

let actors = 0;

/** A real world at one unit per metre, with no gravity unless `options` says one. */
async function open(options: Physics2DConfig = {}) {
  const { handle } = await openEngine(64);
  const { engine } = handle;
  const gravity = { x: 0, y: 0 };
  const config = { maxEntities: 64, pixelsPerMeter: 1, gravity, ...options };
  const install = async () => {
    await engine.use(Physics2DPlugin(config));
    return engine.inject("physics2d");
  };
  const physics = await install();
  const advance = (frames = 1) => handle.advance(frames, 1 / 60);
  /** The service, as a tool takes it. A build without it fails on this line. */
  const debug = () => {
    const service = engine.tryInject("physics2d:debug");
    expect(service, "physics2d:debug").toBeDefined();
    if (service === undefined) throw new Error("no physics2d:debug");
    return service;
  };
  const listed = () => debug().colliders();
  const of = (id: EntityId) => listed().filter((c) => c.entityId === id);
  const kinds = (id: EntityId) => of(id).map((c) => c.shape.kind);
  const define = (setup: () => void) =>
    defineActor(`Shaped${(actors += 1)}`, Prefab, () => {
      setup();
      return {};
    });
  const spawn = async (
    setup: () => void,
    place: { at?: [number, number]; rotation?: number } = {},
  ) => {
    const def = define(setup);
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn(place));
  };
  /** A body of the service, with no collider yet. */
  const body = (kind: BodyKind, x = 0, y = 0) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, kind, x, y);
    return id;
  };
  return {
    ...{ engine, physics, install, advance, debug, listed },
    ...{ of, kinds, define, spawn, body },
  };
}

const round = (values: readonly number[]) => values.map((v) => Math.round(v * 1000) / 1000 + 0);

/** Points in the frame of the collider: just inside its outline, then just outside. */
function probes({ shape }: DebugCollider2D): [[number, number][], [number, number][]] {
  const e = 0.02;
  if (shape.kind === "box") {
    const { hw, hh } = shape;
    const inside: [number, number][] = [
      [hw - e, hh - e],
      [e - hw, e - hh],
    ];
    const outside: [number, number][] = [
      [hw + e, 0],
      [0, hh + e],
    ];
    return [inside, outside];
  }
  if (shape.kind !== "circle" && shape.kind !== "capsule") return [[], []];
  const { radius } = shape;
  const top = radius + (shape.kind === "capsule" ? shape.halfHeight : 0);
  const inside: [number, number][] = [
    [radius - e, 0],
    [0, top - e],
    [0, e - top],
  ];
  const outside: [number, number][] = [
    [radius + e, 0],
    [0, top + e],
    [0, -e - top],
  ];
  return [inside, outside];
}

const chunkOf = (
  checksum: string,
  colliders: TilemapPhysicsChunkMap["chunks"][0]["colliders"],
) => ({
  ...{ key: "0:0", chunkX: 0, chunkY: 0, rects: [] },
  ...{ checksum, colliders },
});

describe("physics2d:debug", () => {
  it.runIf(__GWEN_DEV__)("composable poses", async () => {
    const world = await open();
    const turned = 0.7;
    const id = await world.spawn(
      () => {
        useBoxCollider({ w: 4, h: 2, offsetX: 10 });
        useSphereCollider({ radius: 1, offsetY: 10 });
        useCapsuleCollider({ radius: 1, height: 5, offsetX: -10, offsetY: 2 });
        useCapsuleCollider({ radius: 1, height: 1, offsetY: -10 });
      },
      { rotation: turned },
    );
    world.physics.teleportBody(id, 30, 20);
    await world.advance();
    const list = world.listed();
    expect(list.map((c) => [c.shape, c.colliderId, c.entityId])).toEqual([
      [{ kind: "box", hw: 2, hh: 1 }, 0, id],
      [{ kind: "circle", radius: 1 }, 1, id],
      [{ kind: "capsule", radius: 1, halfHeight: 1.5 }, 2, id],
      [{ kind: "capsule", radius: 1, halfHeight: 0 }, 3, id],
    ]);
    const at = (x: number, y: number, angle: number): [number, number] => [
      x * Math.cos(angle) - y * Math.sin(angle),
      x * Math.sin(angle) + y * Math.cos(angle),
    ];
    const offsets: [number, number][] = [
      [10, 0],
      [0, 10],
      [-10, 2],
      [0, -10],
    ];
    expect(list.map((c) => round([c.x, c.y, c.angle]))).toEqual(
      offsets.map(([x, y]) => {
        const [dx, dy] = at(x, y, turned);
        return round([30 + dx, 20 + dy, turned]);
      }),
    );
    for (const collider of list) {
      const hit = ([x, y]: [number, number]) => {
        const [dx, dy] = at(x, y, collider.angle);
        return world.physics.pointQuery(collider.x + dx, collider.y + dy).includes(id);
      };
      const [inside, outside] = probes(collider);
      expect(inside.map(hit)).toEqual(inside.map(() => true));
      expect(outside.map(hit)).toEqual(outside.map(() => false));
    }
  });

  it.runIf(__GWEN_DEV__)("a polygon and a polyline are listed at their pose", async () => {
    const source = new URL("../../src/plugin/points.ts", import.meta.url);
    expect(existsSync(source), "the colliders over points").toBe(true);
    const { polygonCollider, polylineCollider } = await import("../../src/plugin/points");
    const world = await open();
    const turned = 0.7;
    const outline = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 0, y: 1 },
    ];
    const line = [
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 0 },
    ];
    const given = [structuredClone(outline), structuredClone(line)] as const;
    const id = await world.spawn(
      () => {
        const record = useActorBody2D(usePhysics2D());
        record.add(polygonCollider({ points: given[0], offsetX: 10 }));
        record.add(polylineCollider({ points: given[1], offsetY: 10, isSensor: true }));
      },
      { rotation: turned },
    );
    // Changed after the calls: the list keeps the points of the declaration.
    for (const points of given) {
      for (const point of points) point.x += 3;
      points.length = 1;
    }
    world.physics.teleportBody(id, 30, 20);
    await world.advance();
    const list = world.listed();
    expect(list.map((c) => [c.shape, c.colliderId, c.sensor, c.entityId])).toEqual([
      [{ kind: "polygon", points: outline }, 0, false, id],
      [{ kind: "polyline", points: line }, 1, true, id],
    ]);
    expect(list.map((c) => round([c.x, c.y, c.angle]))).toEqual([
      round([30 + 10 * Math.cos(turned), 20 + 10 * Math.sin(turned), turned]),
      round([30 - 10 * Math.sin(turned), 20 + 10 * Math.cos(turned), turned]),
    ]);
  });

  it.runIf(__GWEN_DEV__)("state and sensor", async () => {
    const world = await open();
    const fixed = await world.spawn(() => {
      useStaticBody();
      useBoxCollider({ w: 1, h: 1, sensor: true });
    });
    const dynamic = await world.spawn(
      () => {
        useDynamicBody();
        useSphereCollider({ radius: 1 });
      },
      { at: [5, 0] },
    );
    const kinematic = await world.spawn(
      () => {
        useKinematicBody();
        useBoxCollider({ w: 1, h: 1 });
      },
      { at: [10, 0] },
    );
    const served = world.body("kinematic", 15, 0);
    world.physics.addBallCollider(served, 1, { isSensor: true });
    const read = (id: EntityId) => world.of(id).map((c) => [c.state, c.sensor]);
    expect([fixed, dynamic, kinematic, served].map(read)).toEqual([
      [["static", true]],
      [["dynamic", false]],
      [["kinematic", false]],
      [["kinematic", true]],
    ]);
  });

  it.runIf(__GWEN_DEV__)("a body at rest is listed asleep until an impulse", async () => {
    const world = await open();
    const dynamic = await world.spawn(() => {
      useDynamicBody();
      useSphereCollider({ radius: 1 });
    });
    const fixed = await world.spawn(
      () => {
        useStaticBody();
        useBoxCollider({ w: 1, h: 1 });
      },
      { at: [5, 0] },
    );
    const kinematic = await world.spawn(
      () => {
        useKinematicBody();
        useBoxCollider({ w: 1, h: 1 });
      },
      { at: [10, 0] },
    );
    const states = () => [dynamic, fixed, kinematic].map((id) => world.of(id).map((c) => c.state));
    await world.advance();
    expect(states()).toEqual([["dynamic"], ["static"], ["kinematic"]]);
    // Three seconds: past the two of rest after which the world puts a body to sleep.
    await world.advance(180);
    for (let read = 0; read < 10; read += 1) world.listed();
    expect(states()).toEqual([["asleep"], ["static"], ["kinematic"]]);
    world.physics.applyImpulse(dynamic, 1, 0);
    expect(states()).toEqual([["dynamic"], ["static"], ["kinematic"]]);
  });

  it.runIf(__GWEN_DEV__)("falling body", async () => {
    const world = await open({ gravity: { x: 0, y: -10 } });
    const id = await world.spawn(
      () => {
        useDynamicBody();
        useSphereCollider({ radius: 1 });
      },
      { at: [3, 8] },
    );
    let above = 8;
    for (let step = 0; step < 5; step += 1) {
      await world.advance();
      const pose = world.physics.getPosition(id);
      expect(world.of(id).map((c) => [c.x, c.y, c.angle])).toEqual([
        [pose?.x, pose?.y, pose?.rotation],
      ]);
      expect(pose?.y).toBeLessThan(above);
      above = pose?.y ?? above;
    }
  });

  it.runIf(__GWEN_DEV__)("other adds", async () => {
    const world = await open();
    const box = world.body("fixed", 1, 2);
    world.physics.addBoxCollider(box, 2, 1);
    const ball = world.body("fixed", 10, 0);
    world.physics.addBallCollider(ball, 1);
    const late = await world.spawn(
      () => {
        useStaticBody();
        // A physics call builds the body: the colliders after it are added one by one.
        usePhysics2D().hasBody(useEntityId());
        useSphereCollider({ radius: 1, oneWay: true });
        useBoxCollider({ w: 2, h: 2, offsetX: 4 });
        useCapsuleCollider({ radius: 1, height: 4, offsetX: 8 });
      },
      { at: [20, 0] },
    );
    const rows = world
      .listed()
      .map((c) => [c.entityId, c.shape.kind, "colliderId" in c ? c.colliderId : "none"]);
    expect(rows).toEqual([
      [box, "box", "none"],
      [ball, "circle", "none"],
      [late, "circle", 0],
      [late, "box", 1],
      [late, "capsule", 2],
    ]);

    const chunks = () =>
      world
        .listed()
        .filter((c) => !("entityId" in c))
        .map((c) => [c.shape, c.x, c.y, c.state, c.colliderId]);
    world.physics.loadTilemapPhysicsChunk(
      chunkOf("a", [
        { shape: "box", hw: 1, hh: 1, offsetX: 2 },
        { shape: "ball", radius: 1, offsetY: 3 },
      ]),
      40,
      50,
    );
    expect(chunks()).toEqual([
      [{ kind: "box", hw: 1, hh: 1 }, 42, 50, "static", 0],
      [{ kind: "circle", radius: 1 }, 40, 53, "static", 1],
    ]);
    world.physics.loadTilemapPhysicsChunk(chunkOf("b", [{ shape: "box", hw: 5, hh: 5 }]), 40, 50);
    expect(chunks()).toEqual([[{ kind: "box", hw: 5, hh: 5 }, 40, 50, "static", 0]]);
    world.physics.unloadTilemapPhysicsChunk("0:0");
    expect(chunks()).toEqual([]);
    expect(world.listed()).toHaveLength(5);
  });

  it.runIf(__GWEN_DEV__)("collider off", async () => {
    const world = await open();
    const handles: { enabled: boolean; remove(): void }[] = [];
    const id = await world.spawn(() => {
      useStaticBody();
      handles.push(useBoxCollider({ w: 1, h: 1 }));
      handles.push(useSphereCollider({ radius: 1, offsetX: 5 }));
      handles.push(useCapsuleCollider({ radius: 1, height: 4, offsetX: 10 }));
      handles[0]?.remove();
      const [, circle] = handles;
      if (circle) circle.enabled = false;
    });
    const [, circle, capsule] = handles;
    if (!circle || !capsule) throw new Error("the factory made no collider");
    expect(world.kinds(id)).toEqual(["capsule"]);
    circle.enabled = true;
    expect(world.kinds(id)).toEqual(["circle", "capsule"]);
    capsule.enabled = false;
    expect(world.kinds(id)).toEqual(["circle"]);
    capsule.enabled = true;
    circle.remove();
    expect(world.kinds(id)).toEqual(["capsule"]);
    circle.enabled = true;
    expect(world.kinds(id)).toEqual(["capsule"]);
  });

  it.runIf(__GWEN_DEV__)("body off", async () => {
    const world = await open();
    const served = world.body("fixed");
    world.physics.addBoxCollider(served, 1, 1);
    expect(world.kinds(served)).toEqual(["box"]);
    world.physics.removeBody(served);
    expect(world.kinds(served)).toEqual([]);

    let handle: { enable(): void; disable(): void } | undefined;
    const actor = await world.spawn(
      () => {
        handle = useDynamicBody();
        useSphereCollider({ radius: 1 });
      },
      { at: [10, 0] },
    );
    handle?.disable();
    expect(world.kinds(actor)).toEqual([]);
    handle?.enable();
    expect(world.kinds(actor)).toEqual(["circle"]);

    // Past the accepted world: the step disables this body.
    const lost = world.body("dynamic", 1.1e7, 0);
    world.physics.addBoxCollider(lost, 1, 1);
    expect(world.kinds(lost)).toEqual(["box"]);
    const inHook: string[][] = [];
    world.engine.hooks.hook("physics2d:body-disabled", () => void inHook.push(world.kinds(lost)));
    await world.advance(2);
    expect(inHook).toEqual([[]]);
    expect(world.kinds(lost)).toEqual([]);
    world.physics.removeBody(lost);
    world.physics.addRigidBody(lost, "fixed", 0, 30);
    world.physics.addBallCollider(lost, 1);
    expect(world.kinds(lost)).toEqual(["circle"]);
  });

  it.runIf(__GWEN_DEV__)("entity away", async () => {
    const world = await open();
    const served = world.body("fixed");
    world.physics.addBoxCollider(served, 1, 1);
    expect(world.kinds(served)).toEqual(["box"]);
    world.engine.destroyEntity(served);
    expect(world.listed()).toEqual([]);

    const def = world.define(() => {
      useDynamicBody();
      useSphereCollider({ radius: 1 });
    });
    await world.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 4 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    const pooled = pool.acquire();
    expect(world.kinds(pooled)).toEqual(["circle"]);
    pool.release(pooled);
    await world.advance();
    expect(world.listed()).toEqual([]);
    const next = pool.acquire();
    expect(world.listed().map((c) => [c.entityId, c.shape.kind])).toEqual([[next, "circle"]]);

    expect(setEntityDormant(world.engine, next, true)).toBe(true);
    expect(world.listed()).toEqual([]);
    setEntityDormant(world.engine, next, false);
    expect(world.kinds(next)).toEqual(["circle"]);
  });

  it.runIf(__GWEN_DEV__)("slot reuse", async () => {
    const world = await open();
    const rows = () => world.listed().map((c) => [c.entityId, c.shape.kind]);
    const first = world.body("fixed");
    world.physics.addBoxCollider(first, 1, 1);
    world.engine.destroyEntity(first);
    const second = world.body("fixed");
    expect(entityIndex(second)).toBe(entityIndex(first));
    world.physics.addBallCollider(second, 1);
    expect(rows()).toEqual([[second, "circle"]]);

    world.physics.removeBody(second);
    world.physics.addRigidBody(second, "fixed", 0, 0);
    expect(rows()).toEqual([]);
    world.physics.addBoxCollider(second, 1, 1);
    expect(rows()).toEqual([[second, "box"]]);

    // Refused: a second body, a collider with no body, then a late collider with a bad size.
    expect(thrown(() => world.physics.addRigidBody(second, "fixed", 0, 0))).toBeDefined();
    const bare = world.engine.createEntity();
    expect(thrown(() => world.physics.addBoxCollider(bare, 1, 1))).toBeDefined();
    expect(rows()).toEqual([[second, "box"]]);
    let refused: unknown;
    const late = await world.spawn(
      () => {
        useStaticBody();
        usePhysics2D().hasBody(useEntityId());
        useBoxCollider({ w: 1, h: 1 });
        refused = thrown(() => useSphereCollider({ radius: -1 }));
      },
      { at: [9, 9] },
    );
    expect(refused).toBeDefined();
    expect(world.kinds(late)).toEqual(["box"]);
  });

  it.runIf(__GWEN_DEV__)("factory read", async () => {
    const world = await open();
    let during: number | undefined;
    const id = await world.spawn(() => {
      useBoxCollider({ w: 1, h: 1 });
      during = world.listed().length;
      // Refused as a second body if the read had built the actor a static one.
      useDynamicBody();
    });
    expect(during).toBe(0);
    expect(world.of(id).map((c) => [c.state, c.shape.kind])).toEqual([["dynamic", "box"]]);
  });

  it.runIf(__GWEN_DEV__)("engines and unuse", async () => {
    const first = await open();
    const second = await open();
    first.physics.addBoxCollider(first.body("fixed"), 1, 1);
    second.physics.addBallCollider(second.body("fixed"), 1);
    const shapes = (list: readonly DebugCollider2D[]) => list.map((c) => c.shape.kind);
    expect([shapes(first.listed()), shapes(second.listed())]).toEqual([["box"], ["circle"]]);

    const held = first.debug();
    await first.engine.stop();
    expect(held.colliders()).toEqual([]);
    const third = await open();
    expect(third.listed()).toEqual([]);

    await second.engine.unuse("@gwenjs/physics2d");
    expect(second.engine.tryInject("physics2d:debug")).toBeUndefined();
    const physics = await second.install();
    expect(second.listed()).toEqual([]);
    const next = second.engine.createEntity();
    physics.addRigidBody(next, "fixed", 0, 0);
    physics.addBoxCollider(next, 1, 1);
    expect(second.listed().map((c) => [c.entityId, c.shape.kind])).toEqual([[next, "box"]]);
  });

  it.runIf(__GWEN_DEV__)("visible option", async () => {
    const plain = await open();
    const shown = await open({ debug: true });
    expect([plain.debug().visible, shown.debug().visible]).toEqual([false, true]);
    expect(plain.listed()).toEqual([]);
  });
});
