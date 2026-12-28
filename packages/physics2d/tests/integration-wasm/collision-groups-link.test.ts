/**
 * `linkGroups` links two tables that do not know each other. Real plugin and WASM, gravity -10,
 * 60 Hz. The `dev` and `prod` projects of vitest.wasm.config.ts both run this file. A link stays on
 * its groups, so each test makes its own tables.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { GwenError, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import {
  defineCollisions,
  linkGroups,
  useBoxCollider,
  useDynamicBody,
  useStaticBody,
  type PhysicsGroup,
} from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

afterEach(disposeWorlds);

/** A floor group and a group to drop on it. */
type Lane = readonly [floor: PhysicsGroup, faller: PhysicsGroup];

/** Two tables that do not know each other. */
function tables() {
  return {
    A: defineCollisions({ hero: ["ground"], ground: [] }),
    B: defineCollisions({ enemy: ["wall"], wall: [] }),
  };
}

/** A table of one group, called `name`. */
function single(name: string): PhysicsGroup {
  const group = defineCollisions({ [name]: [] })[name];
  if (group === undefined) throw new Error(`no group ${name}`);
  return group;
}

async function openWorld() {
  const { handle } = await openEngine();
  const { engine } = handle;
  const gravity = { x: 0, y: -10 };
  await engine.use(Physics2DPlugin({ maxEntities: 256, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  let placed = 0;
  /** A free place along x, away from the others. */
  const place = () => placed++ * 6;
  /** A box one unit high, `2 * hw` wide. */
  const box = (kind: "dynamic" | "fixed", x: number, y: number, group: PhysicsGroup, hw = 0.5) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, kind, x, y, { fixedRotation: true });
    physics.addBoxCollider(id, hw, 0.5, { group });
    return id;
  };
  /** A floor whose top is at y = 0. */
  const floor = (x: number, group: PhysicsGroup) => box("fixed", x, -0.5, group, 2);
  /** A body one unit above the floor at `x`. */
  const drop = (x: number, group: PhysicsGroup) => box("dynamic", x, 1, group);
  const lane = ([under, over]: Lane) => {
    const x = place();
    floor(x, under);
    return drop(x, over);
  };
  /** An actor with one box collider of `group`, its body at `y`. */
  const actor = async (kind: "dynamic" | "fixed", x: number, y: number, group: PhysicsGroup) => {
    const made: { setGroup(group: PhysicsGroup): void }[] = [];
    const def = defineActor(definePrefab([]), () => {
      if (kind === "fixed") useStaticBody();
      else useDynamicBody({ fixedRotation: true });
      made.push(useBoxCollider({ w: kind === "fixed" ? 4 : 1, h: 1, group }));
      return {};
    });
    await engine.use(def._plugin);
    const id = engine.run(() => useActor(def).spawn({ at: [x, y] }));
    const [collider] = made;
    if (collider === undefined) throw new Error("no collider");
    return { id, collider };
  };
  const advance = () => handle.advance(60, 1 / 60);
  /** `true` when the body rests on a floor. */
  const rests = (id: EntityId) => Math.abs((physics.getPosition(id)?.y ?? Number.NaN) - 0.5) < 0.1;
  return { engine, physics, place, box, floor, drop, lane, actor, advance, rests };
}

describe("two tables linked by the game", () => {
  it("linked foreign groups meet in either order", async () => {
    expect(typeof linkGroups).toBe("function");
    const { A, B } = tables();
    const crossed: Lane[] = [
      [A.hero, B.enemy],
      [B.enemy, A.hero],
    ];
    const others: Lane[] = [
      [A.ground, A.hero],
      [B.wall, B.enemy],
      [B.wall, A.hero],
      [A.ground, B.enemy],
      [B.wall, A.ground],
      [A.ground, B.wall],
    ];
    const unchanged = [true, true, false, false, false, false];

    const before = await openWorld();
    const apart = [...crossed, ...others].map(before.lane);
    await before.advance();
    expect(apart.map(before.rests)).toEqual([false, false, ...unchanged]);

    linkGroups(A.hero, B.enemy);
    const after = await openWorld();
    const linked = [...crossed, ...others].map(after.lane);
    await after.advance();
    expect(linked.map(after.rests)).toEqual([true, true, ...unchanged]);
  });

  it("a link made between two bodies holds", async () => {
    expect(typeof linkGroups).toBe("function");
    const world = await openWorld();
    const heroFirst = tables();
    const enemyFirst = tables();
    const cases = [
      { first: heroFirst.A.hero, second: heroFirst.B.enemy, ...heroFirst },
      { first: enemyFirst.B.enemy, second: enemyFirst.A.hero, ...enemyFirst },
    ];
    const fallers = cases.map(({ first, second, A, B }) => {
      const x = world.place();
      world.floor(x, first);
      linkGroups(A.hero, B.enemy);
      return world.drop(x, second);
    });
    await world.advance();
    expect(fallers.map(world.rests)).toEqual([true, true]);
  });

  it("setGroup refreshes a collider made before the link", async () => {
    expect(typeof linkGroups).toBe("function");
    const { A, B } = tables();
    const world = await openWorld();
    /** A static hero and a falling enemy, both made before the link. */
    const pair = async () => {
      const x = world.place();
      const floor = await world.actor("fixed", x, -0.5, A.hero);
      const faller = await world.actor("dynamic", x, 4, B.enemy);
      return { floor, faller };
    };
    const kept = await pair();
    const floorSet = await pair();
    const fallerSet = await pair();
    linkGroups(A.hero, B.enemy);
    floorSet.floor.collider.setGroup(A.hero);
    fallerSet.faller.collider.setGroup(B.enemy);
    await world.advance();
    await world.advance();
    const ids = [kept, floorSet, fallerSet].map(({ faller }) => faller.id);
    expect(ids.map(world.rests)).toEqual([false, true, true]);
  });

  it("links count in the 32 groups of a world", async () => {
    expect(typeof linkGroups).toBe("function");
    const names = Array.from({ length: 31 }, (_, index) => `g${index}`);
    const groups = names.map(single);
    const [first] = groups;
    if (first === undefined) throw new Error("no group");
    const world = await openWorld();
    for (const group of groups) world.floor(world.place(), group);
    linkGroups(first, single("x"));
    linkGroups(first, single("y"));
    /** The code of what a collider of `group` throws, and `undefined` when it is made. */
    const added = (group: PhysicsGroup) => {
      const error = thrown(() => void world.floor(world.place(), group));
      return error instanceof GwenError ? error.code : error;
    };
    // One bit left: `first` needs two more, for `x` and `y`. Refused, it takes none.
    expect(added(first)).toBe("PHYSICS:INVALID_COLLISION_GROUPS");
    expect(added(single("z"))).toBeUndefined();
    expect(added(single("w"))).toBe("PHYSICS:INVALID_COLLISION_GROUPS");
  });
});
