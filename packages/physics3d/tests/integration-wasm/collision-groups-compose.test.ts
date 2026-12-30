/**
 * Groups of several tables live in one 3D world. Real plugin and WASM, gravity -10, 60 Hz. The `dev`
 * and `prod` projects of vitest.wasm.config.ts both run this file. Tables that link by value are
 * made inside each test, and their ranks clash: the bits of two tables mixed up answer wrong.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { useEntityId, useTransform3D } from "#gwen/actor";
import { GwenError, type EntityId } from "@gwenjs/schema";

import {
  defineCollisions,
  useBoxCollider,
  useCapsuleCollider,
  useCharacterController,
  useCompoundCollider,
  useConvexCollider,
  useHeightfieldCollider,
  useMeshCollider,
  useOverlap,
  useRaycast,
  useShapeCast,
  useStaticBody,
  type PhysicsGroup,
} from "../../src/index";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DColliderShape } from "../../src/types/colliders";
import { initSync } from "../../wasm/bvh/gwen_core.js";
import { codeOf, disposeActorWorlds, openActorWorld, thrown } from "../support/actor-world";
import { disposeWorlds, openEngine } from "../support/build-world";
import { edit } from "./fixtures/collision-groups-edit";

const DT = 1 / 60;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const DOWN = { x: 0, y: -1, z: 0 };
const INVALID = "PHYSICS:INVALID_COLLISION_GROUPS";

beforeAll(() => {
  const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(fileURLToPath(wasm)) });
});

afterEach(async () => {
  await disposeActorWorlds();
  await disposeWorlds();
});

interface Filter {
  readonly group?: PhysicsGroup;
}

/** A table of one group, called `name`. */
function single(name: string): PhysicsGroup {
  const group = defineCollisions({ [name]: [] })[name];
  if (group === undefined) throw new Error(`no group ${name}`);
  return group;
}

async function openWorld(gravityY = -10) {
  const world = await openActorWorld(gravityY);
  const { engine, physics } = world;
  /** A box one unit high and deep, `2 * halfX` wide. */
  const box = (
    kind: "dynamic" | "fixed",
    x: number,
    y: number,
    filter: Filter = {},
    halfX = 0.5,
  ) => {
    const id = engine.createEntity();
    physics.createBody(id, { kind, initialPosition: { x, y, z: 0 }, fixedRotation: true });
    const shape = { type: "box", halfX, halfY: 0.5, halfZ: 0.5 } as const;
    physics.addCollider(id, { shape, ...filter });
    return id;
  };
  /** A floor whose top is at y = 0. */
  const floor = (x: number, filter: Filter = {}) => box("fixed", x, -0.5, filter, 2);
  const ball = (x: number, y: number, group: PhysicsGroup, vy = 0) => {
    const id = engine.createEntity();
    const initialLinearVelocity = { x: 0, y: vy, z: 0 };
    physics.createBody(id, { initialPosition: { x, y, z: 0 }, initialLinearVelocity });
    physics.addCollider(id, { shape: { type: "sphere", radius: 0.25 }, group });
    return id;
  };
  const height = (id: EntityId) => physics.getBodyState(id)?.position.y ?? Number.NaN;
  const at = (id: EntityId, level: number) => Math.abs(height(id) - level) < 0.1;
  return { ...world, box, floor, sphere: ball, height, at };
}

/** The code of what `run` throws, and the groups its message names. */
function refusal(run: () => unknown) {
  const error = thrown(() => void run());
  if (!(error instanceof GwenError)) return error;
  const [, list] = error.message.match(/groups of a world: ([^.]*)\./) ?? [];
  return { code: error.code, named: list?.split(", ").sort() };
}
const refused = (...names: string[]) => ({ code: INVALID, named: [...names].sort() });
/** 31 groups, one box each, far above the rest of the world: one bit is left. */
const NAMES = Array.from({ length: 31 }, (_, index) => `g${index}`);
function fill(world: Awaited<ReturnType<typeof openWorld>>, groups: readonly PhysicsGroup[]) {
  for (const [index, group] of groups.entries()) world.box("fixed", index * 3, 100, { group });
}

/** The names each group lists. */
type Lists = Readonly<Record<string, readonly string[]>>;

/** The rule: a side lists the other, or a collider has no group. */
function meets(lists: Lists, a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return true;
  return lists[a]?.includes(b) === true || lists[b]?.includes(a) === true;
}

/**
 * One world with a static box and a dynamic box at one place for every pair of `groups`, no group
 * included. Says which pairs started a contact, and which ones the rule of `lists` says.
 */
async function everyPair(groups: ReadonlyMap<string, PhysicsGroup>, lists: Lists) {
  const { handle } = await openEngine(2048);
  const { engine } = handle;
  await engine.use(Physics3DPlugin({ maxEntities: 2048, gravity: { x: 0, y: 0, z: 0 } }));
  const physics = engine.inject("physics3d");
  const box = (kind: "dynamic" | "fixed", x: number, y: number, name: string | undefined) => {
    const id = engine.createEntity();
    physics.createBody(id, { kind, initialPosition: { x, y, z: 0 } });
    const group = name === undefined ? undefined : groups.get(name);
    const shape = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
    physics.addCollider(id, { shape, ...(group && { group }) });
    return id;
  };
  const started = new Set<EntityId>();
  engine.hooks.hook("physics:collision", (contacts) => {
    for (const contact of contacts) {
      if (contact.started) started.add(contact.entityA).add(contact.entityB);
    }
  });
  const names = [undefined, ...groups.keys()];
  const pairs = names.flatMap((a, index) => names.slice(index).map((b) => ({ a, b })));
  const placed = pairs.map(({ a, b }, index) => {
    box("fixed", index * 4, 0, a);
    return { a, b, mover: box("dynamic", index * 4, 0.25, b) };
  });
  await handle.advance(3, DT);
  const text = ({ a, b }: (typeof pairs)[number]) => `${a ?? "none"}+${b ?? "none"}`;
  return {
    met: placed.filter(({ mover }) => started.has(mover)).map(text),
    said: pairs.filter(({ a, b }) => meets(lists, a, b)).map(text),
  };
}

const load = (run: number): Promise<typeof import("./fixtures/collision-groups-game")> =>
  import(/* @vite-ignore */ `./fixtures/collision-groups-game.ts?t=${run}`);

describe("groups of several tables in one 3D world", () => {
  it("linked crate rests", async () => {
    // No link inside the kit, and no rank of one table stands for a rank of the other.
    const Kit = defineCollisions({ hero: [], ground: [] });
    const world = await openWorld();
    // A floor made before the table of the game exists.
    world.floor(0, { group: Kit.ground });
    await world.advance(10);
    const Game = defineCollisions({ crate: [Kit.ground, "crate"] });
    const made: EntityId[] = [];
    const place = () => {
      world.floor(10, { group: Kit.ground });
      made.push(world.box("dynamic", 0, 0.6, { group: Game.crate }));
      made.push(world.box("dynamic", 0, 2, { group: Game.crate }));
      made.push(world.box("dynamic", 10, 2, { group: Game.crate }));
    };
    expect(thrown(place)).toBeUndefined();
    await world.advance(120);
    expect(made.map((id, i) => world.at(id, [0.5, 1.5, 0.5][i] ?? 0))).toEqual([true, true, true]);
  });

  it("unlinked tables", async () => {
    const lists = { a: ["a", "b", "c"], b: ["b"], c: [] } as const;
    const A = defineCollisions(lists);
    // The same text, and another table whose groups have the same ranks under other names.
    const B = defineCollisions(lists);
    const C = defineCollisions({ x: ["x", "y", "z"], y: ["y"], z: [] });
    const world = await openWorld();
    const tables = [Object.values(A), Object.values(B), Object.values(C)];
    const lanes = tables.flatMap((under, i) =>
      tables.flatMap((over, j) =>
        i === j ? [] : under.flatMap((floor) => over.map((faller) => ({ floor, faller }))),
      ),
    );
    const controls = [
      { floor: A.b, faller: A.a },
      { floor: B.b, faller: B.a },
      { floor: C.y, faller: C.x },
    ];
    const fallers: EntityId[] = [];
    const place = () => {
      for (const [index, { floor, faller }] of [...lanes, ...controls].entries()) {
        world.floor(index * 6, { group: floor });
        fallers.push(world.box("dynamic", index * 6, 1, { group: faller }));
      }
    };
    expect(thrown(place)).toBeUndefined();
    await world.advance(60);
    const rests = fallers.map((id) => world.at(id, 0.5));
    expect(rests).toEqual([...lanes.map(() => false), ...controls.map(() => true)]);
  });

  it("not membership", async () => {
    const Kit = defineCollisions({ ground: [], hero: ["ground"] });
    const Game = defineCollisions({ crate: [Kit.ground] });
    const world = await openWorld();
    const made: EntityId[] = [];
    const place = () => {
      made.push(world.box("fixed", 0, 0, { group: Game.crate }));
      made.push(world.box("dynamic", 0, 2, { group: Kit.hero }));
      world.floor(10, { group: Kit.ground });
      made.push(world.box("dynamic", 10, 2, { group: Game.crate }));
    };
    expect(thrown(place)).toBeUndefined();
    const [crate, through, rests] = made;
    if (crate === undefined || through === undefined || rests === undefined) return;
    await world.advance(60);
    expect([world.height(through) < -1, world.at(rests, 0.5)]).toEqual([true, true]);
    const probe = { type: "sphere", radius: 0.25 } as const;
    const seen = (groups: PhysicsGroup) =>
      world.physics.overlapShape({ x: 0, y: 0, z: 0 }, IDENTITY, probe, { groups });
    expect([seen(Kit.ground), seen(Game.crate)]).toEqual([[], [crate]]);
  });

  it("33rd group", async () => {
    const groups = NAMES.map(single);
    const [first, ...rest] = groups;
    if (first === undefined) throw new Error("no group");
    const world = await openWorld();
    // The first of the groups by the collider of an actor.
    const made: { setGroup(group: PhysicsGroup): void }[] = [];
    let actor: EntityId | undefined;
    await world.spawn(() => {
      actor = useEntityId();
      useStaticBody();
      made.push(useBoxCollider({ w: 1, h: 1, group: first }));
    });
    expect(thrown(() => fill(world, rest))).toBeUndefined();
    const add = (group: PhysicsGroup) => () => world.box("fixed", 0, 200, { group });
    const probe = { type: "sphere", radius: 0.1 } as const;
    const query = (asked: PhysicsGroup) => () =>
      world.physics.overlapShape({ x: 0, y: 0, z: 0 }, IDENTITY, probe, { groups: asked });
    // `rest` holds 30 groups: `first` is the 31st, `g31` the 32nd and last.
    expect(refusal(add(single("g31")))).toBeUndefined();
    const all = [...NAMES, "g31"];
    const over = single("g32");
    expect(refusal(add(over))).toEqual(refused(...all));
    expect(refusal(add(over))).toEqual(refused(...all));
    expect(refusal(query(single("g33")))).toEqual(refused(...all));
    expect(refusal(() => made[0]?.setGroup(over))).toEqual(refused(...all));
    // The collider keeps its group, and the world still steps.
    await world.advance(1);
    expect(query(first)()).toEqual([actor]);

    // Another world counts apart.
    const other = await openWorld();
    expect(thrown(() => fill(other, [over, ...rest, first]))).toBeUndefined();
    expect(refusal(() => other.box("fixed", 0, 200, { group: single("g34") }))).toEqual(
      refused(...NAMES.slice(0, 31), "g32"),
    );
  });

  it("queries", async () => {
    const Kit = defineCollisions({ ground: [], hero: ["ground"] });
    const Game = defineCollisions({ crate: [Kit.ground], ghost: [], lone: [], mate: [Kit.hero] });
    const world = await openWorld(0);
    const AT = [0, 5, 10, 15];
    const colliders: [name: string, filter: Filter][] = [
      ["crate", { group: Game.crate }],
      ["ground", { group: Kit.ground }],
      ["ghost", { group: Game.ghost }],
      ["free", {}],
    ];
    const names = new Map<EntityId, string>();
    const place = () => {
      for (const [i, [name, filter]] of colliders.entries()) {
        names.set(world.box("fixed", AT[i] ?? 0, 0, filter), name);
      }
    };
    expect(thrown(place)).toBeUndefined();
    await world.advance(1);

    const { physics, engine } = world;
    const probe = { type: "sphere", radius: 0.25 } as const;
    const area = { type: "sphere", radius: 30 } as const;
    const centre = { x: 7.5, y: 0, z: 0 };
    const above = AT.map((x) => ({ x, y: 5, z: 0 }));
    const sorted = (ids: readonly (EntityId | undefined)[]) =>
      [...new Set(ids.flatMap((id) => (id === undefined ? [] : [names.get(id) ?? "?"])))].sort();
    const seen = async (groups?: PhysicsGroup | PhysicsGroup[]) => {
      const filter = groups === undefined ? {} : { groups };
      const rays = engine.run(() =>
        above.map((from) =>
          useRaycast({ origin: () => from, direction: DOWN, maxDist: 10, ...filter }),
        ),
      );
      const casts = engine.run(() =>
        above.map((from) => {
          const opts = { shape: probe, origin: () => from, direction: DOWN, maxDist: 10 };
          return useShapeCast({ ...opts, ...filter });
        }),
      );
      const zone = engine.run(() => useOverlap({ shape: area, origin: () => centre, ...filter }));
      await world.advance(1);
      return [
        above.map((from) => physics.castRay(from, DOWN, 10, filter)?.entity),
        above.map((from) => physics.castShape(from, IDENTITY, DOWN, probe, 10, filter)?.entity),
        physics.overlapShape(centre, IDENTITY, area, filter),
        AT.map((x) => physics.projectPoint({ x, y: 0, z: 0 }, filter)?.entity),
        rays.map((ray) => (ray.hit ? ray.entity : undefined)),
        casts.map((cast) => (cast.hit ? cast.entity : undefined)),
        zone.entities,
      ].map(sorted);
    };
    const all = ["crate", "free", "ghost", "ground"];
    const cases: [PhysicsGroup | PhysicsGroup[] | undefined, string[]][] = [
      [Game.crate, ["crate", "free"]],
      [Kit.ground, ["free", "ground"]],
      [
        [Kit.ground, Game.ghost],
        ["free", "ghost", "ground"],
      ],
      // A group no collider has, though `crate` lists nothing of it and `mate` lists it.
      [Kit.hero, ["free"]],
      [Game.lone, ["free"]],
      // Unlike 2D, `[]` of a 3D query sees every collider.
      [[], all],
      [undefined, all],
    ];
    for (const [groups, expected] of cases) {
      expect(await seen(groups)).toEqual(Array(7).fill(expected));
    }
  });

  it("hero", async () => {
    const Kit = defineCollisions({ floor: [], wall: [], door: [], ghost: [] });
    const Game = defineCollisions({ hero: [Kit.floor, Kit.wall, Kit.door] });
    const world = await openWorld();
    const { physics, engine } = world;
    /** A box 2 m high centred on `(x, 1, z)`, 0.5 m thick on x and `depth` on z. */
    const upright = (kind: "fixed" | "kinematic", x: number, z: number, group: PhysicsGroup) => {
      const id = engine.createEntity();
      physics.createBody(id, { kind, initialPosition: { x, y: 1, z } });
      const shape = { type: "box", halfX: 0.25, halfY: 1, halfZ: 1 } as const;
      physics.addCollider(id, { shape, group });
      return id;
    };
    const place = () => {
      const ground = engine.createEntity();
      physics.createBody(ground, { kind: "fixed", initialPosition: { x: 0, y: -0.5, z: 0 } });
      const shape = { type: "box", halfX: 20, halfY: 0.5, halfZ: 30 } as const;
      physics.addCollider(ground, { shape, group: Kit.floor });
      upright("fixed", 2, 0, Kit.ghost);
      upright("fixed", 5, 0, Kit.wall);
    };
    expect(thrown(place)).toBeUndefined();
    const doors = [upright("kinematic", 2, 8, Kit.ghost), upright("kinematic", 2, 16, Kit.door)];
    await world.advance(1);
    const heroes: { id: EntityId; hero: ReturnType<typeof useCharacterController> }[] = [];
    const spawned = await thrownOr(async () => {
      for (const z of [0, 8, 16]) {
        await world.spawn(() => {
          useTransform3D().setPosition(0, 0.82, z);
          const hero = useCharacterController();
          useCapsuleCollider({ radius: 0.3, height: 1, group: Game.hero });
          heroes.push({ id: useEntityId(), hero });
        });
      }
    });
    expect(spawned.error).toBeUndefined();
    for (let frame = 1; frame <= 120; frame += 1) {
      engine.run(() => {
        heroes.forEach(({ hero }, lane) => hero.move({ x: lane === 0 ? 3 : 0, y: -5, z: 0 }, DT));
        doors.forEach((door, i) => {
          physics.setKinematicPosition(door, { x: 2 - frame / 30, y: 1, z: 8 * (i + 1) });
        });
      });
      await world.advance(1);
    }
    const places = heroes.map(({ id }) => physics.getBodyState(id)?.position);
    const [walker, excluded, included] = places.map((p) => p?.x ?? Number.NaN);
    // Every hero stands on the floor of the kit.
    expect(places.map((p) => Math.abs((p?.y ?? 0) - 0.82) < 0.1)).toEqual([true, true, true]);
    // The walker passed the unlinked wall and stopped at the wall of the kit.
    expect(walker).toBeCloseTo(5 - 0.25 - 0.3 - 0.02, 1);
    expect(Math.abs(excluded ?? Number.NaN)).toBeLessThan(0.01);
    expect(included).toBeLessThan(-2);
  });

  it("sensor, one-way, pieces", async () => {
    const Kit = defineCollisions({ ground: [], ledge: [], coin: [], piece: [] });
    const Game = defineCollisions({
      crate: [Kit.ground, Kit.ledge, Kit.coin, Kit.piece],
      ghost: [],
    });
    const world = await openWorld();
    const group = Kit.piece;
    /** A slab 4 m wide, from 0 to 0.5. */
    const corners = [-2, 2].flatMap((x) =>
      [0, 0.5].flatMap((y) => [-2, 2].flatMap((z) => [x, y, z])),
    );
    const mesh = {
      vertices: new Float32Array([-2, 0.5, -2, 2, 0.5, -2, 2, 0.5, 2, -2, 0.5, 2]),
      indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
    };
    const heights = new Float32Array(4).fill(0.5);
    const halves = [-1, 1].map((offsetX) => {
      return { type: "box" as const, halfX: 1, halfY: 0.25, halfZ: 2, offsetX, offsetY: 0.25 };
    });
    const slab = { w: 4, h: 0.5, d: 4, offsetY: 0.25 };
    const entered: EntityId[] = [];
    const floors: (() => void)[] = [
      () => void useConvexCollider({ vertices: new Float32Array(corners), group }),
      () => void useCompoundCollider({ shapes: halves, group }),
      () => void useMeshCollider({ ...mesh, group }),
      () => void useHeightfieldCollider({ heights, rows: 2, cols: 2, scaleX: 4, scaleZ: 4, group }),
      () => void useBoxCollider({ ...slab, oneWay: true, group: Kit.ledge }),
      () => {
        useStaticBody();
        const coin = useBoxCollider({ ...slab, sensor: true, group: Kit.coin });
        coin.onEnter((other) => void entered.push(other));
      },
    ];
    for (const [index, setup] of floors.entries()) {
      await world.spawn(() => {
        useTransform3D().setPosition(index * 10, 0, 0);
        setup();
      });
    }
    const crates: EntityId[] = [];
    const ghosts: EntityId[] = [];
    const drop = () => {
      world.physics.bulkSpawnStaticBoxes({
        positions: new Float32Array([60, 0.25, 0]),
        halfExtents: new Float32Array([2, 0.25, 2]),
        group,
      });
      for (const x of [0, 10, 20, 30, 40, 50, 60]) {
        crates.push(world.sphere(x - 0.5, 2, Game.crate));
        ghosts.push(world.sphere(x + 0.5, 2, Game.ghost));
      }
      // It goes up through the one-way platform, then lands on it.
      crates.push(world.sphere(41, -2, Game.crate, 10));
    };
    expect(thrown(drop)).toBeUndefined();
    await world.advance(120);
    // Lanes 0 to 4 and the bulk box hold, the sensor of lane 5 lets all through.
    expect(world.rests(crates)).toEqual([true, true, true, true, true, false, true, true]);
    expect(ghosts.map((id) => world.height(id) < -2)).toEqual(Array(7).fill(true));
    expect(entered).toEqual([crates[5]]);
  });

  // Dev only: production reads no stack (`no dev key shipped`, in physics-core)
  it.runIf(__GWEN_DEV__)("hot reload", async () => {
    edit.done = false;
    const { Kit } = await import("./fixtures/collision-groups-kit");
    const before = await load(0);
    const world = await openWorld();
    const place = () => {
      world.floor(0, { group: before.Game.floor });
      world.floor(10, { group: before.Left.ball });
      world.floor(20, { group: before.Left.ball });
      world.floor(30, { group: Kit.ground });
    };
    expect(thrown(place)).toBeUndefined();

    // More runs than a world has bits, edited every other time.
    for (let run = 1; run <= 40; run += 1) {
      edit.done = run % 2 === 1;
      const after = await load(run);
      const fallers = [
        world.box("dynamic", 0, 1, { group: after.Game.crate }),
        world.box("dynamic", 10, 1, { group: after.Left.ball }),
        world.box("dynamic", 20, 1, { group: after.Right.ball }),
        world.box("dynamic", 30, 1, { group: after.Game.crate }),
      ];
      await world.advance(45);
      expect(fallers.map((id) => world.at(id, 0.5))).toEqual([true, true, false, true]);
      for (const id of fallers) {
        world.physics.removeBody(id);
        world.engine.destroyEntity(id);
      }
    }

    let free = 0;
    const take = () => world.box("fixed", free * 2, 50, { group: single(`free${free}`) });
    while (free < 40 && thrown(() => void take()) === undefined) free += 1;
    // `Kit.ground`, `floor`, `crate` and the two `ball`, and no more over the runs.
    expect(free).toBe(27);
  });

  it("every pair", async () => {
    const full: Record<string, string[]> = {};
    for (let index = 0; index < 32; index += 1) full[`g${index}`] = [];
    full["g0"] = ["g31"];
    full["g5"] = ["g5"];
    full["g7"] = ["g8"];
    full["g8"] = ["g7"];
    const alone: Lists[] = [
      { a: [] },
      { bullet: ["bullet"], pickup: [] },
      { player: ["ground"], ground: [] },
      { player: ["ground"], ground: ["player"] },
      { pickup: [], player: ["ground"], ground: [], wall: ["wall"], decor: [] },
      full,
    ];
    for (const lists of alone) {
      const table = defineCollisions(lists);
      const { met, said } = await everyPair(new Map(Object.entries(table)), lists);
      expect(met).toEqual(said);
      await disposeWorlds();
    }

    const Kit = defineCollisions({ hero: ["ground"], ground: [], coin: [] });
    const Game = defineCollisions({
      crate: [Kit.ground, "crate"],
      ghost: [],
      magnet: [Kit.coin, Kit.hero],
    });
    const Mod = defineCollisions({ pet: [Game.ghost], stone: [] });
    const groups = new Map([Kit, Game, Mod].flatMap((table) => Object.entries(table)));
    const mixed = await thrownOr(() =>
      everyPair(groups, {
        hero: ["ground"],
        crate: ["ground", "crate"],
        magnet: ["coin", "hero"],
        pet: ["ghost"],
      }),
    );
    expect(mixed.error).toBeUndefined();
    expect(mixed.value?.met).toEqual(mixed.value?.said);
  });
});

/** What `run` answers, or what it throws. */
async function thrownOr<T>(run: () => Promise<T>): Promise<{ value?: T; error?: unknown }> {
  try {
    return { value: await run() };
  } catch (error) {
    return { error };
  }
}

const ONE = { x: 1, y: 0, z: 0 };
const ZERO = { x: 0, y: 0, z: 0 };
const NAN = { x: Number.NaN, y: 0, z: 0 };
const GOOD = { type: "box", halfX: 1, halfY: 1, halfZ: 1 } as const;
const BAD = { ...GOOD, halfX: -1 };
const TRIANGLE = {
  vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
};
/** A query or a slot with its shape left out, as level data read from JSON can do. */
const noShape = (): Physics3DColliderShape => JSON.parse("{}").shape;

/** The code of an engine error, else the name of the error. */
const nameOf = (error: unknown) =>
  error instanceof Error && !(error instanceof GwenError) ? error.name : codeOf(error);
const failure = (run: () => unknown) => nameOf(thrown(() => void run()));

/** A world with one bit left, and what a new group gets in it: `undefined` when it is accepted. */
async function lastBit() {
  const world = await openWorld();
  expect(thrown(() => fill(world, NAMES.map(single)))).toBeUndefined();
  const next = () => refusal(() => world.box("fixed", 0, 200, { group: single("next") }));
  /** A body with no collider. */
  const body = () => {
    const id = world.engine.createEntity();
    world.physics.createBody(id, { kind: "fixed", initialPosition: { x: 0, y: 300, z: 0 } });
    return id;
  };
  return { ...world, next, body };
}

describe("a refused call takes no bit", () => {
  it("refused addCollider takes no bit", async () => {
    const { physics, body, next } = await lastBit();
    const target = body();
    const add = () => physics.addCollider(target, { shape: BAD, group: single("a") });
    expect([failure(add), next()]).toEqual(["PHYSICS3D:INVALID_COLLIDER", undefined]);
  });

  it("refused addCompoundCollider takes no bit", async () => {
    const { physics, body, next } = await lastBit();
    const target = body();
    const add = () => physics.addCompoundCollider(target, { shapes: [BAD], group: single("a") });
    expect([failure(add), next()]).toEqual(["PHYSICS3D:INVALID_COLLIDER", undefined]);
  });

  it("refused rebuildMeshCollider takes no bit", async () => {
    const { physics, body, next } = await lastBit();
    const target = body();
    physics.addCollider(target, { colliderId: 7, shape: { type: "mesh", ...TRIANGLE } });
    const indices = new Uint32Array([0, 1, 9]);
    const rebuild = () =>
      physics.rebuildMeshCollider(target, 7, TRIANGLE.vertices, indices, { group: single("a") });
    expect([failure(rebuild), next()]).toEqual(["PHYSICS3D:INVALID_SHAPE", undefined]);
  });

  it("refused bulkSpawnStaticBoxes takes no bit", async () => {
    const { physics, next } = await lastBit();
    const spawn = () =>
      physics.bulkSpawnStaticBoxes({
        positions: new Float32Array([Number.NaN, 0, 0]),
        halfExtents: new Float32Array([1, 1, 1]),
        group: single("a"),
      });
    expect([failure(spawn), next()]).toEqual(["PHYSICS3D:INVALID_COLLIDER", undefined]);
  });

  it("refused setGroup takes no bit", async () => {
    const { physics, spawn, next } = await lastBit();
    const made: { setGroup(group: PhysicsGroup): void }[] = [];
    const gone = await spawn(() => {
      useStaticBody();
      made.push(useBoxCollider({ w: 1, h: 1 }));
    });
    physics.removeBody(gone);
    const set = () => made[0]?.setGroup(single("a"));
    expect([failure(set), next()]).toEqual(["PHYSICS3D:COLLIDER_NOT_FOUND", undefined]);
  });

  it("refused createBody takes no bit", async () => {
    const { physics, engine, next } = await lastBit();
    // The first collider is accepted: its bit goes with the body.
    const create = () =>
      physics.createBody(engine.createEntity(), {
        colliders: [{ shape: GOOD, group: single("a") }, { shape: BAD }],
      });
    expect([failure(create), next()]).toEqual(["PHYSICS3D:INVALID_COLLIDER", undefined]);
  });

  it("refused actor build takes no bit", async () => {
    const world = await lastBit();
    const torn = await world
      .spawn(() => {
        useStaticBody();
        useBoxCollider({ w: 1, h: 1, group: single("a") });
        useBoxCollider({ w: Number.NaN, h: 1 });
      })
      .then(() => "spawned", nameOf);
    expect([torn, world.next()]).toEqual(["PHYSICS3D:INVALID_BODY_RECORD", undefined]);

    // On a body of the service, the shapes already in the world keep their bits.
    const served = await lastBit();
    const seen: unknown[] = [];
    await served
      .spawn(() => {
        const me = useEntityId();
        served.physics.createBody(me, { kind: "fixed" });
        useBoxCollider({ w: 1, h: 1, group: single("served") });
        useBoxCollider({ w: Number.NaN, h: 1 });
        // A call of the service that names the actor builds its shapes now.
        seen.push(failure(() => served.physics.hasBody(me)));
        seen.push(served.next(), served.physics.removeCollider(me, 0));
      })
      .catch(() => "the end of the factory adds the same colliders again");
    expect(seen).toEqual(["PHYSICS3D:INVALID_COLLIDER", refused(...NAMES, "served"), true]);
  });

  it("refused castRay takes no bit", async () => {
    const { physics, next } = await lastBit();
    const cast = () => physics.castRay(NAN, ONE, 5, { groups: single("a") });
    expect([failure(cast), next()]).toEqual(["PHYSICS3D:INVALID_QUERY", undefined]);
  });

  it("refused castShape takes no bit", async () => {
    const { physics, next } = await lastBit();
    const cast = () => physics.castShape(ZERO, IDENTITY, ONE, BAD, 5, { groups: single("a") });
    expect([failure(cast), next()]).toEqual(["PHYSICS3D:INVALID_COLLIDER", undefined]);
  });

  it("refused overlapShape takes no bit", async () => {
    const { physics, next } = await lastBit();
    const noForm = () => physics.overlapShape(ZERO, IDENTITY, noShape(), { groups: single("a") });
    // Refused after the shape is read: the result buffer has no size.
    const noRoom = () =>
      physics.overlapShape(ZERO, IDENTITY, GOOD, { maxResults: -1, groups: single("b") });
    expect([failure(noForm), failure(noRoom), next()]).toEqual([
      "TypeError",
      "CORE:INVALID_SHARED_BUFFER",
      undefined,
    ]);
  });

  it("refused projectPoint takes no bit", async () => {
    const { physics, next } = await lastBit();
    const project = () => physics.projectPoint(NAN, { groups: single("a") });
    expect([failure(project), next()]).toEqual(["PHYSICS3D:INVALID_QUERY", undefined]);
  });

  it("refused slot registration takes no bit", async () => {
    const world = await lastBit();
    const { physics, engine } = world;
    const origin = () => ZERO;
    const slot = { shape: noShape(), origin, direction: ONE };
    const cast = () => physics.registerShapeCastSlot({ ...slot, groups: single("a") });
    const overlap = () => physics.registerOverlapSlot({ ...slot, groups: single("b") });
    const refusals = [failure(cast), failure(overlap)];

    // The ray takes the last bit, and keeps it when a later step refuses its origin.
    const from = { x: 0, y: 200, z: 0 };
    const reported: string[] = [];
    engine.errors.on((event) => void reported.push(event.code));
    const ray = () =>
      engine.run(() => useRaycast({ origin: () => from, direction: ONE, groups: single("ray") }));
    expect([...refusals, refusal(ray)]).toEqual(["TypeError", "TypeError", undefined]);
    await world.advance(1);
    from.x = Number.NaN;
    await world.advance(1);
    expect([reported, world.next()]).toEqual([
      ["PHYSICS3D:INVALID_QUERY"],
      refused(...NAMES, "ray"),
    ]);
  });
});
