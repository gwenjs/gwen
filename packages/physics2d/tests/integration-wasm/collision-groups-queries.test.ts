/**
 * `groups` of every 2D query takes the groups of `defineCollisions`. Real plugin and WASM, dev and
 * production, no gravity, one world unit per metre. On one line, west to east: a box of the group
 * `wall`, one of the group `ground` and one of the group `enemy`.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { disposeWorlds, openEngine } from "../support/build-world";

const STEP = 1 / 60;
/** `enemy` is linked to nothing: it touches neither `ground` nor the table's other groups. */
const Groups = physics2d.defineCollisions({ enemy: [], ground: ["player"], player: [], wall: [] });
const Other = physics2d.defineCollisions({ spy: [] });
/** A layer no group touches. */
const NOWHERE = 1 << 20;
const PROBE: physics2d.QueryShape = { type: "sphere", radius: 0.25 };
/** It covers the three boxes. */
const AREA: physics2d.QueryShape = { type: "sphere", radius: 10 };
const CENTRE = { x: 5, y: 0 };
/** Where the boxes are: 7.5 is the place of the box with no filter, in the one test that has it. */
const AT = [0, 5, 7.5, 10];
/** The two ends of the casts: each one hits the nearest box it sees. */
const ENDS = [
  { origin: { x: -5, y: 0 }, direction: { x: 1, y: 0 } },
  { origin: { x: 15, y: 0 }, direction: { x: -1, y: 0 } },
];
/** `value` as plain JS passes it: the types refuse it, an untyped call does not. */
const untyped = (value: unknown): Groups2d => Object.assign(JSON.parse("{}"), { value }).value;
const SECOND = __GWEN_DEV__ ? "PHYSICS:SECOND_COLLISION_TABLE" : "no throw";

type Groups2d = physics2d.OverlapOpts["groups"];
type Filter = Parameters<physics2d.Physics2DAPI["pointQuery"]>[2];
/** Filter fields no query takes, on a bit nothing uses. */
const STRAY = { layer: NOWHERE, mask: NOWHERE };
type Stray = typeof STRAY;
/** `options` plus `stray`, in a variable: no excess property check refuses it. */
const passed = <T>(options: T, stray: Stray | undefined) => ({ ...options, ...stray });

afterEach(disposeWorlds);

async function openEmpty() {
  const { handle } = await openEngine(64);
  const { engine } = handle;
  const gravity = { x: 0, y: 0 };
  await engine.use(physics2d.Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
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
  world.box("wall", 0, { group: Groups.wall });
  world.box("ground", 5, { group: Groups.ground });
  world.box("enemy", 10, { group: Groups.enemy });
  await world.handle.advance(1, STEP);
  return world;
}

type World = Awaited<ReturnType<typeof openEmpty>>;
/** Registers what the query needs before a step, and returns what reads its answer after it. */
type Query = (
  world: World,
  groups: Groups2d,
  stray?: Stray,
) => () => readonly (EntityId | undefined)[];

/** The casts and the overlap: the queries whose only filter is `groups`. */
const SWEPT: Record<string, Query> = {
  castRay:
    ({ physics }, groups, stray) =>
    () =>
      ENDS.map((end) => physics2d.castRay(physics, passed({ ...end, groups }, stray)).entity),
  castShape:
    ({ physics }, groups, stray) =>
    () =>
      ENDS.map(
        (end) =>
          physics2d.castShape(physics, passed({ ...end, shape: PROBE, groups }, stray)).entity,
      ),
  useRaycast: ({ engine }, groups, stray) => {
    const rays = engine.run(() =>
      ENDS.map(({ origin, direction }) =>
        physics2d.useRaycast(passed({ origin: () => origin, direction, groups }, stray)),
      ),
    );
    return () => rays.map((ray) => ray.entity);
  },
  useShapeCast: ({ engine }, groups, stray) => {
    const casts = engine.run(() =>
      ENDS.map(({ origin, direction }) =>
        physics2d.useShapeCast(
          passed({ shape: PROBE, origin: () => origin, direction, groups }, stray),
        ),
      ),
    );
    return () => casts.map((cast) => cast.entity);
  },
  useOverlap: ({ engine }, groups, stray) => {
    const zone = engine.run(() =>
      physics2d.useOverlap(passed({ shape: AREA, origin: () => CENTRE, groups }, stray)),
    );
    return () => zone.entities;
  },
};

/** The point queries of the service. */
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
      (world, groups, stray) => () => query(world, passed({ groups }, stray)),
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

/** The code of what `run` throws, and whether its message holds `"name"`. */
function refusalOf(run: () => unknown, name: string): [string, boolean] {
  try {
    run();
  } catch (err: unknown) {
    if (err instanceof GwenError) return [err.code, err.message.includes(`"${name}"`)];
    if (err instanceof Error) return [err.name, false];
    throw err;
  }
  return ["no throw", false];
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
async function look(world: World, queries: Record<string, Query>, groups: Groups2d, stray?: Stray) {
  const reads = Object.entries(queries).map(([name, query]) => {
    let read: ReturnType<Query> = () => [];
    const code = codeOf(() => (read = query(world, groups, stray)));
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
    ];
    const found: unknown[] = [];
    for (const [groups] of cases) found.push(await look(world, EVERY, groups));
    expect(found).toEqual(cases.map(([, seen]) => each(EVERY, seen)));
  });

  it("2d a query filters with groups only", async () => {
    const world = await openWorld();
    world.box("open", 7.5, {});
    await world.handle.advance(1, STEP);
    const all = ["enemy", "ground", "open", "wall"];
    const casts = ["castRay", "castShape", "useRaycast", "useShapeCast"];
    /** `groups`, what a query sees with it, and the nearest of those from each end. */
    const cases: [Groups2d, string[], string[]][] = [
      [undefined, all, ["enemy", "wall"]],
      [Groups.enemy, ["enemy", "open"], ["enemy", "open"]],
      [Groups.ground, ["ground", "open"], ["ground", "open"]],
      [[], [], []],
    ];
    const found: unknown[] = [];
    for (const [groups] of cases) found.push(await look(world, EVERY, groups, STRAY));
    expect(found).toEqual(
      cases.map(([, seen, nearest]) => ({
        ...each(EVERY, seen),
        ...Object.fromEntries(casts.map((name) => [name, nearest])),
      })),
    );
  });

  it("2d a query refuses a layer name", async () => {
    const world = await openWorld();
    // What plain JS can pass: the types take no name. `toString` is a key of every object.
    const cases: [Groups2d, string][] = JSON.parse('[["wall","wall"],[["toString"],"toString"]]');
    const found = cases.map(([groups, given]) =>
      Object.fromEntries(
        Object.entries(EVERY).map(([name, query]) => [
          name,
          refusalOf(() => query(world, groups)(), given),
        ]),
      ),
    );
    expect(found).toEqual(cases.map(() => each(EVERY, ["PHYSICS:INVALID_COLLISION_GROUPS", true])));
  });

  it("2d a query refuses what is not a group", async () => {
    const world = await openWorld();
    // A list with a hole: nothing was ever set at its second place.
    const holed = [Groups.enemy];
    holed.length = 2;
    const given: unknown[] = [4, {}, null, [4], [undefined], [null], holed];
    const found = given.map((value) =>
      Object.fromEntries(
        Object.entries(EVERY).map(([name, query]) => [
          name,
          codeOf(() => query(world, untyped(value))()),
        ]),
      ),
    );
    expect(found).toEqual(given.map(() => each(EVERY, "PHYSICS:INVALID_COLLISION_GROUPS")));
  });

  it("2d query second table", async () => {
    // A collider sets the table of the first world.
    const world = await openWorld();
    const listed: Groups2d[] = [Other.spy, [Groups.ground, Other.spy]];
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
