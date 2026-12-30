/** @file A camera on a path with every field allocates nothing more, in steps and in pictures. */
import { test } from "vitest";
import { expectFreePath, playAndDispose } from "./camera-path-game.js";

const FRAMES = 4000;

// One engine, as a game has.
test("a path costs nothing for each camera", async () => {
  await expectFreePath("first engine", FRAMES);
}, 300_000);

// A second engine of the process (a game started again, a test) runs the same code twice over.
test("a path costs nothing in a second engine", async () => {
  await playAndDispose(FRAMES);
  await expectFreePath("second engine", FRAMES);
}, 300_000);
