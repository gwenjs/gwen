/** A loop compiled by `gwenLibrary()` costs what the same loop of a game costs. */
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { createRealEngine, type RealEngineHandle } from "../src/testing/create-real-engine";
import type * as Source from "./fixtures/kit-loop.source";
import type * as Components from "./fixtures/system-iteration.components";
import { reportGate } from "./perf";

const COUNT = 10_000;
const FRAMES = 50;
const SAMPLES = 31;
/**
 * The two compiled loops alternate. Measured over 20 runs, dev and prod: one loop against itself
 * 0.96 to 0.99, kit / game 0.97 to 1.00, the source not compiled 155 to 174 times the game.
 */
const LIMIT = 1.3;

async function load<T>(name: string): Promise<T> {
  const file = fileURLToPath(new URL(`./fixtures/${name}.ts`, import.meta.url));
  expect(existsSync(file), `the committed ${name} fixture exists`).toBe(true);
  return import(/* @vite-ignore */ pathToFileURL(file).href);
}

/** An engine that runs the `Glide` system of `name` over `COUNT` entities. */
async function world(name: string, open: RealEngineHandle[]): Promise<RealEngineHandle> {
  const { Glide } = await load<typeof Source>(name);
  const { Position, Velocity } = await load<typeof Components>("system-iteration.components");
  const handle = await createRealEngine({ variant: "light", maxEntities: COUNT });
  open.push(handle);
  for (let row = 0; row < COUNT; row += 1) {
    const id = handle.engine.createEntity();
    handle.engine.addComponent(id, Position, { x: 0, y: 0 });
    handle.engine.addComponent(id, Velocity, { vx: 1, vy: 1 });
  }
  await handle.engine.use(Glide());
  await handle.advance(1, 1 / 60);
  return handle;
}

const median = (values: number[]): number =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

test("a kit loop runs like the same loop of a game", { timeout: 120_000 }, async () => {
  const open: RealEngineHandle[] = [];
  try {
    const game = await world("kit-loop.game", open);
    const kit = await world("kit-loop.kit", open);
    const source = await world("kit-loop.source", open);
    const time = async (handle: RealEngineHandle): Promise<number> => {
      const start = performance.now();
      await handle.advance(FRAMES, 1 / 60);
      return performance.now() - start;
    };
    // Interleaved: a slow moment of the machine hits all. `again` is the noise of one loop.
    const runs: (readonly [number, number, number, number])[] = [];
    for (let run = 0; run < 2 * SAMPLES; run += 1) {
      runs.push([await time(game), await time(kit), await time(game), await time(source)]);
    }
    // The first half is the warm-up.
    const typical = (at: 0 | 1 | 2 | 3) => median(runs.slice(SAMPLES).map((run) => run[at]));

    process.stdout.write(
      `kit loop, ms per ${FRAMES} frames: game ${typical(0).toFixed(3)}, kit ${typical(1).toFixed(3)}, ` +
        `game again ${typical(2).toFixed(3)}, source ${typical(3).toFixed(3)}\n`,
    );
    process.stdout.write(`noise, game / game: ${(typical(2) / typical(0)).toFixed(3)}\n`);
    process.stdout.write(`source / game: ${(typical(3) / typical(0)).toFixed(3)}\n`);
    const ratio = typical(1) / typical(0);
    reportGate("kit loop / game loop", ratio, LIMIT, "<=");
    expect(ratio).toBeLessThanOrEqual(LIMIT);
  } finally {
    for (const handle of open) await handle.dispose();
  }
});
