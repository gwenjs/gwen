/**
 * The table of a game mixed with the table of a kit, in a browser: on the dev server, in a
 * production build and after an edit of the table. y grows down, a floor is 20 units high.
 */
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { countLoads, loads, openApp, type App, type AppOptions } from "./support";

declare global {
  /** What a game of these tests gives its page. */
  var __groups:
    | {
        /** Fixed steps since the page load. */
        steps(): number;
        /** The y of each falling body, in the order it was made. */
        heights(): number[];
        /** Crate game only: makes a crate at this y. */
        drop?(y: number): void;
        /** Crate game only: the groups of its table. */
        table?: string[];
      }
    | undefined;
}

const FLOOR_KIT = fileURLToPath(new URL("fixtures/collision-floor-kit", import.meta.url));
const BALL_KIT = fileURLToPath(new URL("fixtures/collision-ball-kit", import.meta.url));

/** The game with a table of its own, mixed with the one of the floor kit, and its crate. */
const CRATE_GAME: AppOptions = {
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

/** Two seconds of game. The longest fall here takes less than one. */
const FALL_STEPS = 120;

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function open(page: Page, game: AppOptions): Promise<App> {
  const opened = await openApp({
    fixture: "collider-overlay-app",
    modules: ["@gwenjs/physics2d"],
    ...game,
  });
  app = opened;
  await page.goto(opened.url);
  // `waitForFunction` outlives the one reload Vite may do when it finds a package.
  await page.waitForFunction(() => (globalThis.__groups?.steps() ?? 0) > 0);
  return opened;
}

/** Waits the steps of a fall, then reads where the bodies are. */
async function fallen(page: Page): Promise<number[]> {
  const until = await page.evaluate(
    (steps) => (globalThis.__groups?.steps() ?? 0) + steps,
    FALL_STEPS,
  );
  await page.waitForFunction((last) => (globalThis.__groups?.steps() ?? 0) >= last, until);
  return page.evaluate(() => globalThis.__groups?.heights() ?? []);
}

const drop = (page: Page): Promise<void> => page.evaluate(() => globalThis.__groups?.drop?.(-100));

/** Within 0.5 of `y`. */
const at = (y: number) => expect.closeTo(y, 0);

/** At rest on a floor whose centre is at 0: its top is -10, the half crate is 10. */
const ON_THE_FLOOR = -20;

test("the crate rests on the floor of a kit on the dev server", async ({ page }) => {
  await open(page, CRATE_GAME);
  await drop(page);

  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);
});

test("the crate rests on the floor of a kit in a production build", async ({ page }) => {
  await open(page, { ...CRATE_GAME, built: true });
  await drop(page);

  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);
});

test("a crate made after an edit of the table rests on the crate made before", async ({ page }) => {
  await countLoads(page);
  const opened = await open(page, CRATE_GAME);
  await drop(page);
  expect(await fallen(page)).toEqual([at(ON_THE_FLOOR)]);

  opened.edit("src/groups.ts", (text) => text.replace('"crate"] }', '"crate"], coin: [] }'));
  await page.waitForFunction(() => globalThis.__groups?.table?.includes("coin"));
  await drop(page);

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
