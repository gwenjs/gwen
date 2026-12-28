/**
 * defineCollisions builds the bit masks of a table of groups.
 */

import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { listed, masks } from "../src/collision-groups.js";
import * as api from "../src/index.js";

/** The masks of a collider with no group. */
const NO_GROUP = { membership: 0xffffffff, filter: 0xffffffff };

interface Masks {
  readonly membership: number;
  readonly filter: number;
}

/** The masks of a group inside its own table. */
function masksOf(group: api.PhysicsGroup): Masks {
  const [membership, filter] = group[masks];
  return { membership, filter };
}

/** The rule of the solver: both sides of the pair accept the other. */
function touches(a: Masks, b: Masks): boolean {
  return (a.membership & b.filter) !== 0 && (b.membership & a.filter) !== 0;
}

/** Builds the table, after the check that the function exists. */
function define(table: Record<string, readonly string[]>) {
  expect(typeof api.defineCollisions).toBe("function");
  return api.defineCollisions(table);
}

/** Every pair of groups that touch, a group with itself included. */
function linkedPairs(table: Record<string, readonly string[]>): string[] {
  const groups = Object.values(define(table));
  return groups.flatMap((a, index) =>
    groups
      .slice(index)
      .filter((b) => touches(masksOf(a), masksOf(b)))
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
    const groups = define({
      player: ["ground", "enemy"],
      enemy: ["player"],
      bullet: ["enemy"],
      ground: [],
    });
    const expected = {
      player: { membership: 1, filter: 2 | 8 },
      enemy: { membership: 2, filter: 1 | 4 },
      bullet: { membership: 4, filter: 2 },
      ground: { membership: 8, filter: 1 },
    };
    const all = (table: typeof groups) =>
      Object.fromEntries(Object.values(table).map((group) => [group.name, masksOf(group)]));
    expect(all(groups)).toEqual(expected);
    for (const group of Object.values(groups)) {
      expect(Object.isFrozen(group)).toBe(true);
    }
    const bothSides = define({
      player: ["ground", "enemy"],
      enemy: ["player", "bullet"],
      bullet: ["enemy"],
      ground: ["player"],
    });
    expect(all(bothSides)).toEqual(expected);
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
    const groups = Object.values(define(table));
    expect(groups.filter((group) => touches(masksOf(group), NO_GROUP))).toHaveLength(32);
    expect(groups.map((group) => masksOf(group).filter)).toEqual(
      groups.map((_, index) => (1 << ((index + 1) % 32)) >>> 0),
    );

    const mixed = { pickup: [], player: ["ground"], ground: [], wall: ["wall"], decor: [] };
    expect(linkedPairs(mixed)).toEqual(["player+ground", "wall+wall"]);
    const meetNone = Object.values(define(mixed)).filter((g) => touches(masksOf(g), NO_GROUP));
    expect(meetNone).toHaveLength(5);
  });

  it("33 groups throw INVALID_COLLISION_GROUPS, 32 work", () => {
    expect(refusal(unlinked(33))).toContain("33");
    expect(Object.keys(define(unlinked(0)))).toEqual([]);
    expect(Object.keys(define(unlinked(1)))).toEqual(["g0"]);
    expect(Object.keys(define(unlinked(32)))).toHaveLength(32);

    const full = define({ ...unlinked(32), g0: ["g31"] });
    expect(full["g31"]?.[masks]).toEqual([0x80000000, 1]);
    expect(full["g0"]?.[masks][1]).toBe(0x80000000);
    expect(define(unlinked(32))["g30"]?.[masks][1]).toBe(0x80000000);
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
    expect(Object.values(declared).map((group) => [...group[masks]])).toEqual([
      [1, 2],
      [2, 1],
    ]);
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
    const before = [hero, enemy, solo].map(masksOf);
    api.linkGroups(hero, enemy);
    api.linkGroups(hero, enemy);
    api.linkGroups(enemy, hero);
    api.linkGroups(solo, solo);
    api.linkGroups(solo, solo);
    const links = (group: api.PhysicsGroup) => group[listed].map(({ name }) => name);
    expect([hero, enemy, solo].map(links)).toEqual([["enemy"], ["hero"], ["solo"]]);
    expect([hero, enemy, solo].map(masksOf)).toEqual(before);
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
