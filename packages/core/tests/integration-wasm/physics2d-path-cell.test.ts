/**
 * `physics.findPath(from, to, { cellSize })` searches a grid of `cellSize` world units
 * per cell, default `pixelsPerMeter`. Every case runs on the real `gwen-core` WASM.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenWasmError } from "../../src/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { FindPathOptions, Physics2DAPI, Physics2DConfig } from "../../../physics2d/src/types";

type Point = { x: number; y: number };

const CODE = "PHYSICS2D:INVALID_PATH_REQUEST";
const CELL_SIZE_MESSAGE = "path request refused: the cell size is not finite or not greater than 0";

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  for (const handle of handles) await handle.dispose();
});

/** A started physics2d engine. Released in `afterEach`. */
async function open(
  config: Physics2DConfig = {},
): Promise<{ handle: RealEngineHandle; physics: Physics2DAPI }> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
  let started = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 32, ...config }));
    await handle.engine.startExternal();
    opened.push(handle);
    started = true;
    return { handle, physics: handle.engine.inject("physics2d") };
  } finally {
    if (!started) await handle.dispose();
  }
}

function find(physics: Physics2DAPI, from: Point, to: Point, opts?: FindPathOptions): Point[] {
  const findPath = physics.findPath;
  if (findPath === undefined) throw new Error("findPath is missing");
  return findPath(from, to, opts);
}

function capture(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

function requireWasmError(err: unknown): GwenWasmError {
  expect(err).toBeInstanceOf(GwenWasmError);
  if (!(err instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
  expect(err.code).toBe(CODE);
  expect(err.exportName).toBe("path_find_2d");
  return err;
}

const xs = (path: Point[]): number[] => path.map((node) => node.x);

describe("physics2d path cell size through the real WASM", () => {
  it("findPath from 0 to 250 at cellSize 50 returns six nodes 50 units apart", async () => {
    const { physics } = await open();
    const path = find(physics, { x: 0, y: 0 }, { x: 250, y: 0 }, { cellSize: 50 });
    expect(xs(path)).toEqual([0, 50, 100, 150, 200, 250]);
  });

  it("findPath with no option uses a cell of pixelsPerMeter: 250 units at the default 50 is six nodes", async () => {
    const { physics } = await open();
    expect(find(physics, { x: 0, y: 0 }, { x: 250, y: 0 })).toHaveLength(6);
  });

  it("two engines with pixelsPerMeter 50 and 1 take their own default cell", async () => {
    const a = await open({ pixelsPerMeter: 50 });
    const b = await open({ pixelsPerMeter: 1 });
    expect(find(a.physics, { x: 0, y: 0 }, { x: 250, y: 0 })).toHaveLength(6);
    expect(find(b.physics, { x: 0, y: 0 }, { x: 250, y: 0 })).toHaveLength(251);
  });

  it("a point on the edge of two cells rounds away from zero: 25 is cell 1 and -25 is cell -1 at cellSize 50", async () => {
    const { physics } = await open();
    expect(find(physics, { x: 25, y: 0 }, { x: 25, y: 0 }, { cellSize: 50 })).toEqual([
      { x: 50, y: 0 },
    ]);
    expect(find(physics, { x: -25, y: 0 }, { x: -25, y: 0 }, { cellSize: 50 })).toEqual([
      { x: -50, y: 0 },
    ]);
  });

  it("a request inside one cell returns one node at the cell centre", async () => {
    const { physics } = await open();
    const path = find(physics, { x: 10, y: 10 }, { x: 20, y: 20 }, { cellSize: 50 });
    expect(path).toEqual([{ x: 0, y: 0 }]);
  });

  it("findPath at cellSize 32 along y and negative coordinates places nodes on multiples of 32", async () => {
    const { physics } = await open();
    const path = find(physics, { x: 0, y: -100 }, { x: 0, y: 100 }, { cellSize: 32 });
    expect(path.map((node) => node.y)).toEqual([-96, -64, -32, 0, 32, 64, 96]);
  });

  it("findPath reaches 255 cells: 255 cells of 50 units is 256 nodes ending at 12750", async () => {
    const { physics } = await open();
    let path: Point[] = [];
    const caught = capture(() => {
      path = find(physics, { x: 0, y: 0 }, { x: 12750, y: 0 }, { cellSize: 50 });
    });
    expect(caught).toBeUndefined();
    expect(path).toHaveLength(256);
    expect(path.at(-1)?.x).toBe(12750);
  });

  it("findPath at cellSize 0.5 reaches 255 cells: 127.5 units is 256 nodes", async () => {
    const { physics } = await open();
    expect(find(physics, { x: 0, y: 0 }, { x: 127.5, y: 0 }, { cellSize: 0.5 })).toHaveLength(256);
  });

  it("findPath refuses 256 cells at cellSize 0.5 with PHYSICS2D:INVALID_PATH_REQUEST and the distance message", async () => {
    const { physics } = await open();
    const caught = capture(() =>
      find(physics, { x: 0, y: 0 }, { x: 128, y: 0 }, { cellSize: 0.5 }),
    );
    expect(requireWasmError(caught).message).toContain("Manhattan distance");
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "findPath refuses cellSize %s with PHYSICS2D:INVALID_PATH_REQUEST naming the cell size",
    async (cellSize) => {
      const { physics } = await open();
      const caught = capture(() => find(physics, { x: 0, y: 0 }, { x: 100, y: 0 }, { cellSize }));
      expect(requireWasmError(caught).message).toContain(CELL_SIZE_MESSAGE);
    },
  );

  it("a refused cell size does not poison the engine: the next findPath answers and the next advance steps", async () => {
    const { handle, physics } = await open();
    const caught = capture(() => find(physics, { x: 0, y: 0 }, { x: 100, y: 0 }, { cellSize: 0 }));
    expect(caught).toBeInstanceOf(GwenWasmError);
    expect(xs(find(physics, { x: 0, y: 0 }, { x: 100, y: 0 }, { cellSize: 50 }))).toEqual([
      0, 50, 100,
    ]);
    const id = handle.engine.createEntity();
    physics.addRigidBody(id, "dynamic", 0, 5, { gravityScale: 1, linearDamping: 0 });
    await handle.engine.advance(1 / 60);
    expect(physics.getLinearVelocity(id)?.y).toBeLessThan(0);
  });

  it("findPath refuses a coordinate past 16777215 cells and accepts 16777215 cells", async () => {
    const { physics } = await open();
    const edge = { x: 33_554_430, y: 0 };
    let path: Point[] = [];
    const accepted = capture(() => {
      path = find(physics, edge, edge, { cellSize: 2 });
    });
    expect(accepted).toBeUndefined();
    expect(path).toEqual([edge]);
    const past = { x: 33_554_432, y: 0 };
    const caught = capture(() => find(physics, past, past, { cellSize: 2 }));
    expect(requireWasmError(caught).message).toContain("a coordinate is past the accepted bound");
  });

  it("the cell size is per request: a request at 50 then a request at 10 uses 10", async () => {
    const { physics } = await open();
    find(physics, { x: 0, y: 0 }, { x: 100, y: 0 }, { cellSize: 50 });
    expect(xs(find(physics, { x: 0, y: 0 }, { x: 20, y: 0 }, { cellSize: 10 }))).toEqual([
      0, 10, 20,
    ]);
  });
});
