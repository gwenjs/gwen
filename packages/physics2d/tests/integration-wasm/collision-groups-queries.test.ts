/**
 * `groups` of every 2D query takes the groups of `defineCollisions`. Real plugin and WASM, dev and
 * production, no gravity, one world unit per metre. On one line, west to east: a box on the layer
 * `wall`, one of the group `ground` and one of the group `enemy`.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";

const STEP = 1 / 60;
/** `enemy` is linked to nothing: it touches neither `ground` nor the table's other groups. */
const Groups = physics2d.defineCollisions({ enemy: [], ground: ["player"], player: [] });
const Other = physics2d.defineCollisions({ spy: [] });
const LAYERS = { wall: 8 };
const WALL = 1 << LAYERS.wall;
/** A layer no group touches. */
const NOWHERE = 1 << 20;
const PROBE: physics2d.QueryShape = { type: "sphere", radius: 0.25 };
/** It covers the three boxes. */
const AREA: physics2d.QueryShape = { type: "sphere", radius: 10 };
const CENTRE = { x: 5, y: 0 };
const AT = [0, 5, 10];
/** The two ends of the casts: each one hits the nearest box it sees. */
const ENDS = [
  { origin: { x: -5, y: 0 }, direction: { x: 1, y: 0 } },
  { origin: { x: 15, y: 0 }, direction: { x: -1, y: 0 } },
];
const SECOND = __GWEN_DEV__ ? "PHYSICS:SECOND_COLLISION_TABLE" : "no throw";

type Groups2d = physics2d.OverlapOpts["groups"];
type Filter = Parameters<physics2d.Physics2DAPI["pointQuery"]>[2];

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

async function openEmpty() {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  opened.push(handle);
  const { engine } = handle;
  const gravity = { x: 0, y: 0 };
  await engine.use(
    physics2d.Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity, layers: LAYERS }),
  );
  const physics = engine.inject("physics2d");
  const names = new Map<EntityId, string>();
  const box = (name: string, x: number, options: physics2d.ColliderOptions) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, 0);
    physics.addBoxCollider(id, 0.5, 0.5, options);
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
type Query = (world: World, groups: Groups2d) => () => readonly (EntityId | undefined)[];

/** The casts and the overlap: the queries whose only filter is `groups`. */
const SWEPT: Record<string, Query> = {
  castRay:
    ({ physics }, groups) =>
    () =>
      ENDS.map((end) => physics2d.castRay(physics, { ...end, groups }).entity),
  castShape:
    ({ physics }, groups) =>
    () =>
      ENDS.map((end) => physics2d.castShape(physics, { ...end, shape: PROBE, groups }).entity),
  useRaycast: ({ engine }, groups) => {
    const rays = engine.run(() =>
      ENDS.map(({ origin, direction }) =>
        physics2d.useRaycast({ origin: () => origin, direction, groups }),
      ),
    );
    return () => rays.map((ray) => ray.entity);
  },
  useShapeCast: ({ engine }, groups) => {
    const casts = engine.run(() =>
      ENDS.map(({ origin, direction }) =>
        physics2d.useShapeCast({ shape: PROBE, origin: () => origin, direction, groups }),
      ),
    );
    return () => casts.map((cast) => cast.entity);
  },
  useOverlap: ({ engine }, groups) => {
    const zone = engine.run(() =>
      physics2d.useOverlap({ shape: AREA, origin: () => CENTRE, groups }),
    );
    return () => zone.entities;
  },
};

/** The point queries of the service, which take `layer` and `mask` too. */
const POINTS: Record<string, (world: World, filter: Filter) => EntityId[]> = {
  queryRadius: ({ physics }, filter) => physics.queryRadius(CENTRE.x, CENTRE.y, 10, filter),
  queryRect: ({ physics }, filter) => physics.queryRect(CENTRE.x, CENTRE.y, 10, 2, filter),
  pointQuery: ({ physics }, filter) => AT.flatMap((x) => physics.pointQuery(x, 0, filter)),
};

const EVERY: Record<string, Query> = {
  ...SWEPT,
  ...Object.fromEntries(
    Object.entries(POINTS).map(([name, query]): [string, Query] => [
      name,
      (world, groups) => () => query(world, { groups }),
    ]),
  ),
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

/** What each query of `queries` sees with `groups`, after one step. */
async function look(world: World, queries: Record<string, Query>, groups: Groups2d) {
  const reads = Object.entries(queries).map(([name, query]) => {
    let read: ReturnType<Query> = () => [];
    const code = codeOf(() => (read = query(world, groups)));
    return { name, code, read };
  });
  await world.handle.advance(1, STEP);
  return Object.fromEntries(
    reads.map(({ name, code, read }) => [name, code === "no throw" ? answer(world, read) : code]),
  );
}

const each = <T>(table: Record<string, unknown>, value: T) =>
  Object.fromEntries(Object.keys(table).map((name) => [name, value]));

describe("2D collision groups in queries", () => {
  it("2d queries see their group", async () => {
    const world = await openWorld();
    const cases: [Groups2d, string[]][] = [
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
    for (const [groups] of cases) found.push(await look(world, EVERY, groups));
    expect(found).toEqual(cases.map(([, seen]) => each(EVERY, seen)));
  });

  it("2d groups over mask", async () => {
    const world = await openWorld();
    const all = ["enemy", "ground", "wall"];
    const cases: [Filter, string[]][] = [
      [{ groups: Groups.enemy, mask: "wall" }, ["enemy"]],
      [{ groups: [Groups.ground], mask: "wall" }, ["ground"]],
      [{ groups: Groups.enemy, layer: NOWHERE }, []],
      // The link bit of `enemy`, which is linked to nothing.
      [{ groups: Groups.enemy, layer: Groups.enemy.filter }, ["enemy"]],
      [{ groups: [] }, []],
      [{ groups: [], mask: "wall" }, []],
      [{}, all],
      [{ mask: "wall" }, ["wall"]],
      [{ groups: undefined, mask: "wall" }, ["wall"]],
    ];
    const found = cases.map(([filter]) =>
      Object.fromEntries(
        Object.entries(POINTS).map(([name, query]) => [
          name,
          answer(world, () => query(world, filter)),
        ]),
      ),
    );
    expect(found).toEqual(cases.map(([, seen]) => each(POINTS, seen)));
    // The casts see the nearest box from each end.
    expect([await look(world, SWEPT, []), await look(world, SWEPT, undefined)]).toEqual([
      each(SWEPT, []),
      { ...each(SWEPT, ["enemy", "wall"]), useOverlap: all },
    ]);
  });

  it("2d query second table", async () => {
    // A collider sets the table of the first world.
    const world = await openWorld();
    const listed: Groups2d[] = [Other.spy, ["wall", Other.spy]];
    const found = listed.map((groups) =>
      Object.fromEntries(
        Object.entries(EVERY).map(([name, query]) => [name, codeOf(() => query(world, groups)())]),
      ),
    );
    expect(found).toEqual(listed.map(() => each(EVERY, SECOND)));

    // A query sets the table of the second one, for its queries and its colliders.
    const fresh = await openEmpty();
    expect([
      codeOf(() => fresh.physics.pointQuery(0, 0, { groups: [Groups.enemy] })),
      codeOf(() => fresh.physics.pointQuery(0, 0, { groups: Other.spy })),
      codeOf(() => fresh.box("spy", 0, { group: Other.spy })),
    ]).toEqual(["no throw", SECOND, SECOND]);
  });
});
