/**
 * `group` on every 2D collider outside the box, the sphere and the capsule of an actor: the
 * polygon, the polyline, the service and the tilemap. Real plugin and WASM, gravity -10, 60 Hz.
 * A ball starts 2 units over a floor whose top is at y = 0. The `dev` and `prod` projects of
 * vitest.wasm.config.ts both run this file.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { createTilemapChunkOrchestrator } from "../../src/helpers/orchestration";
import {
  defineCollisions,
  usePolygonCollider,
  usePolylineCollider,
  useStaticBody,
} from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import type {
  BuildTilemapPhysicsChunksInput,
  ColliderOptions,
  PhysicsColliderDef,
  TilemapPhysicsChunk,
} from "../../src/types/index";
import { disposeWorlds, openEngine } from "../support/build-world";

/** `player` and `ground` are linked, `ghost` and `water` are. No other two are. */
const Groups = defineCollisions({ player: ["ground"], ground: [], ghost: ["water"], water: [] });

const Marker = defineComponent({
  name: "CollisionGroups2dMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

afterEach(disposeWorlds);

async function openWorld() {
  const warnings: string[] = [];
  const { handle } = await openEngine(64, {
    minLevel: "warn",
    providers: [{ handle: (entry) => void warnings.push(entry.message) }],
  });
  const { engine } = handle;
  const gravity = { x: 0, y: -10 };
  const layers = { p: 0, g: 1, other: 2 };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity, layers }));
  const physics = engine.inject("physics2d");
  const touched = new Set<EntityId>();
  engine.hooks.hook("physics:collision", (contacts) => {
    for (const { entityA, entityB } of contacts) touched.add(entityA).add(entityB);
  });
  /** A dynamic body of the service, 2 units up, with a ball or a box half a unit around. */
  const faller = (x: number, options: ColliderOptions, shape: "ball" | "box" = "ball") => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "dynamic", x, 2, { fixedRotation: true });
    if (shape === "ball") physics.addBallCollider(id, 0.5, options);
    else physics.addBoxCollider(id, 0.5, 0.5, options);
    return id;
  };
  /** A fixed box of the service, 4 units wide around `x`, its top at y = 0. */
  const floor = (x: number, options: ColliderOptions = {}) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, -0.5);
    physics.addBoxCollider(id, 2, 0.5, options);
  };
  /** Spawns an actor at `(x, 0)` whose factory is `setup`. */
  const spawn = async (x: number, setup: () => void) => {
    const def = defineActor(Prefab, () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    engine.run(() => useActor(def).spawn({ at: [x, 0] }));
  };
  /** After 90 frames: each body stands on y = 0, or fell under it and touched nothing. */
  const outcome = async (...ids: EntityId[]) => {
    await handle.advance(90, 1 / 60);
    return ids.map((id) => {
      const y = physics.getPosition(id)?.y ?? Number.NaN;
      if (Math.abs(y - 0.5) < 0.1) return "stands";
      return y < -1 && !touched.has(id) ? "falls" : `at ${y}, touched: ${touched.has(id)}`;
    });
  };
  /** A linked faller and an unlinked one on the floor of group `ground` that starts at `x - 2`. */
  const pair = (x: number) => [
    faller(x - 0.7, { group: Groups.player }),
    faller(x + 0.7, { group: Groups.ghost }),
  ];
  return { physics, warnings, faller, floor, spawn, outcome, pair };
}

/** A rectangle outline whose top is at y = 0. */
const SLAB = [
  { x: -2, y: -1 },
  { x: 2, y: -1 },
  { x: 2, y: 0 },
  { x: -2, y: 0 },
];
/** The top edge of that rectangle. */
const EDGE = [
  { x: -2, y: 0 },
  { x: 2, y: 0 },
];

/** One row of `tiles`, one world unit per tile. Its chunk is a floor one unit high. */
const row = (...tiles: number[]): BuildTilemapPhysicsChunksInput => ({
  tiles,
  mapWidthTiles: tiles.length,
  mapHeightTiles: 1,
  chunkSizeTiles: tiles.length,
  tileSizePx: 1,
});

/** A chunk of hand-made colliders, loaded at the origin. */
const chunkOf = (key: string, colliders: PhysicsColliderDef[]): TilemapPhysicsChunk => ({
  key,
  chunkX: 0,
  chunkY: 0,
  checksum: `${key}:${colliders.length}`,
  rects: [],
  colliders,
});

/** A box of a chunk, 4 units wide around `x`, its top at y = 0. */
const slab = (x: number, extra: Partial<PhysicsColliderDef> = {}): PhysicsColliderDef => ({
  shape: "box",
  hw: 2,
  hh: 0.5,
  offsetX: x,
  offsetY: -0.5,
  ...extra,
});

/** Both fallers of each pair, in the order given. */
const linked = (pairs: number) => Array.from({ length: pairs }, () => ["stands", "falls"]).flat();

describe("2D collision groups on the points, the service and the tilemap", () => {
  it("a polygon and a polyline take a group", async () => {
    const world = await openWorld();
    const group = Groups.ground;
    await world.spawn(0, () => void usePolygonCollider({ points: SLAB, group }));
    await world.spawn(10, () => void usePolylineCollider({ points: EDGE, group }));
    // The late add: the body is built before its collider.
    await world.spawn(20, () => {
      expect(useStaticBody().bodyId).toBeGreaterThanOrEqual(0);
      usePolygonCollider({ points: SLAB, group });
    });
    await world.spawn(30, () => {
      expect(useStaticBody().bodyId).toBeGreaterThanOrEqual(0);
      usePolylineCollider({ points: EDGE, group });
    });
    const fallers = [0, 10, 20, 30].flatMap(world.pair);
    expect(await world.outcome(...fallers)).toEqual(linked(4));
  });

  it("the service takes a group", async () => {
    const world = await openWorld();
    world.floor(0, { group: Groups.ground });
    world.floor(10, { group: Groups.ground });
    const balls = world.pair(0);
    const boxes = [
      world.faller(9.3, { group: Groups.player }, "box"),
      world.faller(10.7, { group: Groups.ghost }, "box"),
    ];
    expect(await world.outcome(...balls, ...boxes)).toEqual(linked(2));
  });

  it("a tilemap takes a group", async () => {
    const world = await openWorld();
    const group = Groups.ground;
    world.physics.loadTilemapPhysicsChunk(chunkOf("loaded", [slab(0)]), 0, 0, { group });
    world.physics.loadTilemapPhysicsChunk(chunkOf("patched", [slab(10)]), 0, 0, { group });
    world.physics.patchTilemapPhysicsChunk(chunkOf("patched", [slab(10), slab(20)]), 0, 0, {
      group,
    });
    const fallers = [0, 10, 20].flatMap(world.pair);
    expect(await world.outcome(...fallers)).toEqual(linked(3));
  });

  it("the orchestrator takes a group", async () => {
    const world = await openWorld();
    const orchestrator = createTilemapChunkOrchestrator(world.physics, {
      source: row(1, 1, 1, 1, 1),
      origin: { x: -2, y: -1 },
      group: Groups.ground,
    });
    orchestrator.syncVisibleChunks([{ chunkX: 0, chunkY: 0 }]);
    const loaded = await world.outcome(...world.pair(0));
    // The patch drops the last tile: the chunk is built again, under new fallers.
    orchestrator.patchChunk(0, 0, row(1, 1, 1, 1, 0));
    const patched = await world.outcome(...world.pair(0));
    orchestrator.dispose();
    expect([loaded, patched]).toEqual([linked(1), linked(1)]);
  });

  it("the group of a collider wins", async () => {
    const world = await openWorld();
    const own = { group: Groups.water };
    const chunk = chunkOf("mixed", [slab(0), slab(10, own)]);
    world.physics.loadTilemapPhysicsChunk(chunk, 0, 0, { group: Groups.ground });
    // With no group on the chunk, the collider's own is applied too.
    world.physics.loadTilemapPhysicsChunk(chunkOf("own", [slab(20, own)]), 0, 0);
    const ground = world.pair(0);
    const water = [10, 20].flatMap((x) => [
      world.faller(x - 0.7, { group: Groups.ghost }),
      world.faller(x + 0.7, { group: Groups.player }),
    ]);
    expect(await world.outcome(...ground, ...water)).toEqual(linked(3));
  });

  it("a group alone gives no warning", async () => {
    const world = await openWorld();
    const group = Groups.ground;
    // The tilemap first: the warning is given once per engine.
    world.physics.loadTilemapPhysicsChunk(chunkOf("loaded", [slab(0)]), 0, 0, { group });
    world.physics.patchTilemapPhysicsChunk(chunkOf("patched", [slab(10)]), 0, 0, { group });
    world.physics.loadTilemapPhysicsChunk(chunkOf("own", [slab(20, { group })]), 0, 0);
    createTilemapChunkOrchestrator(world.physics, {
      source: row(1, 1, 1, 1),
      origin: { x: 28, y: -1 },
      group,
    }).syncVisibleChunks([{ chunkX: 0, chunkY: 0 }]);
    world.floor(40, { group });
    await world.spawn(50, () => void usePolygonCollider({ points: SLAB, group }));
    await world.spawn(60, () => void usePolylineCollider({ points: EDGE, group }));
    const fallers = [0, 10, 20, 30, 40, 50, 60].flatMap(world.pair);
    const outcomes = await world.outcome(...fallers);
    const warned = world.warnings.filter((text) => text.includes("PHYSICS:GROUP_AND_LAYER"));
    expect({ outcomes, warned }).toEqual({ outcomes: linked(7), warned: [] });
  });

  it("layer and mask still work", async () => {
    const world = await openWorld();
    const matching = { layer: "g", mask: "p" } as const;
    // Each misses the player: its `layer` the groups linked to it, its `mask` its own bit.
    const chunk = chunkOf("layers", [
      slab(0),
      slab(10, matching),
      slab(20, { layer: "other" }),
      slab(30, { mask: "other" }),
    ]);
    world.physics.loadTilemapPhysicsChunk(chunk, 0, 0);
    world.floor(40);
    world.floor(50, matching);
    world.floor(60, { layer: "other" });
    world.floor(70, { mask: "other" });
    const player = (x: number) => world.faller(x, { group: Groups.player });
    const ghost = (x: number) => world.faller(x, { group: Groups.ghost });
    const fallers = [ghost(0), ghost(40), player(10), player(50)];
    const excluded = [player(20), player(30), player(60), player(70)];
    const stand = ["stands", "stands", "stands", "stands"];
    const fall = ["falls", "falls", "falls", "falls"];
    expect(await world.outcome(...fallers, ...excluded)).toEqual(stand.concat(fall));
  });
});
