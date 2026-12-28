/**
 * Groups of several tables live in one world. Real plugin and WASM, gravity -10, 60 Hz. The `dev`
 * and `prod` projects of vitest.wasm.config.ts both run this file. Tables that link by value are
 * made inside each test.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import {
  castRay,
  castShape,
  defineCollisions,
  useBoxCollider,
  useCharacterController,
  useRaycast,
  useStaticBody,
  type Physics2DAPI,
  type PhysicsGroup,
} from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { ColliderOptions } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";
import { edit } from "./fixtures/collision-groups-edit";

const DT = 1 / 60;

afterEach(disposeWorlds);

/** What `make` returns, after the check that it throws nothing. */
function linked<T>(make: () => T): T {
  const made: T[] = [];
  expect(thrown(() => void made.push(make()))).toBeUndefined();
  const [value] = made;
  if (value === undefined) throw new Error("no table");
  return value;
}

/** A table of one group, called `name`. */
function single(name: string): PhysicsGroup {
  const group = defineCollisions({ [name]: [] })[name];
  if (group === undefined) throw new Error(`no group ${name}`);
  return group;
}

async function openWorld(gravityY = -10, maxEntities = 256) {
  const { handle, wasm } = await openEngine(maxEntities);
  const { engine } = handle;
  const gravity = { x: 0, y: gravityY };
  await engine.use(Physics2DPlugin({ maxEntities, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  /** A box one unit high, `2 * hw` wide. */
  const box = (
    kind: "dynamic" | "fixed",
    x: number,
    y: number,
    options: ColliderOptions = {},
    hw = 0.5,
  ) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, kind, x, y, { fixedRotation: true });
    physics.addBoxCollider(id, hw, 0.5, options);
    return id;
  };
  /** A floor whose top is at y = 0. */
  const floor = (x: number, options: ColliderOptions = {}) => box("fixed", x, -0.5, options, 2);
  const remove = (ids: readonly EntityId[]) => {
    for (const id of ids) {
      physics.removeBody(id);
      engine.destroyEntity(id);
    }
  };
  const advance = (frames: number) => handle.advance(frames, DT);
  const y = (id: EntityId) => physics.getPosition(id)?.y ?? Number.NaN;
  const at = (id: EntityId, level: number) => Math.abs(y(id) - level) < 0.1;
  const spawn = async (setup: () => void, x = 0, height = 0) => {
    const def = defineActor(definePrefab([]), () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn({ at: [x, height] }));
  };
  return { engine, wasm, physics, box, floor, remove, advance, y, at, spawn };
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
  const world = await openWorld(0, 2048);
  const names = [undefined, ...groups.keys()];
  const options = (name: string | undefined): ColliderOptions => {
    const group = name === undefined ? undefined : groups.get(name);
    return group === undefined ? {} : { group };
  };
  const started = new Set<EntityId>();
  world.engine.hooks.hook("physics:collision", (contacts) => {
    for (const contact of contacts) {
      if (contact.started) started.add(contact.entityA).add(contact.entityB);
    }
  });
  const pairs = names.flatMap((a, index) => names.slice(index).map((b) => ({ a, b })));
  const placed = pairs.map(({ a, b }, index) => {
    world.box("fixed", index * 4, 0, options(a));
    return { a, b, mover: world.box("dynamic", index * 4, 0.25, options(b)) };
  });
  await world.advance(2);
  const text = ({ a, b }: (typeof pairs)[number]) => `${a ?? "none"}+${b ?? "none"}`;
  return {
    met: placed.filter(({ mover }) => started.has(mover)).map(text),
    said: pairs.filter(({ a, b }) => meets(lists, a, b)).map(text),
  };
}

const load = (run: number): Promise<typeof import("./fixtures/collision-groups-game")> =>
  import(/* @vite-ignore */ `./fixtures/collision-groups-game.ts?t=${run}`);

describe("groups of several tables in one world", () => {
  it("linked crate rests", async () => {
    const Kit = defineCollisions({ hero: ["ground"], ground: [] });
    const world = await openWorld();
    // A floor made before the table of the game exists.
    world.floor(0, { group: Kit.ground });
    await world.advance(10);
    const Game = linked(() => defineCollisions({ crate: [Kit.ground, "crate"] }));
    world.floor(10, { group: Kit.ground });
    const low = world.box("dynamic", 0, 0.6, { group: Game.crate });
    const high = world.box("dynamic", 0, 2, { group: Game.crate });
    const late = world.box("dynamic", 10, 2, { group: Game.crate });
    await world.advance(120);
    expect([world.at(low, 0.5), world.at(high, 1.5), world.at(late, 0.5)]).toEqual([
      true,
      true,
      true,
    ]);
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
    // The tables share the world: none of them is refused.
    expect(thrown(place)).toBeUndefined();
    await world.advance(60);
    const rests = fallers.map((id) => world.at(id, 0.5));
    expect(rests).toEqual([...lanes.map(() => false), ...controls.map(() => true)]);
  });

  it("not membership", async () => {
    const Kit = defineCollisions({ hero: ["ground"], ground: [] });
    const Game = linked(() => defineCollisions({ crate: [Kit.ground] }));
    const world = await openWorld();
    const crate = world.box("fixed", 0, 0, { group: Game.crate });
    const through = world.box("dynamic", 0, 2, { group: Kit.hero });
    world.floor(10, { group: Kit.ground });
    const rests = world.box("dynamic", 10, 2, { group: Game.crate });
    await world.advance(60);
    expect([world.y(through) < -1, world.at(rests, 0.5)]).toEqual([true, true]);
    const seen = (groups: PhysicsGroup) => world.physics.queryRadius(0, 0, 0.25, { groups });
    expect([seen(Kit.ground), seen(Game.crate)]).toEqual([[], [crate]]);
  });

  it("33rd group", async () => {
    const names = Array.from({ length: 31 }, (_, index) => `g${index}`);
    const groups = names.map(single);
    const [first] = groups;
    if (first === undefined) throw new Error("no group");
    /** A world holding the groups after the first `skipped` ones. */
    const filled = async (skipped: number) => {
      const world = await openWorld();
      const fill = () => {
        for (const [index, group] of groups.entries()) {
          if (index >= skipped) world.box("fixed", index * 3, 100, { group });
        }
      };
      expect(thrown(fill)).toBeUndefined();
      const add = (group: PhysicsGroup) => () => world.box("fixed", 0, 200, { group });
      const query = (asked: PhysicsGroup | PhysicsGroup[]) => () =>
        world.physics.queryRadius(0, 0, 0.25, { groups: asked });
      return { world, add, query };
    };
    /** The code of what `run` throws, and the groups its message names. */
    const refusal = (run: () => unknown) => {
      const error = thrown(() => void run());
      if (!(error instanceof GwenError)) return error;
      const [, list] = error.message.match(/groups of a world: ([^.]*)\./) ?? [];
      return { code: error.code, named: list?.split(", ").sort() };
    };
    const refused = (...others: string[]) => ({
      code: "PHYSICS:INVALID_COLLISION_GROUPS",
      named: [...others].sort(),
    });

    // 31 groups in one world, the first of them by the collider of an actor.
    const { world, add, query } = await filled(1);
    const made: { setGroup(group: PhysicsGroup): void }[] = [];
    const actor = await world.spawn(() => {
      useStaticBody();
      made.push(useBoxCollider({ w: 1, h: 1, group: first }));
    });
    await world.advance(1);

    // One bit left. A refused actor build keeps none: an actor whose second collider is one group too
    // many, and an actor whose record WASM refuses.
    const torn = (group: PhysicsGroup, w: number) =>
      world
        .spawn(() => {
          useStaticBody();
          useBoxCollider({ w: 1, h: 1, group: single("a") });
          useBoxCollider({ w, h: 1, group });
        })
        .catch((error: unknown) => error);
    expect(await torn(single("b"), 1)).toHaveProperty("code", "PHYSICS:INVALID_COLLISION_GROUPS");
    expect(await torn(first, Number.NaN)).toHaveProperty("code", "PHYSICS2D:INVALID_BODY_RECORD");
    // One bit still: a group and its link do not fit, nor do two groups of a query, and a query
    // that holds something else gives no bit to its group.
    const Pair = defineCollisions({ p: ["q"], q: [] });
    expect(refusal(add(Pair.p))).toEqual(refused(...names, "p"));
    expect(refusal(query([single("r"), single("s")]))).toEqual(refused(...names, "r"));
    const stray: PhysicsGroup = Object.assign(JSON.parse("{}"), { value: 42 }).value;
    expect(refusal(query([single("t"), stray]))).toEqual({
      code: "PHYSICS:INVALID_COLLISION_GROUPS",
    });
    // No refusal took it. A group that lists itself counts once.
    const Last = defineCollisions({ g31: ["g31"] });
    expect(refusal(add(Last.g31))).toBeUndefined();

    const all = [...names, "g31"];
    const over = single("g32");
    expect(refusal(add(over))).toEqual(refused(...all));
    expect(refusal(add(over))).toEqual(refused(...all));
    expect(refusal(query(single("g33")))).toEqual(refused(...all));
    expect(refusal(() => made[0]?.setGroup(over))).toEqual(refused(...all));
    // The collider keeps its group, and the world still steps.
    await world.advance(1);
    expect(query(first)()).toEqual([actor]);

    // Another world counts apart. A query that names one new group twice takes one bit.
    const other = await filled(0);
    expect(refusal(other.query([over, over]))).toBeUndefined();
    expect(refusal(other.add(single("g34")))).toEqual(refused(...names, "g32"));
  });

  it("refused call takes no bit", async () => {
    const names = Array.from({ length: 31 }, (_, index) => `g${index}`);
    const world = await openWorld();
    const fill = () => {
      for (const [index, name] of names.entries()) {
        world.box("fixed", index * 3, 100, { group: single(name) });
      }
    };
    expect(thrown(fill)).toBeUndefined();
    const made: { setGroup(group: PhysicsGroup): void }[] = [];
    const gone = await world.spawn(
      () => {
        useStaticBody();
        made.push(useBoxCollider({ w: 1, h: 1 }));
      },
      0,
      300,
    );
    world.physics.removeBody(gone);

    // One bit left. Each refused call names a new group: had one taken the bit, the next calls
    // would be refused for their groups.
    const code = (run: () => unknown) => {
      const error = thrown(() => void run());
      return error instanceof GwenError ? error.code : error;
    };
    const ray = { origin: { x: Number.NaN, y: 0 }, direction: { x: 1, y: 0 } };
    const square = { type: "box", w: 1, h: 1 } as const;
    const nan = [
      () => world.physics.queryRadius(Number.NaN, 0, 1, { groups: single("a") }),
      () => world.physics.queryRect(Number.NaN, 0, 1, 1, { groups: single("b") }),
      () => world.physics.pointQuery(Number.NaN, 0, { groups: single("c") }),
      () => castRay(world.physics, { ...ray, groups: single("d") }),
      () => castShape(world.physics, { ...ray, shape: square, groups: single("e") }),
    ];
    expect(nan.map(code)).toEqual(Array(5).fill("PHYSICS2D:INVALID_QUERY"));
    const thin = { ...ray, origin: { x: 0, y: 0 }, shape: { ...square, w: -1 } };
    expect(code(() => castShape(world.physics, { ...thin, groups: single("f") }))).toBe(
      "PHYSICS2D:INVALID_COLLIDER",
    );
    expect(code(() => made[0]?.setGroup(single("h")))).toBe("PHYSICS2D:BODY_NOT_FOUND");

    // A new group still fits. A ray whose setup succeeded keeps it when a later frame is refused.
    const origin = { x: 0, y: 200 };
    const direction = { x: 1, y: 0 };
    const reported: string[] = [];
    world.engine.errors.on((event) => void reported.push(event.code));
    const cast = () =>
      world.engine.run(
        () => void useRaycast({ origin: () => origin, direction, groups: single("ray") }),
      );
    expect(thrown(cast)).toBeUndefined();
    await world.advance(1);
    origin.x = Number.NaN;
    await world.advance(1);
    expect(reported).toEqual(["PHYSICS2D:INVALID_QUERY"]);
    const over = thrown(() => void world.box("fixed", 0, 200, { group: single("over") }));
    expect(over).toBeInstanceOf(GwenError);
    expect(over).toHaveProperty("code", "PHYSICS:INVALID_COLLISION_GROUPS");
    expect(over).toHaveProperty("message", expect.stringContaining("g30, ray."));
  });

  /**
   * A world with one bit left, then `add` on a body the WASM no longer has: it is refused after its
   * group was given bits.
   */
  const refusedAdd = async (add: (physics: Physics2DAPI, id: EntityId) => void) => {
    const world = await openWorld();
    const fill = () => {
      for (let index = 0; index < 31; index += 1) {
        world.box("fixed", index * 3, 100, { group: single(`g${index}`) });
      }
    };
    expect(thrown(fill)).toBeUndefined();
    const gone = world.engine.createEntity();
    world.physics.addRigidBody(gone, "fixed", 0, 0);
    world.wasm.physics_remove_rigid_body(entityIndex(gone));
    const error = thrown(() => add(world.physics, gone));
    expect(error).toHaveProperty("code", "PHYSICS2D:STALE_BODY_HANDLE");
    // The refused call named a new group: had it taken the bit, this one would be refused.
    expect(thrown(() => void world.box("fixed", 0, 200, { group: single("b") }))).toBeUndefined();
  };

  it("a refused addBoxCollider takes no bit", async () => {
    await refusedAdd((physics, id) => physics.addBoxCollider(id, 0.5, 0.5, { group: single("a") }));
  });

  it("a refused addBallCollider takes no bit", async () => {
    await refusedAdd((physics, id) => physics.addBallCollider(id, 0.5, { group: single("a") }));
  });

  it("queries", async () => {
    const Kit = defineCollisions({ hero: [], ground: [] });
    const Game = linked(() =>
      defineCollisions({ crate: [Kit.ground], ghost: [], lone: [], mate: [Kit.hero] }),
    );
    const world = await openWorld();
    const colliders = {
      crate: world.box("fixed", 0, 0, { group: Game.crate }),
      ground: world.box("fixed", 0, 0, { group: Kit.ground }),
      ghost: world.box("fixed", 0, 0, { group: Game.ghost }),
      free: world.box("fixed", 0, 0),
    };
    // A collider with no group meets a group with an empty list, on either side.
    world.floor(10);
    const onFree = [Game.lone, Game.ghost, Kit.hero].map((group, index) =>
      world.box("dynamic", 9 + index * 1.5, 1, { group }),
    );
    world.floor(20, { group: Game.lone });
    const free = world.box("dynamic", 20, 1);
    await world.advance(60);
    expect([...onFree, free].map((id) => world.at(id, 0.5))).toEqual([true, true, true, true]);

    const names = new Map(Object.entries(colliders).map(([name, id]) => [id, name]));
    const seen = (groups?: PhysicsGroup | PhysicsGroup[]) => {
      const options = groups === undefined ? {} : { groups };
      const found = [
        world.physics.queryRadius(0, 0, 0.25, options),
        world.physics.pointQuery(0, 0, options),
      ];
      return found.map((ids) => ids.map((id) => names.get(id)).sort());
    };
    const both = (...expected: string[]) => [[...expected].sort(), [...expected].sort()];
    expect(seen(Game.crate)).toEqual(both("crate", "free"));
    expect(seen(Kit.ground)).toEqual(both("ground", "free"));
    expect(seen([Kit.ground, Game.ghost])).toEqual(both("ground", "ghost", "free"));
    // A group no collider has, though `crate` lists nothing of it and `mate` lists it.
    expect(seen(Kit.hero)).toEqual(both("free"));
    expect(seen([])).toEqual(both());
    expect(seen()).toEqual(both("crate", "ground", "ghost", "free"));
  });

  it("hero, one-way, sensor", async () => {
    const Kit = defineCollisions({ ground: [], ledge: [], coin: [] });
    const Game = linked(() =>
      defineCollisions({ hero: [Kit.ground], ball: [Kit.ledge, Kit.coin], ghost: [] }),
    );
    const world = await openWorld();
    const floor = world.box("fixed", 0, -0.5, { group: Kit.ground }, 6);
    const wall = world.box("fixed", 3, 0.5, { group: Kit.ground });
    let hero: ReturnType<typeof useCharacterController> | undefined;
    const met = new Map<EntityId | undefined, PhysicsGroup | undefined>();
    const id = await world.spawn(
      () => {
        hero = useCharacterController();
        useBoxCollider({ w: 1, h: 1, group: Game.hero });
        hero.onMeet((other, contact) => void met.set(other, contact.otherGroup));
      },
      0,
      1,
    );

    // A one-way platform of the kit: a ball lands on it, another goes up through it.
    world.floor(20, { group: Kit.ledge, oneWay: true });
    const falls = world.box("dynamic", 19, 2, { group: Game.ball });
    const rises = world.box("dynamic", 21, -3, { group: Game.ball });
    world.physics.setLinearVelocity(rises, 0, 10);
    const passes = world.box("dynamic", 20, 2, { group: Game.ghost });

    const entered: EntityId[] = [];
    await world.spawn(() => {
      useStaticBody();
      const coin = useBoxCollider({ w: 4, h: 1, sensor: true, group: Kit.coin });
      coin.onEnter((other) => void entered.push(other));
    }, 40);
    const ball = world.box("dynamic", 39, 2, { group: Game.ball });
    world.box("dynamic", 41, 2, { group: Game.ghost });

    for (let frame = 0; frame < 120; frame += 1) {
      world.engine.run(() => hero?.move({ x: 3, y: -5 }, DT));
      await world.advance(1);
    }
    const x = world.physics.getPosition(id)?.x ?? Number.NaN;
    expect([world.y(id) > 0.4 && world.y(id) < 0.7, x > 1.5 && x < 2.1]).toEqual([true, true]);
    expect(met).toEqual(
      new Map([
        [floor, Kit.ground],
        [wall, Kit.ground],
      ]),
    );
    expect([world.at(falls, 0.5), world.at(rises, 0.5), world.y(passes) < -2]).toEqual([
      true,
      true,
      true,
    ]);
    // A sensor: the ball entered it and fell through.
    expect([entered, world.y(ball) < -2]).toEqual([[ball], true]);
  });

  // Dev only: production reads no stack (`no dev key shipped`, in physics-core)
  it.runIf(__GWEN_DEV__)("hot reload", async () => {
    edit.done = false;
    const { Kit } = await import("./fixtures/collision-groups-kit");
    const first = await load(0).catch((error: unknown) => error);
    expect(first).toHaveProperty("Game");
    const before = await load(0);
    const world = await openWorld();
    world.floor(0, { group: before.Game.floor });
    world.floor(10, { group: before.Left.ball });
    world.floor(20, { group: before.Left.ball });
    world.floor(30, { group: Kit.ground });

    /** What rests of the bodies of the run `after`, on the floors of the first run. */
    const holds = async (after: typeof before) => {
      const fallers = [
        world.box("dynamic", 0, 1, { group: after.Game.crate }),
        world.box("dynamic", 10, 1, { group: after.Left.ball }),
        world.box("dynamic", 20, 1, { group: after.Right.ball }),
        world.box("dynamic", 30, 1, { group: after.Game.crate }),
      ];
      await world.advance(60);
      const rests = fallers.map((id) => world.at(id, 0.5));
      world.remove(fallers);
      return rests;
    };
    // More runs than a world has bits, edited every other time.
    for (let run = 1; run <= 40; run += 1) {
      edit.done = run % 2 === 1;
      expect(await holds(await load(run))).toEqual([true, true, false, true]);
    }

    let free = 0;
    const take = () => world.box("fixed", free * 2, 50, { group: single(`free${free}`) });
    while (free < 40 && thrown(() => void take()) === undefined) free += 1;
    // `Kit.ground`, `floor`, `crate` and the two `ball`, and no more over the runs.
    expect(free).toBe(27);

    // With no file in the stack, or no way to read it, the object is the key: nothing throws.
    edit.done = false;
    const { stackTraceLimit, captureStackTrace } = Error;
    let run = 100;
    for (const blind of [{ stackTraceLimit: 0 }, { captureStackTrace: undefined }]) {
      let bare: typeof before;
      let again: typeof before;
      Object.assign(Error, blind);
      try {
        bare = await load(run++);
        again = await load(run++);
      } finally {
        Object.assign(Error, { stackTraceLimit, captureStackTrace });
      }
      const other = await openWorld();
      other.floor(0, { group: bare.Game.floor });
      other.floor(10, { group: bare.Left.ball });
      other.floor(20, { group: bare.Left.ball });
      const fallers = [
        other.box("dynamic", 0, 1, { group: bare.Game.crate }),
        other.box("dynamic", 1, 1, { group: again.Game.crate }),
        other.box("dynamic", 10, 1, { group: bare.Right.ball }),
        other.box("dynamic", 20, 1, { group: again.Left.ball }),
      ];
      await other.advance(60);
      expect(fallers.map((id) => other.at(id, 0.5))).toEqual([true, false, false, false]);
    }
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
    const Game = linked(() =>
      defineCollisions({ crate: [Kit.ground, "crate"], ghost: [], magnet: [Kit.coin, Kit.hero] }),
    );
    const Mod = linked(() => defineCollisions({ pet: [Game.ghost], stone: [] }));
    const groups = new Map([Kit, Game, Mod].flatMap((table) => Object.entries(table)));
    const { met, said } = await everyPair(groups, {
      hero: ["ground"],
      crate: ["ground", "crate"],
      magnet: ["coin", "hero"],
      pet: ["ghost"],
    });
    expect(met).toEqual(said);
  });
});
