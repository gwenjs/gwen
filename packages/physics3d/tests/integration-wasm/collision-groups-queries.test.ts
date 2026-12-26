/**
 * `groups` of every 3D query takes the groups of `defineCollisions`. Real plugin and WASM, dev and
 * production, no gravity. On one line, west to east: a box on the layer `wall`, one of the group
 * `ground` and one of the group `enemy`.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { defineCollisions } from "../../src/index";
import { Physics3DPlugin } from "../../src/plugin/index";
import { useOverlap } from "../../src/composables/use-overlap";
import { useRaycast } from "../../src/composables/use-raycast";
import { useShapeCast } from "../../src/composables/use-shape-cast";
import type { Physics3DAPI } from "../../src/types/api";
import type { OverlapOpts } from "../../src/types/joints";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const STEP = 1 / 60;
/** `enemy` is linked to nothing: it touches neither `ground` nor the table's other groups. */
const Groups = defineCollisions({ enemy: [], ground: ["player"], player: [] });
const Other = defineCollisions({ spy: [] });
const LAYERS = { wall: 8 };
const WALL = 1 << LAYERS.wall;
/** A layer no group touches. */
const NOWHERE = 1 << 20;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const PROBE = { type: "sphere", radius: 0.25 } as const;
/** It covers the three boxes. */
const AREA = { type: "sphere", radius: 10 } as const;
const HALF = { halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const at = (x: number) => ({ x, y: 0, z: 0 });
const CENTRE = at(5);
const AT = [0, 5, 10];
/** The two ends of the casts: each one hits the nearest box it sees. */
const ENDS = [
  { origin: at(-5), direction: at(1) },
  { origin: at(15), direction: at(-1) },
];
const SECOND = __GWEN_DEV__ ? "PHYSICS:SECOND_COLLISION_TABLE" : "no throw";

type Groups3d = OverlapOpts["groups"];
type Projection = Parameters<Physics3DAPI["projectPoint"]>[1];

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

async function openEmpty() {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
  opened.push(handle);
  const { engine } = handle;
  await engine.use(Physics3DPlugin({ gravity: at(0), maxEntities: 64, layers: LAYERS }));
  // The first `advance` starts the engine: each later `advance(1)` is one step.
  await handle.advance(1, STEP);
  const physics = engine.inject("physics3d");
  const names = new Map<EntityId, string>();
  const box = (
    name: string,
    x: number,
    filter: { layer?: string; group?: (typeof Groups)["enemy"] },
  ) => {
    const id = engine.createEntity();
    physics.createBody(id, { kind: "fixed", initialPosition: at(x) });
    physics.addCollider(id, { shape: { type: "box", ...HALF }, ...filter });
    names.set(id, name);
  };
  return { handle, engine, physics, names, box };
}

async function openWorld() {
  const world = await openEmpty();
  world.box("wall", 0, { layer: "wall" });
  world.box("ground", 5, { group: Groups.ground });
  world.box("enemy", 10, { group: Groups.enemy });
  await world.handle.advance(1, STEP);
  return world;
}

type World = Awaited<ReturnType<typeof openEmpty>>;
/** Registers what the query needs before a step, and returns what reads its answer after it. */
type Query = (world: World, groups: Groups3d) => () => readonly (EntityId | undefined)[];

/** `projectPoint` from the place of each box. */
function project(world: World, opts: Projection): (EntityId | undefined)[] {
  return AT.map((x) => world.physics.projectPoint(at(x), opts)?.entity);
}

const EVERY: Record<string, Query> = {
  castRay:
    ({ physics }, groups) =>
    () =>
      ENDS.map((end) => physics.castRay(end.origin, end.direction, 30, { groups })?.entity),
  castShape:
    ({ physics }, groups) =>
    () =>
      ENDS.map(
        (end) =>
          physics.castShape(end.origin, IDENTITY, end.direction, PROBE, 30, { groups })?.entity,
      ),
  overlapShape:
    ({ physics }, groups) =>
    () =>
      physics.overlapShape(CENTRE, IDENTITY, AREA, { groups }),
  useRaycast: ({ engine }, groups) => {
    const rays = engine.run(() =>
      ENDS.map(({ origin, direction }) =>
        useRaycast({ origin: () => origin, direction, maxDist: 30, groups }),
      ),
    );
    return () => rays.map((ray) => (ray.hit ? ray.entity : undefined));
  },
  useShapeCast: ({ engine }, groups) => {
    const casts = engine.run(() =>
      ENDS.map(({ origin, direction }) =>
        useShapeCast({ shape: PROBE, origin: () => origin, direction, maxDist: 30, groups }),
      ),
    );
    return () => casts.map((cast) => (cast.hit ? cast.entity : undefined));
  },
  useOverlap: ({ engine }, groups) => {
    const zone = engine.run(() => useOverlap({ shape: AREA, origin: () => CENTRE, groups }));
    return () => zone.entities;
  },
  projectPoint: (world, groups) => () => project(world, { groups }),
};

/** The code of what `run` throws, or its name. */
function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (err: unknown) {
    if (err instanceof GwenError) return err.code;
    if (err instanceof Error) return err.name;
    throw err;
  }
  return "no throw";
}

/** The names `run` answers, each once and sorted, or the code of what it throws. */
function answer(world: World, run: () => readonly (EntityId | undefined)[]): string[] | string {
  let ids: readonly (EntityId | undefined)[] = [];
  const code = codeOf(() => (ids = run()));
  if (code !== "no throw") return code;
  const names = ids.flatMap((id) => (id === undefined ? [] : [world.names.get(id) ?? "?"]));
  return [...new Set(names)].sort();
}

/** What each query sees with `groups`, after one step. */
async function look(world: World, groups: Groups3d) {
  const reads = Object.entries(EVERY).map(([name, query]) => {
    let read: ReturnType<Query> = () => [];
    const code = codeOf(() => (read = query(world, groups)));
    return { name, code, read };
  });
  await world.handle.advance(1, STEP);
  return Object.fromEntries(
    reads.map(({ name, code, read }) => [name, code === "no throw" ? answer(world, read) : code]),
  );
}

const each = <T>(value: T) => Object.fromEntries(Object.keys(EVERY).map((name) => [name, value]));

describe("3D collision groups in queries", () => {
  it("3d queries see their group", async () => {
    const world = await openWorld();
    const cases: [Groups3d, string[]][] = [
      [Groups.enemy, ["enemy"]],
      [[Groups.enemy], ["enemy"]],
      [
        [Groups.enemy, Groups.ground],
        ["enemy", "ground"],
      ],
      [
        [Groups.enemy, "wall"],
        ["enemy", "wall"],
      ],
      [
        [Groups.enemy, WALL],
        ["enemy", "wall"],
      ],
    ];
    const found: unknown[] = [];
    for (const [groups] of cases) found.push(await look(world, groups));
    expect(found).toEqual(cases.map(([, seen]) => each(seen)));
  });

  it("3d groups over mask", async () => {
    const world = await openWorld();
    const all = ["enemy", "ground", "wall"];
    const cases: [Projection, string[]][] = [
      [{ groups: Groups.enemy, mask: WALL }, ["enemy"]],
      [{ groups: [Groups.ground], mask: WALL }, ["ground"]],
      [{ groups: Groups.enemy, layer: NOWHERE }, []],
      // The link bit of `enemy`, which is linked to nothing.
      [{ groups: Groups.enemy, layer: Groups.enemy.filter }, ["enemy"]],
      [{ groups: [] }, all],
      [{ groups: [], mask: WALL }, all],
      [{}, all],
      [{ mask: WALL }, ["wall"]],
      [{ groups: undefined, mask: WALL }, ["wall"]],
    ];
    const found = cases.map(([opts]) => answer(world, () => project(world, opts)));
    expect(found).toEqual(cases.map(([, seen]) => seen));
  });

  it("3d query second table", async () => {
    // A collider sets the table of the first world.
    const world = await openWorld();
    const listed: Groups3d[] = [Other.spy, ["wall", Other.spy]];
    const found = listed.map((groups) =>
      Object.fromEntries(
        Object.entries(EVERY).map(([name, query]) => [name, codeOf(() => query(world, groups)())]),
      ),
    );
    expect(found).toEqual(listed.map(() => each(SECOND)));

    // A query sets the table of the second one, for its queries and its colliders.
    const fresh = await openEmpty();
    expect([
      codeOf(() => fresh.physics.projectPoint(at(0), { groups: [Groups.enemy] })),
      codeOf(() => fresh.physics.projectPoint(at(0), { groups: Other.spy })),
      codeOf(() => fresh.box("spy", 0, { group: Other.spy })),
    ]).toEqual(["no throw", SECOND, SECOND]);
  });
});
