/**
 * The table of a game mixed with the table of a kit, in a 3D game in a browser: on the dev server,
 * in a production build and after an edit of the table. y grows up, a floor is 1 unit high.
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

const FLOOR_KIT = fileURLToPath(new URL("fixtures/collision-floor-kit-3d", import.meta.url));
const BALL_KIT = fileURLToPath(new URL("fixtures/collision-ball-kit-3d", import.meta.url));
const LINK_KIT = fileURLToPath(new URL("fixtures/collision-link-kit-3d", import.meta.url));

/** The game with a table of its own, mixed with the one of the floor kit, and its crate. */
const CRATE_GAME: AppOptions = {
  modules: ["@gwenjs/physics3d"],
  packages: [{ name: "fixture-floor-kit-3d", from: FLOOR_KIT }],
  files: {
    "src/groups.ts": `
import { defineCollisions } from "@gwenjs/physics3d";
import { Kit } from "fixture-floor-kit-3d";

export const Game = defineCollisions({ crate: [Kit.ground, "crate"] });
`,
    "src/systems/Crates.ts": `
import { useEngine } from "@gwenjs/core";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { Game } from "../groups";

export const Crates = defineSystem("Crates", () => {
  const engine = useEngine();
  const physics = engine.inject("physics3d");
  // On the page: an edit of the table runs this module again, the crates and the steps stay.
  const crates = (globalThis.__crates ??= []);
  onUpdate(() => {
    globalThis.__steps = (globalThis.__steps ?? 0) + 1;
  });
  globalThis.__groups = {
    table: Object.keys(Game),
    steps: () => globalThis.__steps ?? 0,
    heights: () => crates.map((id) => physics.getBodyState(id)?.position.y),
    drop(y) {
      const id = engine.createEntity();
      physics.createBody(id, { kind: "dynamic", initialPosition: { x: 0, y, z: 0 } });
      const shape = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 };
      physics.addCollider(id, { shape, group: Game.crate });
      crates.push(id);
    },
  };
});
`,
    "src/scenes/main.ts": `
import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { Floor } from "fixture-floor-kit-3d";
import { Crates } from "../systems/Crates";

export const Main = defineScene("main", () => {
  const floor = useActor(Floor);
  useSystem(Crates());
  onEnter(() => void floor.spawn({ at: [0, 0, 0] }));
});
`,
  },
};

/**
 * The floor of kit B above the floor of kit A. The ball of A falls on the floor of B first; the
 * ball of B falls beside it, on the same floor.
 */
const BALL_GAME: AppOptions = {
  modules: ["@gwenjs/physics3d"],
  packages: [
    { name: "fixture-ball-kit-3d-a", from: BALL_KIT },
    { name: "fixture-ball-kit-3d-b", from: BALL_KIT },
  ],
  files: {
    "src/scenes/main.ts": `
import { useEngine } from "@gwenjs/core";
import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { Ball as BallA, Floor as FloorA } from "fixture-ball-kit-3d-a";
import { Ball as BallB, Floor as FloorB } from "fixture-ball-kit-3d-b";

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
    floorB.spawn({ at: [0, 0, 0] });
    floorA.spawn({ at: [0, -5, 0] });
    const balls = [ballA.spawn({ at: [0, 5, 0] }), ballB.spawn({ at: [3, 5, 0] })];
    const physics = engine.inject("physics3d");
    globalThis.__groups = {
      steps: () => steps,
      heights: () => balls.map((id) => physics.getBodyState(id)?.position.y),
    };
  });
});
`,
  },
};

/** A game with a link file that a system imports, and a floor and a body of one pair on demand. */
const LINK_GAME: AppOptions = {
  modules: ["@gwenjs/physics3d"],
  packages: [
    { name: "fixture-link-kit-3d-a", from: LINK_KIT },
    { name: "fixture-link-kit-3d-b", from: LINK_KIT },
  ],
  files: {
    "src/links/one.ts": linkFile("physics3d", "fixture-link-kit-3d", "v1", "A.hero, B.foe"),
    "src/systems/Pairs.ts": `
import { useEngine } from "@gwenjs/core";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { Kit as A } from "fixture-link-kit-3d-a";
import { Kit as B } from "fixture-link-kit-3d-b";
import { version } from "../links/one";

export const Pairs = defineSystem("Pairs", () => {
  const engine = useEngine();
  const physics = engine.inject("physics3d");
  const bodies = (globalThis.__bodies ??= []);
  onUpdate(() => {
    globalThis.__steps = (globalThis.__steps ?? 0) + 1;
  });
  globalThis.__groups = {
    versions: [version],
    steps: () => globalThis.__steps ?? 0,
    heights: () => bodies.map((id) => physics.getBodyState(id)?.position.y),
    // A floor and a body, both made now, in a place of their own.
    dropPairs(column) {
      const x = column * 40;
      const box = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 };
      const ground = engine.createEntity();
      physics.createBody(ground, { kind: "fixed", initialPosition: { x, y: 0, z: 0 } });
      physics.addCollider(ground, { shape: { ...box, halfX: 5, halfZ: 5 }, group: B.foe });
      const id = engine.createEntity();
      physics.createBody(id, { kind: "dynamic", initialPosition: { x, y: 5, z: 0 } });
      physics.addCollider(id, { shape: box, group: A.hero });
      bodies.push(id);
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
};

test.afterEach(() => close());

/** Within 0.05 of `y`. */
const at = (y: number) => expect.closeTo(y, 1);

/** Where a crate starts, above the floor. */
const DROP_Y = 5;

/** At rest on a floor whose centre is at 0: its top is 0.5, the half crate is 0.5. */
const ON_THE_FLOOR = 1;

test("in 3D, the crate rests on the floor of a kit on the dev server", async ({ page }) => {
  await open(page, CRATE_GAME);
  await drop(page, DROP_Y);

  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);
});

test("in 3D, the crate rests on the floor of a kit in a production build", async ({ page }) => {
  await open(page, { ...CRATE_GAME, built: true });
  await drop(page, DROP_Y);

  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);
});

test("in 3D, a crate made after an edit of the table rests on the crate made before", async ({
  page,
}) => {
  await countLoads(page);
  const opened = await open(page, CRATE_GAME);
  await drop(page, DROP_Y);
  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);

  opened.edit("src/groups.ts", (text) => text.replace('"crate"] }', '"crate"], coin: [] }'));
  await page.waitForFunction(() => globalThis.__groups?.table?.includes("coin"));
  await drop(page, DROP_Y);

  // One crate height, 1, above the crate made before: the two still meet.
  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR), at(ON_THE_FLOOR + 1)]);
  expect(await loads(page)).toBe(1);
});

test("in 3D, two pre-bundled kits with the same table text never meet", async ({ page }) => {
  const kits = new Set<string>();
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.includes("fixture-ball-kit")) kits.add(pathname);
  });
  await open(page, BALL_GAME);

  // The ball of A goes through the floor of B (centre 0) and rests on the floor of A, centre -5.
  // The ball of B rests on the floor of B: that floor is solid.
  expect(await fallen(page)).toEqual([at(-4), at(ON_THE_FLOOR)]);
  expect([...kits].sort()).toEqual([
    "/node_modules/.vite/deps/fixture-ball-kit-3d-a.js",
    "/node_modules/.vite/deps/fixture-ball-kit-3d-b.js",
  ]);
});

test("in 3D, an edit that removes a linkGroups call lets a body made later through", async ({
  page,
}) => {
  await countLoads(page);
  const opened = await open(page, LINK_GAME);
  await dropPairs(page, 0);
  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);

  opened.edit("src/links/one.ts", () => noCall("v2"));
  await arrived(page, "v2");
  await dropPairs(page, 1);

  // The body made before stays on its old floor, the one made now goes through its own.
  const [before, after] = await fallen(page);
  expect(before).toEqual(at(ON_THE_FLOOR));
  expect(after).toBeLessThan(0);
  expect(await loads(page)).toBe(1);
});
