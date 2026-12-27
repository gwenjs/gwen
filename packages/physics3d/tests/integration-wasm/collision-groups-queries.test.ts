/**
 * `groups` of every 3D query takes the groups of `defineCollisions`. Real plugin and WASM, dev and
 * production, no gravity. On one line, west to east: a box of the group `wall`, one of the group
 * `ground` and one of the group `enemy`.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { disposeWorlds, openEngine } from "../support/build-world";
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
const Groups = defineCollisions({ enemy: [], ground: ["player"], player: [], wall: [] });
const Other = defineCollisions({ spy: [] });
/** A layer no group touches. */
const NOWHERE = 1 << 20;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const PROBE = { type: "sphere", radius: 0.25 } as const;
/** It covers the three boxes. */
const AREA = { type: "sphere", radius: 10 } as const;
const HALF = { halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const at = (x: number) => ({ x, y: 0, z: 0 });
const CENTRE = at(5);
/** Where the boxes are: 7.5 is the place of the box with no filter, in the one test that has it. */
const AT = [0, 5, 7.5, 10];
/** The two ends of the casts: each one hits the nearest box it sees. */
const ENDS = [
  { origin: at(-5), direction: at(1) },
  { origin: at(15), direction: at(-1) },
];
/** `value` as plain JS passes it: the types refuse it, an untyped call does not. */
const untyped = (value: unknown): Groups3d => Object.assign(JSON.parse("{}"), { value }).value;
const SECOND = __GWEN_DEV__ ? "PHYSICS:SECOND_COLLISION_TABLE" : "no throw";

type Groups3d = OverlapOpts["groups"];
type Projection = Parameters<Physics3DAPI["projectPoint"]>[1];
/** Filter fields no query takes, on a bit nothing uses. */
const STRAY = { layer: NOWHERE, mask: NOWHERE };
type Stray = typeof STRAY;
/** `options` plus `stray`, in a variable: no excess property check refuses it. */
const passed = <T>(options: T, stray: Stray | undefined) => ({ ...options, ...stray });

afterEach(disposeWorlds);

async function openEmpty() {
  const { handle } = await openEngine(64);
  const { engine } = handle;
  await engine.use(Physics3DPlugin({ gravity: at(0), maxEntities: 64 }));
  // The first `advance` starts the engine: each later `advance(1)` is one step.
  await handle.advance(1, STEP);
  const physics = engine.inject("physics3d");
  const names = new Map<EntityId, string>();
  const box = (name: string, x: number, filter: { group?: (typeof Groups)["enemy"] }) => {
    const id = engine.createEntity();
    physics.createBody(id, { kind: "fixed", initialPosition: at(x) });
    physics.addCollider(id, { shape: { type: "box", ...HALF }, ...filter });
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
  groups: Groups3d,
  stray?: Stray,
) => () => readonly (EntityId | undefined)[];

/** `projectPoint` from the place of each box. */
function project(world: World, opts: Projection): (EntityId | undefined)[] {
  return AT.map((x) => world.physics.projectPoint(at(x), opts)?.entity);
}

const EVERY: Record<string, Query> = {
  castRay:
    ({ physics }, groups, stray) =>
    () =>
      ENDS.map(
        (end) => physics.castRay(end.origin, end.direction, 30, passed({ groups }, stray))?.entity,
      ),
  castShape:
    ({ physics }, groups, stray) =>
    () =>
      ENDS.map((end) => {
        const opts = passed({ groups }, stray);
        return physics.castShape(end.origin, IDENTITY, end.direction, PROBE, 30, opts)?.entity;
      }),
  overlapShape:
    ({ physics }, groups, stray) =>
    () =>
      physics.overlapShape(CENTRE, IDENTITY, AREA, passed({ groups }, stray)),
  useRaycast: ({ engine }, groups, stray) => {
    const rays = engine.run(() =>
      ENDS.map(({ origin, direction }) =>
        useRaycast(passed({ origin: () => origin, direction, maxDist: 30, groups }, stray)),
      ),
    );
    return () => rays.map((ray) => (ray.hit ? ray.entity : undefined));
  },
  useShapeCast: ({ engine }, groups, stray) => {
    const casts = engine.run(() =>
      ENDS.map(({ origin, direction }) => {
        const opts = { shape: PROBE, origin: () => origin, direction, maxDist: 30, groups };
        return useShapeCast(passed(opts, stray));
      }),
    );
    return () => casts.map((cast) => (cast.hit ? cast.entity : undefined));
  },
  useOverlap: ({ engine }, groups, stray) => {
    const zone = engine.run(() =>
      useOverlap(passed({ shape: AREA, origin: () => CENTRE, groups }, stray)),
    );
    return () => zone.entities;
  },
  projectPoint: (world, groups, stray) => () => project(world, passed({ groups }, stray)),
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

/** What each query sees with `groups`, after one step. */
async function look(world: World, groups: Groups3d, stray?: Stray) {
  const reads = Object.entries(EVERY).map(([name, query]) => {
    let read: ReturnType<Query> = () => [];
    const code = codeOf(() => (read = query(world, groups, stray)));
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
    ];
    const found: unknown[] = [];
    for (const [groups] of cases) found.push(await look(world, groups));
    expect(found).toEqual(cases.map(([, seen]) => each(seen)));
  });

  it("3d a query filters with groups only", async () => {
    const world = await openWorld();
    world.box("open", 7.5, {});
    await world.handle.advance(1, STEP);
    const all = ["enemy", "ground", "open", "wall"];
    const casts = ["castRay", "castShape", "useRaycast", "useShapeCast"];
    /** `groups`, what a query sees with it, and the nearest of those from each end. */
    const cases: [Groups3d, string[], string[]][] = [
      [undefined, all, ["enemy", "wall"]],
      [Groups.enemy, ["enemy", "open"], ["enemy", "open"]],
      [Groups.ground, ["ground", "open"], ["ground", "open"]],
      [[], all, ["enemy", "wall"]],
    ];
    const found: unknown[] = [];
    for (const [groups] of cases) found.push(await look(world, groups, STRAY));
    expect(found).toEqual(
      cases.map(([, seen, nearest]) => ({
        ...each(seen),
        ...Object.fromEntries(casts.map((name) => [name, nearest])),
      })),
    );
  });

  it("3d a query refuses a layer name", async () => {
    const world = await openWorld();
    // What plain JS can pass: the types take no name. `toString` is a key of every object.
    const cases: [Groups3d, string][] = JSON.parse('[["wall","wall"],[["toString"],"toString"]]');
    const found = cases.map(([groups, given]) =>
      Object.fromEntries(
        Object.entries(EVERY).map(([name, query]) => [
          name,
          refusalOf(() => query(world, groups)(), given),
        ]),
      ),
    );
    expect(found).toEqual(cases.map(() => each(["PHYSICS:INVALID_COLLISION_GROUPS", true])));
  });

  it("3d a query refuses what is not a group", async () => {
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
    expect(found).toEqual(given.map(() => each("PHYSICS:INVALID_COLLISION_GROUPS")));
  });

  it("3d query second table", async () => {
    // A collider sets the table of the first world.
    const world = await openWorld();
    const listed: Groups3d[] = [Other.spy, [Groups.ground, Other.spy]];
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
