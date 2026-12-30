/**
 * @file The four ways the kit of the page "Writing a kit" stays open, each used by a game of the
 * fixture and read in the running game, on the real physics2d WASM. Needs `pnpm build:ts`.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  builtKit,
  hasFixture,
  linkedGame,
  overlay,
  playGame,
  removeFolders,
} from "../first-kit-setup.ts";

const READ = `export { heard } from "./scenes/level";
export { Door } from "./actors/Door";
export { Score } from "coins-kit/score";
`;

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  removeFolders();
});

/** The game of the page with the files of `open/` over it, in its first frame. */
function openGame() {
  expect(hasFixture("open/src/scenes/level.ts"), "the open game of the fixture").toBe(true);
  const root = linkedGame(builtKit(), true);
  overlay(root, "open");
  return playGame(root, READ, closers);
}

describe("the first kit stays open", { timeout: 240_000 }, () => {
  it("a parameter of the kit changes what the game reads", async () => {
    const { handle } = await openGame();

    await handle.advance(90, 1 / 60);

    // `coins({ worth: 5 })`: the one coin on the way of the hero counts for five.
    expect(handle.engine.inject("coins:purse").count).toBe(5);
  });

  it("the game hears the event of a taken coin", async () => {
    const { run, handle } = await openGame();
    expect(run.heard).toEqual([]);

    await handle.advance(90, 1 / 60);

    expect(run.heard).toEqual([5]);
  });

  it("the game uses the value the kit returns", async () => {
    const { run, handle } = await openGame();
    const doors = () => handle.engine.run(() => run.useActor(run.Door).count());
    await handle.advance(1, 1 / 60);
    expect(doors()).toBe(1);

    await handle.advance(90, 1 / 60);

    // The door of the game reads `useCoins().count` and opens.
    expect(doors()).toBe(0);
  });

  it("the score of the kit writes on the hud", async () => {
    const { run, handle } = await openGame();

    await handle.advance(90, 1 / 60);

    expect(run.texts).toEqual(["0", "5"]);

    // A score that comes after the coin, as in a next level: it starts at the count of the purse.
    handle.engine.run(() => run.useActor(run.Score).spawn());

    expect(run.texts).toEqual(["0", "5", "5"]);
  });
});
