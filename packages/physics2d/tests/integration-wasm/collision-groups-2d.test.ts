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
  useBoxCollider,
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
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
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

/** What plain JS can still leave on a collider: the types have neither. */
const OLD_LAYER = { layer: 0 };
const OLD_MASK = { mask: 0 };
const UNSET = { layer: undefined, mask: undefined };

/** The one warning of an engine, in dev. Production says nothing. */
const ONCE = __GWEN_DEV__
  ? [expect.stringMatching(/\[PHYSICS:LAYER_OPTION_REMOVED\].*`group` of `defineCollisions`/)]
  : [];
const removedWarnings = (warnings: readonly string[]) =>
  warnings.filter((text) => text.includes("PHYSICS:LAYER_OPTION_REMOVED"));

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
    const warned = world.warnings.filter((text) => text.includes("PHYSICS:LAYER_OPTION_REMOVED"));
    expect({ outcomes, warned }).toEqual({ outcomes: linked(7), warned: [] });
  });

  it("removed layer or mask warns once", async () => {
    type World = Awaited<ReturnType<typeof openWorld>>;
    const composable = async (world: World, x: number, filter: object) => {
      const box = { w: 4, h: 1, offsetY: -0.5 };
      await world.spawn(x, () => void useBoxCollider({ ...box, ...filter }));
    };
    const service = (world: World, x: number, filter: object) =>
      world.floor(x, { restitution: 0, ...filter });
    // No effect: a floor with no group holds both. A group beside the old option decides.
    const bare = ["stands", "stands"];
    const grouped = { group: Groups.ground, ...OLD_LAYER };
    for (const { paths, filter, held } of [
      { paths: [composable], filter: OLD_LAYER, held: bare },
      { paths: [service], filter: OLD_MASK, held: bare },
      { paths: [composable], filter: grouped, held: linked(1) },
      { paths: [service], filter: grouped, held: linked(1) },
      // Both paths in one engine: it still warns once.
      { paths: [composable, service], filter: OLD_LAYER, held: bare },
    ]) {
      const world = await openWorld();
      const xs = paths.map((_, at) => 10 * at);
      for (const [at, path] of paths.entries()) await path(world, 10 * at, filter);
      const outcomes = await world.outcome(...xs.flatMap(world.pair));
      const warned = removedWarnings(world.warnings);
      expect({ outcomes, warned }).toEqual({ outcomes: xs.flatMap(() => held), warned: ONCE });
    }
    const silent = await openWorld();
    silent.floor(0);
    silent.floor(10, { restitution: 0, ...UNSET });
    await silent.spawn(20, () => void useBoxCollider({ w: 4, h: 1, offsetY: -0.5, ...UNSET }));
    const outcomes = await silent.outcome(...[0, 10, 20].flatMap(silent.pair));
    expect({ outcomes, warned: removedWarnings(silent.warnings) }).toEqual({
      outcomes: Array.from({ length: 6 }, () => "stands"),
      warned: [],
    });
  });

  it("removed layer warns from chunk and prefab", async () => {
    const loaded = await openWorld();
    const chunk = chunkOf("loaded", [{ ...slab(0), ...OLD_LAYER }]);
    loaded.physics.loadTilemapPhysicsChunk(chunk, 0, 0);
    const patched = await openWorld();
    patched.physics.loadTilemapPhysicsChunk(chunkOf("patched", [slab(0)]), 0, 0);
    const next = chunkOf("patched", [slab(0), { ...slab(10), ...OLD_MASK }]);
    patched.physics.patchTilemapPhysicsChunk(next, 0, 0);
    const silent = await openWorld();
    silent.physics.loadTilemapPhysicsChunk(chunkOf("unset", [{ ...slab(0), ...UNSET }]), 0, 0);
    const found = [];
    for (const [world, xs] of [
      [loaded, [0]],
      [patched, [0, 10]],
      [silent, [0]],
    ] as const) {
      const outcomes = await world.outcome(...xs.flatMap(world.pair));
      found.push({ outcomes, warned: removedWarnings(world.warnings) });
    }
    const two = Array.from({ length: 2 }, () => "stands");
    expect(found).toEqual([
      { outcomes: two, warned: ONCE },
      { outcomes: [...two, ...two], warned: ONCE },
      { outcomes: two, warned: [] },
    ]);
  });
});
