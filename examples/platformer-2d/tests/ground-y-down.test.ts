import { afterAll, expect, it } from "vitest";
import { bootScene, type BootedScene, type Draw } from "./boot";

const PLAYER_COLOR = "#e53935";
const COIN_COLOR = "#fdd835";

let booted: BootedScene | undefined;

/** Node has no `window`. The player only registers key listeners on it. */
function installWindow(): void {
  if ("window" in globalThis) return;
  Object.assign(globalThis, {
    window: {
      addEventListener(): void {},
      removeEventListener(): void {},
    },
  });
}

function verticalOverlap(a: Draw, b: Draw): boolean {
  return a.y < b.y + b.h && b.y < a.y + a.h;
}

afterAll(async () => {
  await booted?.handle.dispose();
});

it("the player stays drawn across a coin after one second of gravity", async () => {
  installWindow();
  const { level } = await import("../src/scenes/level");
  booted = await bootScene(level);
  await booted.handle.advance(60, 1 / 60);
  const last = booted.recorder.renders.at(-1) ?? [];
  const player = last.find((draw) => draw.color === PLAYER_COLOR);
  const coin = last.find((draw) => draw.color === COIN_COLOR);
  expect(player).toBeDefined();
  expect(coin).toBeDefined();
  if (player === undefined || coin === undefined) return;
  expect(verticalOverlap(player, coin)).toBe(true);
});
