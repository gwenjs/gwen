/** @file A camera path allocates nothing more when V8 inlines no call of ours. */
import { setFlagsFromString } from "node:v8";
import { test } from "vitest";
import { expectFreePath, playAndDispose } from "./camera-path-game.js";

// Its own process (`forks`, one for each file), and set before any function here gets hot.
setFlagsFromString("--no-turbo-inlining");
setFlagsFromString("--no-maglev-inlining");

/** Fewer than `camera-path.gate.ts`: with boxed numbers, 4000 frames put a GC in every sample. */
const FRAMES = 2000;

test("a path costs nothing with inlining off", async () => {
  await expectFreePath("first engine, no inlining", FRAMES);
}, 300_000);

test("a path costs nothing in a second engine with inlining off", async () => {
  await playAndDispose(FRAMES);
  await expectFreePath("second engine, no inlining", FRAMES);
}, 300_000);
