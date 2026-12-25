/**
 * The dev service `physics3d:debug`: the colliders of the 3D world, on the real WASM, through the
 * public composables and the service. A production bundle proves its absence
 * (`packages/vite/tests/dev-strip.test.ts`).
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab } from "#gwen/actor";
import { useActor, useActorPool } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import { quatRotateVec3 } from "@gwenjs/math";
import { entityIndex, Types, type DebugCollider3D, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import {
  useBoxCollider,
  useCapsuleCollider,
  useCompoundCollider,
  useConvexCollider,
  useDynamicBody,
  useHeightfieldCollider,
  useKinematicBody,
  useMeshCollider,
  useSphereCollider,
  useStaticBody,
} from "../../src/composables/index";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { BodyKind } from "../../src/types/bodies";
import type { Physics3DConfig } from "../../src/types/config";

const Marker = defineComponent({
  name: "DebugShapes3dMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
const opened: RealEngineHandle[] = [];
let actors = 0;

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

const ORIGIN = { x: 0, y: 0, z: 0 };

/** A real world with no gravity unless `options` says one. */
async function open(options: Physics3DConfig = {}) {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
  const { engine } = handle;
  let installed = false;
  try {
    await engine.use(Physics3DPlugin({ maxEntities: 64, gravity: ORIGIN, ...options }));
    opened.push(handle);
    installed = true;
  } finally {
    if (!installed) await handle.dispose();
  }
  const physics = engine.inject("physics3d");
  const advance = (frames = 1) => handle.advance(frames, 1 / 60);
  /** The service, as a tool takes it. A build without it fails on this line. */
  const debug = () => {
    const service = engine.tryInject("physics3d:debug");
    expect(service, "physics3d:debug").toBeDefined();
    if (service === undefined) throw new Error("no physics3d:debug");
    return service;
  };
  const listed = () => debug().colliders();
  const of = (id: EntityId) => listed().filter((c) => c.entityId === id);
  const kinds = (id: EntityId) => of(id).map((c) => c.shape.kind);
  const define = (setup: () => void) =>
    defineActor(`Shaped3d${(actors += 1)}`, Prefab, () => {
      setup();
      return {};
    });
  const spawn = async (setup: () => void) => {
    const def = define(setup);
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn());
  };
  /** A body of the service, with no collider yet. */
  const body = (kind: BodyKind = "fixed", position = ORIGIN) => {
    const id = engine.createEntity();
    physics.createBody(id, { kind, initialPosition: position });
    return id;
  };
  return { engine, physics, advance, debug, listed, of, kinds, define, spawn, body };
}

const round = (values: readonly number[]) => values.map((v) => Math.round(v * 1000) / 1000 + 0);
const at = ({ x, y, z }: DebugCollider3D) => round([x, y, z]);
const turn = ({ rotation: { x, y, z, w } }: DebugCollider3D) => round([x, y, z, w]);

/** A quarter turn about X, then one about Y: it takes X to -Z, Y to X and Z to -Y. */
const TURNED = { x: 0.5, y: 0.5, z: -0.5, w: 0.5 };
const QUAT = [0.5, 0.5, -0.5, 0.5];

const ball = (radius = 0.5) => ({ shape: { type: "sphere", radius } }) as const;
const cube = { shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } } as const;
/** A flat square 1 m wide. */
const square = () => ({
  vertices: new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]),
  indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
});
const flat = () => ({ heights: new Float32Array(4), rows: 2, cols: 2 });

const TETRA = [0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3];
const POINTS = [
  { x: 0, y: 0, z: 0 },
  { x: 1, y: 0, z: 0 },
  { x: 0, y: 2, z: 0 },
  { x: 0, y: 0, z: 3 },
];

describe("physics3d:debug", () => {
  it.runIf(__GWEN_DEV__)("poses", async () => {
    const world = await open();
    const id = await world.spawn(() => {
      useDynamicBody({
        initialPosition: { x: 3, y: 4, z: 5 },
        initialRotation: TURNED,
        initialLinearVelocity: { x: 6 },
      });
      useBoxCollider({ w: 4, h: 2, d: 6, offsetX: 10 });
      useSphereCollider({ radius: 1, offsetY: 10 });
      useCapsuleCollider({ radius: 1, height: 3, offsetZ: 10 });
      useCapsuleCollider({ radius: 1, height: 2, axis: "x", offsetX: -10 });
      useCapsuleCollider({ radius: 1, height: 2, axis: "z", offsetY: -10 });
    });
    await world.advance();
    const list = world.listed();
    expect(list.map((c) => c.shape)).toEqual([
      { kind: "box", hw: 2, hh: 1, hd: 3 },
      { kind: "sphere", radius: 1 },
      { kind: "capsule", radius: 1, halfHeight: 1.5 },
      { kind: "capsule", radius: 1, halfHeight: 1 },
      { kind: "capsule", radius: 1, halfHeight: 1 },
    ]);
    const body = world.physics.getBodyState(id)?.position ?? ORIGIN;
    expect(body.x).toBeGreaterThan(3);
    const offsets = [
      [0, 0, -10],
      [10, 0, 0],
      [0, -10, 0],
      [0, 0, 10],
      [-10, 0, 0],
    ] as const;
    expect(list.map(at)).toEqual(
      offsets.map(([x, y, z]) => round([body.x + x, body.y + y, body.z + z])),
    );
    expect(list.slice(0, 3).map(turn)).toEqual([QUAT, QUAT, QUAT]);
    // Where +Y of each collider points: the body takes Y to X, X to -Z and Z to -Y.
    const up = { x: 0, y: 1, z: 0 };
    const along = list.map((c) => {
      const { x, y, z } = quatRotateVec3(c.rotation, up);
      return round([x, y, z]);
    });
    expect(along).toEqual([
      [1, 0, 0],
      [1, 0, 0],
      [1, 0, 0],
      [0, 0, -1],
      [0, -1, 0],
    ]);
  });

  it.runIf(__GWEN_DEV__)("convex", async () => {
    const world = await open();
    const id = await world.spawn(() => {
      useStaticBody({});
      useConvexCollider({ vertices: new Float32Array(TETRA) });
    });
    world.physics.setBodyState(id, { position: { x: 1, y: 2, z: 3 }, rotation: TURNED });
    world.physics.addCollider(id, {
      shape: { type: "convex", vertices: new Float32Array(TETRA) },
      offsetX: 10,
      colliderId: 4,
    });
    const rows = world.of(id).map((c) => [c.shape, at(c), turn(c)]);
    expect(rows).toEqual([
      [{ kind: "convex", points: POINTS }, [1, 2, 3], QUAT],
      [{ kind: "convex", points: POINTS }, [1, 2, -7], QUAT],
    ]);
  });

  it.runIf(__GWEN_DEV__)("states", async () => {
    const world = await open();
    const fixed = await world.spawn(() => {
      useStaticBody();
      useBoxCollider({ w: 1, h: 1 });
    });
    const dynamic = await world.spawn(() => {
      useDynamicBody({ initialPosition: { x: 5 } });
      useSphereCollider({ radius: 1 });
    });
    const kinematic = await world.spawn(() => {
      useKinematicBody({ initialPosition: { x: 10, y: 0, z: 0 } });
      useBoxCollider({ w: 1, h: 1 });
    });
    const states = () => [fixed, dynamic, kinematic].map((id) => world.of(id).map((c) => c.state));
    await world.advance();
    expect(states()).toEqual([["static"], ["dynamic"], ["kinematic"]]);
    // Past the two seconds of rest after which the world puts a body to sleep.
    await world.advance(180);
    for (let read = 0; read < 10; read += 1) world.listed();
    expect(states()).toEqual([["static"], ["asleep"], ["kinematic"]]);
    world.physics.applyImpulse(dynamic, { x: 1, y: 0, z: 0 });
    expect(states()).toEqual([["static"], ["dynamic"], ["kinematic"]]);
  });

  it.runIf(__GWEN_DEV__)("sensor and ids", async () => {
    const world = await open();
    const actor = await world.spawn(() => {
      useBoxCollider({ w: 1, h: 1, sensor: true });
      useSphereCollider({ radius: 1 });
    });
    const served = world.body();
    world.physics.addCollider(served, { ...cube, isSensor: true, colliderId: 7 });
    world.physics.addCollider(served, { ...ball(), colliderId: 9 });
    const rows = world.listed().map((c) => [c.entityId, c.colliderId, c.sensor, c.shape.kind]);
    expect(rows).toEqual([
      [actor, 0, true, "box"],
      [actor, 1, false, "sphere"],
      [served, 7, true, "box"],
      [served, 9, false, "sphere"],
    ]);
  });

  it.runIf(__GWEN_DEV__)("compound parts", async () => {
    const world = await open();
    let ids: readonly number[] = [];
    const actor = await world.spawn(() => {
      ids = useCompoundCollider({
        shapes: [
          { type: "box", halfX: 1, halfY: 2, halfZ: 3, offsetX: 4 },
          { type: "sphere", radius: 1, offsetY: 5, sensor: true },
        ],
      }).colliderIds;
    });
    const served = world.body();
    const handle = world.physics.addCompoundCollider(served, {
      shapes: [{ type: "capsule", radius: 1, halfHeight: 2, offsetZ: 6, isSensor: true }],
    });
    const rows = world.listed().map((c) => [c.entityId, c.colliderId, c.shape, at(c), c.sensor]);
    expect(rows).toEqual([
      [actor, ids[0], { kind: "box", hw: 1, hh: 2, hd: 3 }, [4, 0, 0], false],
      [actor, ids[1], { kind: "sphere", radius: 1 }, [0, 5, 0], true],
      [
        served,
        handle?.colliderIds[0],
        { kind: "capsule", radius: 1, halfHeight: 2 },
        [0, 0, 6],
        true,
      ],
    ]);
  });

  it.runIf(__GWEN_DEV__)("bulk boxes", async () => {
    const world = await open();
    const rows = () =>
      world
        .listed()
        .map((c) => [c.entityId, c.shape, at(c), c.state, "colliderId" in c ? c.colliderId : "-"]);
    const halves = new Float32Array([1, 2, 3]);
    const uniform = world.physics.bulkSpawnStaticBoxes({
      positions: new Float32Array([1, 0, 0, 0, 2, 0]),
      halfExtents: halves,
    });
    const each = new Float32Array([0.5, 0.5, 0.5, 4, 5, 6]);
    const perBox = world.physics.bulkSpawnStaticBoxes({
      positions: new Float32Array([0, 0, 30, 0, 0, 60]),
      halfExtents: each,
    });
    // The arrays stay the caller's: the list keeps what the world was given.
    halves.fill(9);
    each.fill(9);
    const box = (hw: number, hh: number, hd: number) => ({ kind: "box", hw, hh, hd });
    const [a, b] = uniform.entityIds;
    const [c, d] = perBox.entityIds;
    const first = [a, box(1, 2, 3), [1, 0, 0], "static", "-"];
    expect(rows()).toEqual([
      first,
      [b, box(1, 2, 3), [0, 2, 0], "static", "-"],
      [c, box(0.5, 0.5, 0.5), [0, 0, 30], "static", "-"],
      [d, box(4, 5, 6), [0, 0, 60], "static", "-"],
    ]);
    if (a === undefined) throw new Error("no bulk entity");
    world.physics.addCollider(a, { ...ball(1), colliderId: 5 });
    expect(rows().slice(0, 2)).toEqual([
      first,
      [a, { kind: "sphere", radius: 1 }, [1, 0, 0], "static", 5],
    ]);
  });

  it.runIf(__GWEN_DEV__)("off and dormant", async () => {
    const world = await open();
    const made: { enabled: boolean; remove(): void }[] = [];
    let body: { enable(): void; disable(): void } | undefined;
    const actor = await world.spawn(() => {
      body = useDynamicBody();
      made.push(useBoxCollider({ w: 1, h: 1 }));
      made.push(useSphereCollider({ radius: 1, offsetX: 5 }));
    });
    const [box, sphere] = made;
    if (!box || !sphere || !body) throw new Error("the factory made no collider");
    box.enabled = false;
    expect(world.kinds(actor)).toEqual(["sphere"]);
    box.enabled = true;
    expect(world.kinds(actor)).toEqual(["box", "sphere"]);

    // Off, then the body off and the collider on before the body comes back.
    box.enabled = false;
    body.disable();
    expect(world.kinds(actor)).toEqual([]);
    box.enabled = true;
    body.enable();
    expect(world.kinds(actor)).toEqual(["box", "sphere"]);

    // Off, removed, then added again under the same id.
    box.enabled = false;
    box.remove();
    expect(world.kinds(actor)).toEqual(["sphere"]);
    world.physics.addCollider(actor, { ...cube, colliderId: 0 });
    expect(world.kinds(actor)).toEqual(["sphere", "box"]);

    expect(setEntityDormant(world.engine, actor, true)).toBe(true);
    expect(world.listed()).toEqual([]);
    setEntityDormant(world.engine, actor, false);
    expect(world.kinds(actor)).toEqual(["sphere", "box"]);

    world.physics.removeCollider(actor, 0);
    expect(world.kinds(actor)).toEqual(["sphere"]);
    world.physics.removeBody(actor);
    expect(world.listed()).toEqual([]);

    // Past the accepted world: the step disables this body.
    const lost = world.body("dynamic", { x: 1.1e7, y: 0, z: 0 });
    world.physics.addCollider(lost, cube);
    expect(world.kinds(lost)).toEqual(["box"]);
    const inHook: string[][] = [];
    world.engine.hooks.hook("physics3d:body-disabled", () => void inHook.push(world.kinds(lost)));
    await world.advance(2);
    expect(inHook).toEqual([[]]);
    expect(world.kinds(lost)).toEqual([]);
    world.physics.removeBody(lost);
    world.physics.createBody(lost, { kind: "fixed" });
    world.physics.addCollider(lost, ball());
    expect(world.kinds(lost)).toEqual(["sphere"]);
  });

  it.runIf(__GWEN_DEV__)("slot reuse", async () => {
    const world = await open();
    const rows = () => world.listed().map((c) => [c.entityId, c.shape.kind]);
    const def = world.define(() => {
      useDynamicBody();
      useSphereCollider({ radius: 1 });
    });
    await world.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    const pooled = pool.acquire();
    expect(rows()).toEqual([[pooled, "sphere"]]);
    pool.release(pooled);
    await world.advance();
    expect(rows()).toEqual([]);
    const next = pool.acquire();
    expect(rows()).toEqual([[next, "sphere"]]);
    world.physics.removeBody(next);

    const [first] = world.physics.bulkSpawnStaticBoxes({
      positions: new Float32Array(3),
      halfExtents: new Float32Array([1, 1, 1]),
    }).entityIds;
    if (first === undefined) throw new Error("no bulk entity");
    world.engine.destroyEntity(first);
    const second = world.body();
    expect(entityIndex(second)).toBe(entityIndex(first));
    expect(rows()).toEqual([]);
    world.physics.addCollider(second, ball());
    expect(rows()).toEqual([[second, "sphere"]]);
    world.physics.createBody(second, { kind: "fixed" });
    expect(rows()).toEqual([]);
    world.physics.addCollider(second, cube);
    expect(rows()).toEqual([[second, "box"]]);
  });

  it.runIf(__GWEN_DEV__)("unlisted shapes", async () => {
    const world = await open();
    const actor = await world.spawn(() => {
      useMeshCollider(square());
      useHeightfieldCollider(flat());
      useBoxCollider({ w: 1, h: 1 });
    });
    const served = world.body();
    world.physics.addCollider(served, { shape: { type: "mesh", ...square() }, colliderId: 1 });
    world.physics.addCollider(served, {
      shape: { type: "heightfield", ...flat() },
      colliderId: 2,
    });
    world.physics.addCollider(served, ball());
    expect(world.listed().map((c) => [c.entityId, c.shape.kind])).toEqual([
      [actor, "box"],
      [served, "sphere"],
    ]);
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

  it.runIf(__GWEN_DEV__)("engines", async () => {
    const first = await open();
    const second = await open({ debug: true });
    expect([first.debug().visible, second.debug().visible]).toEqual([false, true]);
    expect(first.listed()).toEqual([]);
    first.physics.addCollider(first.body(), cube);
    second.physics.addCollider(second.body(), ball());
    const shapes = (list: readonly DebugCollider3D[]) => list.map((c) => c.shape.kind);
    expect([shapes(first.listed()), shapes(second.listed())]).toEqual([["box"], ["sphere"]]);

    const held = first.debug();
    await first.engine.stop();
    expect(held.colliders()).toEqual([]);
    expect(shapes(second.listed())).toEqual(["sphere"]);
  });
});
