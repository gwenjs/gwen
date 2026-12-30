/** @file A step costs no more memory once a camera path has played. */
import { test } from "vitest";
import { expectNoCostAfterPaths } from "./camera-after-path-game.js";

test("a played path leaves no cost in a step", async () => {
  await expectNoCostAfterPaths("no adjuster");
}, 300_000);
