/**
 * gwen#2069: a loop compiled by `gwenLibrary()` writes what its source writes when a call grows
 * the wasm memory inside a row. The second engine shares the one memory, so its spawns are not
 * deferred by the loop of the first one. The fixtures load through `import()` after an existence
 * assertion, as in `p69`.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import type * as Effects from "../../bench/fixtures/kit-loop.effects";
import type * as Source from "../../bench/fixtures/kit-loop.source";
import type * as Components from "../../bench/fixtures/system-iteration.components";
import { defineComponent, Types } from "../../src/schema";
import { createRealEngine } from "./harness.js";

const ROWS = 12;
const BALLAST_ENTITIES = 20_000;
/** Large, so that the spawns of the second engine outgrow the free memory. */
const Ballast = defineComponent({
  name: "PromiseKitBallast",
  schema: { a: Types.vec4, b: Types.vec4, c: Types.vec4, d: Types.vec4 },
});
const ZERO = { x: 0, y: 0, z: 0, w: 0 };

function fixture(name: string): string {
  const file = fileURLToPath(new URL(`../../bench/fixtures/${name}.ts`, import.meta.url));
  expect(existsSync(file), `the committed ${name} fixture exists`).toBe(true);
  return file;
}

async function load<T>(name: string): Promise<T> {
  return import(/* @vite-ignore */ pathToFileURL(fixture(name)).href);
}

/** One frame of the `Visit` system of `name`, the memory grown by the call of row 1. */
async function frame(name: string) {
  const { kitLoop } = await load<typeof Effects>("kit-loop.effects");
  const { Visit } = await load<typeof Source>(name);
  const { Position, Velocity } = await load<typeof Components>("system-iteration.components");
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  const other = await createRealEngine({ variant: "light", maxEntities: BALLAST_ENTITIES });
  const { onRow } = kitLoop;
  try {
    const { engine } = handle;
    const ids = Array.from({ length: ROWS }, (_, row) => {
      const id = engine.createEntity();
      engine.addComponent(id, Position, { x: row, y: 0 });
      engine.addComponent(id, Velocity, { vx: 0, vy: 100 + row });
      return id;
    });
    const visited: number[] = [];
    const grown: number[] = [];
    kitLoop.onRow = (row) => {
      visited.push(row);
      if (row !== 1) return;
      const before = engine.memory.linearMemory()?.buffer;
      for (let spawned = 0; spawned < BALLAST_ENTITIES; spawned += 1) {
        const id = other.engine.createEntity();
        other.engine.addComponent(id, Ballast, { a: ZERO, b: ZERO, c: ZERO, d: ZERO });
        if (engine.memory.linearMemory()?.buffer !== before) {
          grown.push(row);
          return;
        }
      }
    };
    await engine.use(Visit());
    await handle.advance(1, 1 / 60);
    const columns = ids.map((id) => {
      const position = engine.getComponent(id, Position);
      return position === undefined ? "gone" : [position.x, position.y];
    });
    return { columns, visited, grown };
  } finally {
    kitLoop.onRow = onRow;
    await other.dispose();
    await handle.dispose();
  }
}

it("a kit loop of gwenLibrary writes the source values when a spawn grows the memory", async () => {
  const golden = readFileSync(fixture("kit-loop.kit"), "utf8");
  expect(golden).toMatch(/\?\?= chunk\.get\(Position\)/);

  const rows = Array.from({ length: ROWS }, (_, row) => row);
  // The memory grows at row 1, with ten rows still to write.
  const wanted = { columns: rows.map((row) => [row, 101 + row]), visited: rows, grown: [1] };
  expect(await frame("kit-loop.source"), "as written").toEqual(wanted);
  expect(await frame("kit-loop.kit"), "gwenLibrary").toEqual(wanted);
});
