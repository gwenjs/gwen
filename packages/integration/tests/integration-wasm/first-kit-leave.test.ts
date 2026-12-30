/**
 * @file The four steps of the page "Writing a kit" to leave the kit. Each one is the step before
 * with its own files over it: it builds for production, then plays on the real physics2d WASM.
 * Needs `pnpm build:ts`.
 */
import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildGame,
  builtKit,
  hasFixture,
  linkedGame,
  overlay,
  playGame,
  removeFolders,
} from "../first-kit-setup.ts";

/** The files each step writes, in order. The first one is the parameter of the kit. */
const STEPS = ["open/gwen.config.ts", "leave/2-actor", "leave/3-scene", "leave/4-no-kit"];
const MINE = `export { MyCoin } from "./actors/MyCoin";
`;

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  removeFolders();
});

/** The game of the page after `step` steps out of the kit. */
function leftGame(step: number): string {
  const last = STEPS[step - 1] ?? "";
  expect(hasFixture(last), `${last} of the fixture`).toBe(true);
  const root = linkedGame(builtKit(), true);
  for (const from of STEPS.slice(0, step)) overlay(root, from);
  return root;
}

/** The files of the game that name the kit: every one but what is installed or generated. */
function naming(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
    .filter((file) => !/^(node_modules|\.gwen|dist)\//.test(file))
    .filter((file) => readFileSync(path.join(root, file), "utf8").includes("coins-kit"));
}

describe("leaving the first kit", { timeout: 240_000 }, () => {
  it("a changed setting builds and plays", async () => {
    const root = leftGame(1);
    const built = buildGame(root);
    expect(built.status, built.output).toBe(0);

    const { handle } = await playGame(root, "", closers);
    await handle.advance(90, 1 / 60);

    expect(handle.engine.inject("coins:purse").count).toBe(5);
  });

  it("an actor of the game builds and plays", async () => {
    const root = leftGame(2);
    const built = buildGame(root);
    expect(built.status, built.output).toBe(0);

    const { run, handle } = await playGame(root, MINE, closers);
    const coins = () => handle.engine.run(() => run.useActor(run.MyCoin).count());
    expect(coins()).toBe(2);
    expect(run.drawn.map((look: { color: string }) => look.color)).toContain("#8bc34a");
    await handle.advance(90, 1 / 60);

    // The coin of the game takes the rule of the kit.
    expect(coins()).toBe(1);
    expect(handle.engine.inject("coins:purse").count).toBe(5);
  });

  it("a scene of the game builds and plays", async () => {
    const root = leftGame(3);
    const built = buildGame(root);
    expect(built.status, built.output).toBe(0);

    const { run, handle } = await playGame(root, "", closers);
    await handle.advance(90, 1 / 60);

    // Its own two coins on the way of the hero, counted by its own text.
    expect(run.texts).toEqual(["0", "1", "2"]);
  });

  it("a game with no kit builds, plays and names no kit", async () => {
    const root = leftGame(4);
    unlinkSync(path.join(root, "node_modules", "coins-kit"));
    const built = buildGame(root);
    expect(built.status, built.output).toBe(0);

    const { run, handle } = await playGame(root, "", closers);
    await handle.advance(90, 1 / 60);

    expect(run.texts).toEqual(["0", "1", "2"]);
    // `build.mjs` and `src/run.ts` of this test are read too.
    expect(naming(root)).toEqual([]);
  });
});
