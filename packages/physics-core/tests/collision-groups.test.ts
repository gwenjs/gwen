/**
 * defineCollisions builds the groups of a table and what each one lists.
 */

import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { listed } from "../src/collision-groups.js";
import * as api from "../src/index.js";

/** The bits of a collider with no group. */
const NO_GROUP = [0xffffffff, 0xffffffff] as const;

type Bits = readonly [membership: number, filter: number];

/** The rule of the solver: one side of the pair accepts the other. */
function touches(a: Bits, b: Bits): boolean {
  return (a[0] & b[1]) !== 0 || (b[0] & a[1]) !== 0;
}

/** Each group of `groups` with the bits one world gives it. */
function inAWorld(groups: readonly api.PhysicsGroup[]) {
  const world = new api.WorldGroups();
  const owner = { log: { warn: () => {} } };
  return groups.map((group) => ({ name: group.name, bits: world.bitsOf({ group }, owner) }));
}

/** The names each group of a table lists. */
function links(table: Readonly<Record<string, api.PhysicsGroup>>) {
  return Object.fromEntries(
    Object.values(table).map((group) => [group.name, group[listed].map(({ name }) => name)]),
  );
}

/** Builds the table, after the check that the function exists. */
function define(table: Record<string, readonly string[]>) {
  expect(typeof api.defineCollisions).toBe("function");
  return api.defineCollisions(table);
}

/** Every pair of groups that touch, a group with itself included. */
function linkedPairs(table: Record<string, readonly string[]>): string[] {
  const groups = inAWorld(Object.values(define(table)));
  return groups.flatMap((a, index) =>
    groups
      .slice(index)
      .filter((b) => touches(a.bits, b.bits))
      .map((b) => `${a.name}+${b.name}`),
  );
}

/** `count` groups with no link, named `g0`, `g1`, … */
function unlinked(count: number): Record<string, readonly string[]> {
  return Object.fromEntries(Array.from({ length: count }, (_, index) => [`g${index}`, []]));
}

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The error of a refused table, after the checks on its class and code. */
function refusal(table: Record<string, readonly string[]>): string {
  expect(typeof api.defineCollisions).toBe("function");
  const error = thrownBy(() => api.defineCollisions(table));
  expect(error).toBeInstanceOf(GwenError);
  expect(error).toMatchObject({ code: "PHYSICS:INVALID_COLLISION_GROUPS" });
  return error instanceof Error ? error.message : "";
}

describe("defineCollisions", () => {
  it("one side of the table links both groups", () => {
    const oneSide = {
      player: ["ground", "enemy"],
      enemy: ["player"],
      bullet: ["enemy"],
      ground: [],
    };
    const groups = define(oneSide);
    expect(links(groups)).toEqual(oneSide);
    for (const group of Object.values(groups)) {
      expect(Object.isFrozen(group)).toBe(true);
    }
    const bothSides = {
      player: ["ground", "enemy"],
      enemy: ["player", "bullet"],
      bullet: ["enemy"],
      ground: ["player"],
    };
    const pairs = ["player+enemy", "player+ground", "enemy+bullet"];
    expect([linkedPairs(oneSide), linkedPairs(bothSides)]).toEqual([pairs, pairs]);
  });

  it("a group that is not listed is not linked", () => {
    expect(linkedPairs({ player: ["ground"], ground: [], ghost: ["ghost"], pickup: [] })).toEqual([
      "player+ground",
      "ghost+ghost",
    ]);
  });

  it("a group linked to nothing still matches a collider with no group", () => {
    const table = unlinked(32);
    expect(linkedPairs(table)).toEqual([]);
    const groups = inAWorld(Object.values(define(table)));
    expect(groups.filter(({ bits }) => touches(bits, NO_GROUP))).toHaveLength(32);

    const mixed = { pickup: [], player: ["ground"], ground: [], wall: ["wall"], decor: [] };
    expect(linkedPairs(mixed)).toEqual(["player+ground", "wall+wall"]);
    const meetNone = inAWorld(Object.values(define(mixed))).filter((g) =>
      touches(g.bits, NO_GROUP),
    );
    expect(meetNone).toHaveLength(5);
  });

  it("33 groups throw INVALID_COLLISION_GROUPS, 32 work", () => {
    expect(refusal(unlinked(33))).toContain("33");
    expect(Object.keys(define(unlinked(0)))).toEqual([]);
    expect(Object.keys(define(unlinked(1)))).toEqual(["g0"]);
    expect(Object.keys(define(unlinked(32)))).toHaveLength(32);

    const full = define({ ...unlinked(32), g0: ["g31"] });
    expect(full["g0"]?.[listed]).toEqual([full["g31"]]);
    expect(full["g31"]?.[listed]).toEqual([]);
  });

  it("an unknown linked name throws", () => {
    const misspelt = refusal({ player: ["groud"], ground: [] });
    expect(misspelt).toContain('"groud"');
    expect(misspelt).toContain('"player", "ground"');
    for (const inherited of ["constructor", "toString"]) {
      expect(refusal({ player: [inherited] })).toContain(`"${inherited}"`);
    }

    const declared = define({ constructor: ["toString"], toString: [] });
    expect(Object.keys(declared)).toEqual(["constructor", "toString"]);
    expect(links(declared)).toEqual({ constructor: ["toString"], toString: [] });
  });

  it("non-group link", () => {
    /** `value` as plain JS passes it: the types refuse it, an untyped call does not. */
    const untyped = (value: unknown): string => Object.assign(JSON.parse("{}"), { value }).value;
    const Kit = api.defineCollisions({ ground: [] });
    const link = (value: unknown) =>
      thrownBy(() => api.defineCollisions({ crate: [untyped(value)] }));

    const made: api.PhysicsGroup[] = [];
    const foreign = thrownBy(() =>
      made.push(api.defineCollisions({ crate: [untyped(Kit.ground)] }).crate),
    );
    expect(foreign).toBeUndefined();
    // The crate touches the bit a world gives to the ground of the kit.
    const world = new api.WorldGroups();
    const [, filter] = world.bitsOf({ group: made[0] }, { log: { warn: () => {} } });
    expect(filter).toBe(world.queryBits(Kit.ground, 0));
    expect(filter).not.toBe(0);

    for (const value of [42, null, undefined, {}, { name: "ground" }, "ground"]) {
      expect(link(value), String(value)).toMatchObject({
        code: "PHYSICS:INVALID_COLLISION_GROUPS",
      });
    }
  });

  it("no one table class", () => {
    expect(api).not.toHaveProperty("CollisionBits");
    // A group keeps no mask and no text of its table: its bits are those of a world.
    const { player } = api.defineCollisions({ player: ["ground"], ground: [] });
    const kept = Object.getOwnPropertySymbols(player).map((symbol) => symbol.description);
    const dev = __GWEN_DEV__ ? ["gwen.physicsDevKey"] : [];
    expect(kept.sort()).toEqual([...dev, "gwen.physicsLinks"]);
  });

  it("group has name only", () => {
    const { player } = api.defineCollisions({ player: ["ground"], ground: [] });
    expect(Object.keys(player)).toEqual(["name"]);
    expect(["membership" in player, "filter" in player]).toEqual([false, false]);
    expect(Object.isFrozen(player)).toBe(true);
  });
});

describe("linkGroups", () => {
  /** A table of one group, called `name`. */
  function single(name: string): api.PhysicsGroup {
    const group = define({ [name]: [] })[name];
    if (group === undefined) return expect.fail(`no group ${name}`);
    return group;
  }

  it("linkGroups writes both groups once", () => {
    expect(typeof api.linkGroups).toBe("function");
    const hero = single("hero");
    const enemy = single("enemy");
    const solo = single("solo");
    api.linkGroups(hero, enemy);
    api.linkGroups(hero, enemy);
    api.linkGroups(enemy, hero);
    api.linkGroups(solo, solo);
    api.linkGroups(solo, solo);
    const names = (group: api.PhysicsGroup) => group[listed].map(({ name }) => name);
    expect([hero, enemy, solo].map(names)).toEqual([["enemy"], ["hero"], ["solo"]]);
    expect([hero, enemy, solo].map((group) => Object.isFrozen(group))).toEqual([true, true, true]);
  });

  it("linkGroups refuses a value that is not a group", () => {
    expect(typeof api.linkGroups).toBe("function");
    const hero = single("hero");
    // What plain JS can give.
    const strays: api.PhysicsGroup[] = ['"enemy"', '{"name":"enemy"}', "null", "7"].map((text) =>
      JSON.parse(text),
    );
    for (const stray of strays) {
      for (const run of [() => api.linkGroups(hero, stray), () => api.linkGroups(stray, hero)]) {
        const error = thrownBy(run);
        expect(error).toBeInstanceOf(GwenError);
        expect(error).toMatchObject({
          code: "PHYSICS:INVALID_COLLISION_GROUPS",
          composable: "linkGroups",
          message: expect.stringContaining("is not a group"),
          hint: __GWEN_DEV__ ? "Use a group of `defineCollisions`." : undefined,
        });
      }
    }
    expect(hero[listed]).toEqual([]);
  });
});
