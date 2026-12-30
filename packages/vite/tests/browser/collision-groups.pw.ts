/**
 * The table of a game mixed with the table of a kit, in a browser: on the dev server, in a
 * production build and after an edit of the table. y grows down, a floor is 20 units high.
 */
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import {
  arrived,
  close,
  drop,
  dropPairs,
  fallen,
  linkFile,
  noCall,
  open,
} from "./collision-groups-support";
import { countLoads, loads, type AppOptions } from "./support";

const FLOOR_KIT = fileURLToPath(new URL("fixtures/collision-floor-kit", import.meta.url));
const BALL_KIT = fileURLToPath(new URL("fixtures/collision-ball-kit", import.meta.url));
const LINK_KIT = fileURLToPath(new URL("fixtures/collision-link-kit", import.meta.url));

/** The game with a table of its own, mixed with the one of the floor kit, and its crate. */
const CRATE_GAME: AppOptions = {
  modules: ["@gwenjs/physics2d"],
  packages: [{ name: "fixture-floor-kit", from: FLOOR_KIT }],
  files: {
    "src/groups.ts": `
import { defineCollisions } from "@gwenjs/physics2d";
import { Kit } from "fixture-floor-kit";

export const Game = defineCollisions({ crate: [Kit.ground, "crate"] });
`,
    "src/systems/Crates.ts": `
import { useEngine } from "@gwenjs/core";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { Game } from "../groups";

export const Crates = defineSystem("Crates", () => {
  const engine = useEngine();
  const physics = engine.inject("physics2d");
  // On the page: an edit of the table runs this module again, the crates and the steps stay.
  const crates = (globalThis.__crates ??= []);
  onUpdate(() => {
    globalThis.__steps = (globalThis.__steps ?? 0) + 1;
  });
  globalThis.__groups = {
    table: Object.keys(Game),
    steps: () => globalThis.__steps ?? 0,
    heights: () => crates.map((id) => physics.getPosition(id)?.y),
    drop(y) {
      const id = engine.createEntity();
      physics.addRigidBody(id, "dynamic", 0, y);
      physics.addBoxCollider(id, 10, 10, { group: Game.crate });
      crates.push(id);
    },
  };
});
`,
    "src/scenes/main.ts": `
import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { Floor } from "fixture-floor-kit";
import { Crates } from "../systems/Crates";

export const Main = defineScene("main", () => {
  const floor = useActor(Floor);
  useSystem(Crates());
  onEnter(() => void floor.spawn({ at: [0, 0] }));
});
`,
  },
};

/**
 * The floor of kit B above the floor of kit A. The ball of A falls on the floor of B first; the
 * ball of B falls beside it, on the same floor.
 */
const BALL_GAME: AppOptions = {
  modules: ["@gwenjs/physics2d"],
  packages: [
    { name: "fixture-ball-kit-a", from: BALL_KIT },
    { name: "fixture-ball-kit-b", from: BALL_KIT },
  ],
  files: {
    "src/scenes/main.ts": `
import { useEngine } from "@gwenjs/core";
import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { Ball as BallA, Floor as FloorA } from "fixture-ball-kit-a";
import { Ball as BallB, Floor as FloorB } from "fixture-ball-kit-b";

let steps = 0;
const Steps = defineSystem("Steps", () => {
  onUpdate(() => {
    steps += 1;
  });
});

export const Main = defineScene("main", () => {
  const engine = useEngine();
  const floorA = useActor(FloorA);
  const floorB = useActor(FloorB);
  const ballA = useActor(BallA);
  const ballB = useActor(BallB);
  useSystem(Steps());
  onEnter(() => {
    floorB.spawn({ at: [0, 0] });
    floorA.spawn({ at: [0, 100] });
    const balls = [ballA.spawn({ at: [0, -100] }), ballB.spawn({ at: [100, -100] })];
    const physics = engine.inject("physics2d");
    globalThis.__groups = {
      steps: () => steps,
      heights: () => balls.map((id) => physics.getPosition(id)?.y),
    };
  });
});
`,
  },
};

const links = (version: string, ...pairs: string[]) =>
  linkFile("physics2d", "fixture-link-kit", version, ...pairs);

/**
 * A game with two link files that a system imports. `pairs` is the code of a list of
 * `[group of a falling body, group of its floor]`.
 */
const linkGame = (pairs: string, one: string, two = noCall("two")): AppOptions => ({
  modules: ["@gwenjs/physics2d"],
  packages: [
    { name: "fixture-link-kit-a", from: LINK_KIT },
    { name: "fixture-link-kit-b", from: LINK_KIT },
  ],
  files: {
    "src/links/one.ts": one,
    "src/links/two.ts": two,
    "src/systems/Pairs.ts": `
import { useEngine } from "@gwenjs/core";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { Kit as A } from "fixture-link-kit-a";
import { Kit as B } from "fixture-link-kit-b";
import { version as one } from "../links/one";
import { version as two } from "../links/two";

export const Pairs = defineSystem("Pairs", () => {
  const engine = useEngine();
  const physics = engine.inject("physics2d");
  const bodies = (globalThis.__bodies ??= []);
  onUpdate(() => {
    globalThis.__steps = (globalThis.__steps ?? 0) + 1;
  });
  globalThis.__groups = {
    versions: [one, two],
    steps: () => globalThis.__steps ?? 0,
    heights: () => bodies.map((id) => physics.getPosition(id)?.y),
    // A floor and a body of each pair, both made now, in a place no other pair uses.
    dropPairs(column) {
      ${pairs}.forEach(([falling, floor], row) => {
        const x = column * 1000 + row * 500;
        const ground = engine.createEntity();
        physics.addRigidBody(ground, "fixed", x, 0);
        physics.addBoxCollider(ground, 100, 10, { group: floor });
        const id = engine.createEntity();
        physics.addRigidBody(id, "dynamic", x, -100);
        physics.addBoxCollider(id, 10, 10, { group: falling });
        bodies.push(id);
      });
    },
  };
});
`,
    "src/scenes/main.ts": `
import { defineScene, useSystem } from "@gwenjs/core/scene";
import { Pairs } from "../systems/Pairs";

export const Main = defineScene("main", () => {
  useSystem(Pairs());
});
`,
  },
});

test.afterEach(() => close());

/** Within 0.5 of `y`. */
const at = (y: number) => expect.closeTo(y, 0);

/** Where a crate starts, above the floor. */
const DROP_Y = -100;

/** At rest on a floor whose centre is at 0: its top is -10, the half crate is 10. */
const ON_THE_FLOOR = -20;

/** What each body did: it is under its floor, it is at rest on it, or its y. */
const seen = (heights: number[]) =>
  heights.map((y) => (y > 0 ? "passes" : Math.abs(y - ON_THE_FLOOR) < 0.5 ? "rests" : y));

test("the crate rests on the floor of a kit on the dev server", async ({ page }) => {
  await open(page, CRATE_GAME);
  await drop(page, DROP_Y);

  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);
});

test("the crate rests on the floor of a kit in a production build", async ({ page }) => {
  await open(page, { ...CRATE_GAME, built: true });
  await drop(page, DROP_Y);

  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);
});

test("a crate made after an edit of the table rests on the crate made before", async ({ page }) => {
  await countLoads(page);
  const opened = await open(page, CRATE_GAME);
  await drop(page, DROP_Y);
  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);

  opened.edit("src/groups.ts", (text) => text.replace('"crate"] }', '"crate"], coin: [] }'));
  await page.waitForFunction(() => globalThis.__groups?.table?.includes("coin"));
  await drop(page, DROP_Y);

  // One crate height, 20, above the crate made before: the two still meet.
  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR), at(ON_THE_FLOOR - 20)]);
  expect(await loads(page)).toBe(1);
});

test("two pre-bundled kits with the same table text never meet", async ({ page }) => {
  const kits = new Set<string>();
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.includes("fixture-ball-kit")) kits.add(pathname);
  });
  await open(page, BALL_GAME);

  // The ball of A goes through the floor of B (centre 0) and rests on the floor of A, centre 100.
  // The ball of B rests on the floor of B: that floor is solid.
  expect(await fallen(page)).toEqual([at(80), at(ON_THE_FLOOR)]);
  expect([...kits].sort()).toEqual([
    "/node_modules/.vite/deps/fixture-ball-kit-a.js",
    "/node_modules/.vite/deps/fixture-ball-kit-b.js",
  ]);
});

test("an edit that removes a linkGroups call lets a body made later through", async ({ page }) => {
  await countLoads(page);
  const opened = await open(page, linkGame("[[A.hero, B.foe]]", links("v1", "A.hero, B.foe")));
  await dropPairs(page, 0);
  expect(seen(await fallen(page))).toEqual(["rests"]);

  opened.edit("src/links/one.ts", () => noCall("v2"));
  await arrived(page, "v2");
  await dropPairs(page, 1);

  // The body made before stays on its old floor, the one made now goes through its own.
  expect(seen(await fallen(page))).toEqual(["rests", "passes"]);
  expect(await loads(page)).toBe(1);
});

test("a call still in the file keeps its link when another one leaves", async ({ page }) => {
  await countLoads(page);
  const pairs = "[[A.hero, B.foe], [A.rock, B.coin]]";
  const opened = await open(page, linkGame(pairs, links("v1", "A.hero, B.foe", "A.rock, B.coin")));
  await dropPairs(page, 0);
  expect(seen(await fallen(page))).toEqual(["rests", "rests"]);

  opened.edit("src/links/one.ts", () => links("v2", "A.rock, B.coin"));
  await arrived(page, "v2");
  await dropPairs(page, 1);

  expect(seen(await fallen(page))).toEqual(["rests", "rests", "passes", "rests"]);
  expect(await loads(page)).toBe(1);
});

test("a link made by two files stays until both calls are removed", async ({ page }) => {
  await countLoads(page);
  const game = linkGame(
    "[[A.hero, B.foe]]",
    links("one-v1", "A.hero, B.foe"),
    links("two-v1", "B.foe, A.hero"),
  );
  const opened = await open(page, game);

  opened.edit("src/links/one.ts", () => noCall("one-v2"));
  await arrived(page, "one-v2");
  await dropPairs(page, 0);
  expect(seen(await fallen(page))).toEqual(["rests"]);

  opened.edit("src/links/two.ts", () => noCall("two-v2"));
  await arrived(page, "two-v2");
  await dropPairs(page, 1);

  expect(seen(await fallen(page))).toEqual(["rests", "passes"]);
  expect(await loads(page)).toBe(1);
});

test("a pair that a table lists stays linked when its call is removed", async ({ page }) => {
  await countLoads(page);
  // The table of the kit links `friend` to `hero`.
  const pairs = "[[A.friend, A.hero], [A.hero, B.foe]]";
  const opened = await open(
    page,
    linkGame(pairs, links("v1", "A.friend, A.hero", "A.hero, B.foe")),
  );
  await dropPairs(page, 0);
  expect(seen(await fallen(page))).toEqual(["rests", "rests"]);

  opened.edit("src/links/one.ts", () => noCall("v2"));
  await arrived(page, "v2");
  await dropPairs(page, 1);

  expect(seen(await fallen(page))).toEqual(["rests", "rests", "rests", "passes"]);
  expect(await loads(page)).toBe(1);
});
