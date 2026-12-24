/**
 * gwen#1739: a hoisted row loop with calls writes what the loop as written writes, also when a
 * call spawns, destroys or grows the memory in the middle of the loop.
 * The fixtures load through `import()` after an existence assertion, as in `p69`.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import type * as Effects from "../../bench/fixtures/hoist-calls.effects";
import type * as Source from "../../bench/fixtures/hoist-calls.source";
import type * as Components from "../../bench/fixtures/system-iteration.components";
import type { EntityId } from "../../src/types/entity.js";
import { createRealEngine } from "./harness.js";

const ROWS = 12;

async function load<T>(name: string): Promise<T> {
  const file = fileURLToPath(new URL(`../../bench/fixtures/${name}.ts`, import.meta.url));
  expect(existsSync(file), `the committed ${name} fixture exists`).toBe(true);
  return import(/* @vite-ignore */ pathToFileURL(file).href);
}

type Channel = "hit" | "strike" | "tap" | "loot";
type System = "Striker" | "Looter" | "Reaper";

interface World {
  spawn(row: number): void;
  destroy(row: number): void;
  grow(row: number): void;
}

/** One frame of `system` of `fixture`, with `act` run by the calls of one channel. */
async function frame(
  fixture: string,
  channel: Channel,
  act: (world: World, row: number) => void,
  system: System = "Striker",
) {
  const { cadence } = await load<typeof Effects>("hoist-calls.effects");
  const { [system]: factory } = await load<typeof Source>(fixture);
  const { Position, Velocity } = await load<typeof Components>("system-iteration.components");
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  const { onStrike, onTap, onLoot } = cadence;
  try {
    const { engine } = handle;
    const add = (x: number, vy: number): EntityId => {
      const id = engine.createEntity();
      engine.addComponent(id, Position, { x, y: 0 });
      engine.addComponent(id, Velocity, { vx: 0, vy });
      return id;
    };
    const ids = Array.from({ length: ROWS }, (_, row) => add(row, 100 + row));
    const events: string[] = [];
    const grown: number[] = [];
    const world: World = {
      spawn: (row) => void add(ROWS + row, 0),
      destroy: (row) => {
        const next = ids[row + 1];
        if (next !== undefined) engine.destroyEntity(next);
      },
      grow: (row) => {
        const memory = engine.memory.linearMemory();
        const before = memory?.buffer;
        memory?.grow(1);
        if (memory?.buffer !== before) grown.push(row);
      },
    };
    const on = (from: Channel, row: number): void => {
      events.push(`${from} ${row}`);
      if (from === channel) act(world, row);
    };
    engine.hooks.hook("hoist:hit", (row) => on("hit", row));
    cadence.onStrike = (row) => on("strike", row);
    cadence.onTap = (row) => on("tap", row);
    cadence.onLoot = (row) => on("loot", row);
    await engine.use(factory());
    await handle.advance(1, 1 / 60);
    const columns = ids.map((id) => {
      const position = engine.getComponent(id, Position);
      return position === undefined ? "gone" : [position.x, position.y];
    });
    let rows = 0;
    for (const chunk of engine.createQuery([Position, Velocity])) rows += chunk.count;
    return { columns, events, grown, rows };
  } finally {
    Object.assign(cadence, { onStrike, onTap, onLoot });
    await handle.dispose();
  }
}

/** `[x, y]` of each first row: `x` is the row id and `y = vy + 1`. */
const COLUMNS = Array.from({ length: ROWS }, (_, row) => [row, 101 + row]);
const EVENTS = [1, 5, 9].flatMap((row) => [`hit ${row}`, `strike ${row + 1}`, `tap ${row + 2}`]);

/** The loop as written and the generated one give `expected`. */
async function both(
  channel: Channel,
  act: (world: World, row: number) => void,
  expected: { columns?: unknown[]; events?: string[]; grown?: number[]; rows?: number },
  system: System = "Striker",
): Promise<void> {
  const generated = await frame("hoist-calls.optimized", channel, act, system);
  const written = await frame("hoist-calls.source", channel, act, system);
  const wanted = { columns: COLUMNS, events: EVENTS, grown: [], rows: ROWS, ...expected };
  expect(written, "as written").toEqual(wanted);
  expect(generated, "generated").toEqual(wanted);
}

it("a listener spawns", async () => {
  await both("hit", (world, row) => world.spawn(row), { rows: ROWS + 3 });
});

it("a listener destroys", async () => {
  const columns = COLUMNS.map((value, row) => (row % 4 === 2 ? "gone" : value));
  await both("hit", (world, row) => world.destroy(row), { columns, rows: ROWS - 3 });
});

it("a listener grows memory", async () => {
  await both("hit", (world, row) => world.grow(row), { grown: [1, 5, 9] });
});

it("an import grows memory", async () => {
  await both("strike", (world, row) => world.grow(row), { grown: [2, 6, 10] });
});

it("a method grows memory", async () => {
  await both("tap", (world, row) => world.grow(row), { grown: [3, 7, 11] });
});

/** The text of one system of the committed golden. */
function golden(system: System): string {
  const file = new URL("../../bench/fixtures/hoist-calls.optimized.ts", import.meta.url);
  const after = readFileSync(file, "utf8").split(`export const ${system} =`)[1] ?? "";
  return after.split("export const ")[0] ?? "";
}

it("an imported value call grows memory", async () => {
  expect(golden("Looter")).toMatch(/const bonus = \(_gwen_r\d+ = loot\(row\), /);
  const rows = Array.from({ length: ROWS }, (_, row) => row);
  await both(
    "loot",
    (world, row) => {
      if (row % 4 === 2) world.grow(row);
    },
    {
      columns: rows.map((row) => [row, 100 + row + row * 1000]),
      events: rows.map((row) => `loot ${row}`),
      grown: [2, 6, 10],
    },
    "Looter",
  );
});

it("a loop destroys and creates rows", async () => {
  const system = golden("Reaper");
  expect(system).toContain("engine.destroyEntity(chunk.entityId(i)), _gwen_c");
  expect(system).toMatch(/const born = \(_gwen_r\d+ = engine\.createEntity\(\), _gwen_c/);
  const columns = COLUMNS.map((value, row) => (row % 4 === 1 ? "gone" : value));
  // Nine rows stay and three are born: `rows` is 12 again.
  await both("hit", () => {}, { columns, events: [] }, "Reaper");
});
