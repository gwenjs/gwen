/** The place, the lines and the seen cells of a backdrop: one rule for every renderer. */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { BackdropStyle } from "@gwenjs/schema";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as renderer from "../src/index.js";
import type { BackdropView } from "../src/index.js";

type Style = Pick<BackdropStyle, "at" | "parallax">;

const view = (change: Partial<BackdropView> = {}): BackdropView => ({
  x: 0,
  y: 0,
  zoom: 1,
  density: 1,
  width: 1280,
  height: 720,
  angle: 0,
  ...change,
});

function originOf(of: BackdropView, style: Style = {}): [number, number] {
  const out = { x: Number.NaN, y: Number.NaN };
  renderer.writeBackdropOrigin?.(of, style, out);
  return [out.x, out.y];
}

/** `[firstColumn, firstRow, endColumn, endRow]`: -7 is what the rule did not write. One `cell`
 * is a square one, or `[width, height]`. */
function cellsOf(
  of: BackdropView,
  cell: number | readonly [width: number, height: number],
  columns: number,
  rows: number,
  style: Style = {},
): number[] {
  const out = { firstColumn: -7, firstRow: -7, endColumn: -7, endRow: -7 };
  const [cellW, cellH] = typeof cell === "number" ? [cell, cell] : cell;
  renderer.writeBackdropCells?.(of, style, cellW, cellH, columns, rows, out);
  return [out.firstColumn, out.firstRow, out.endColumn, out.endRow];
}

describe("backdrop rules", () => {
  it("places a layer by its parallax", () => {
    const half: Style = { parallax: [0.5, 0.5] };
    const moved = { x: 100, y: 60 };

    expect(originOf(view(), half)).toEqual([640, 360]);
    expect(originOf(view(moved), half)).toEqual([590, 330]);
    expect(originOf(view({ ...moved, zoom: 2 }), half)).toEqual([540, 300]);
    expect(originOf(view({ ...moved, density: 2 }), half)).toEqual([540, 300]);
    expect(originOf(view({ ...moved, zoom: 2 }), { parallax: [0, 0] })).toEqual([640, 360]);
    const aligned: Style = { at: [-320, -180], parallax: [0.5, 0.5] };
    expect(originOf(view({ x: 640, y: 360 }), aligned)).toEqual([0, 0]);
    // The defaults: at (0, 0), parallax 1 on both axes.
    expect(originOf(view(moved))).toEqual([540, 300]);
    expect(originOf(view(moved), { at: [10, 20] })).toEqual([550, 320]);
    expect(originOf(view(moved), { parallax: [1, 0] })).toEqual([540, 360]);
  });

  it("cells share a whole line", () => {
    const wrong: string[] = [];
    let seen = 0;
    for (const zoom of [0.5, 0.75, 1, 1.5, 2, 1 / 3]) {
      for (const density of [1, 1.25, 2, 2.625]) {
        for (const fraction of [0, 0.1, 0.25, 0.5, 0.75, 0.999]) {
          const scale = zoom * density;
          const [origin] = originOf(view({ x: 12 + fraction, zoom, density }));
          for (let i = -3; i <= 40; i++, seen++) {
            const line = renderer.getBackdropEdge?.(origin, i, 16, scale);
            if (line !== Math.round(origin + i * 16 * scale) || !Number.isInteger(line)) {
              wrong.push(`${zoom} ${density} ${fraction} ${i}: ${line}`);
            }
          }
        }
      }
    }
    expect(seen).toBe(6336);
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it("bounds the cells seen", () => {
    const small = { width: 320, height: 240 };
    const middle = view({ x: 808, y: 605, ...small });
    expect(cellsOf(middle, 16, 100, 100)).toEqual([40, 30, 61, 46]);
    // A cell that is not square: each axis has its own size.
    expect(cellsOf(middle, [16, 32], 100, 100)).toEqual([40, 15, 61, 23]);
    // The same piece of the world, on more pixels.
    const dense = view({ x: 808, y: 605, width: 960, height: 720, zoom: 2, density: 1.5 });
    expect(cellsOf(dense, 16, 100, 100)).toEqual([40, 30, 61, 46]);
    // Corners, clamped to the map.
    expect(cellsOf(view(small), 16, 100, 100)).toEqual([0, 0, 11, 8]);
    expect(cellsOf(view({ x: 1600, y: 1600, ...small }), 16, 100, 100)).toEqual([89, 92, 100, 100]);
    expect(cellsOf(view(small), 16, 1, 1)).toEqual([0, 0, 1, 1]);
    // Turned: the box around the view, whatever the side it turns to.
    for (const angle of [Math.PI / 6, -Math.PI / 6, (5 * Math.PI) / 6]) {
      expect(cellsOf({ ...middle, angle }, 16, 100, 100), `${angle}`).toEqual([38, 26, 63, 50]);
    }
    expect(cellsOf({ ...middle, angle: Math.PI / 4 }, 16, 100, 100)).toEqual([38, 25, 63, 51]);
    // The place and the parallax of the layer move the cells, each axis by its own.
    const styled: Style = { at: [-320, -180], parallax: [0.5, 0.25] };
    expect(cellsOf(view({ x: 1000, y: 700 }), 100, 100, 100, styled)).toEqual([1, 0, 15, 8]);

    // Half a device pixel more than the view. A cell is 10 world units, 20 device pixels. The view is 100 device pixels, 50 units.
    const near = (x: number, y: number): number[] =>
      cellsOf(view({ x, y, zoom: 2, width: 100, height: 100 }), 10, 100, 100);

    // Cells end at 100 and start at 150: 0.4 device pixel out of the view stays, 0.6 does not.
    expect(near(125.2, 125.2)).toEqual([9, 9, 16, 16]);
    expect(near(125.3, 125.3)).toEqual([10, 10, 16, 16]);
    expect(near(124.8, 124.8)).toEqual([9, 9, 16, 16]);
    expect(near(124.7, 124.7)).toEqual([9, 9, 15, 15]);

    // A slow count, with no rule of the code: no cell under a point of the view is left out.
    const missed: string[] = [];
    let seen = 0;
    for (const angle of [0, 0.3, Math.PI / 6, Math.PI / 4, 2.5, -1]) {
      for (const zoom of [0.75, 1, 1.7]) {
        for (const x of [-100, 0, 113.37, 397.5, 803.99]) {
          const of = view({ x, y: x / 2, width: 200, height: 120, zoom, angle });
          const [firstColumn, firstRow, endColumn, endRow] = cellsOf(of, 16, 40, 30);
          const originX = 100 - x * zoom;
          const originY = 60 - (x / 2) * zoom;
          // Points all over the view, its sides and corners too: each is in a cell.
          for (let column = 0; column <= 40; column++) {
            for (let row = 0; row <= 24; row++) {
              const dx = column * 5 - 100;
              const dy = row * 5 - 60;
              const px = 100 + dx * Math.cos(angle) - dy * Math.sin(angle) - originX;
              const py = 60 + dx * Math.sin(angle) + dy * Math.cos(angle) - originY;
              const i = Math.floor(px / (16 * zoom));
              const j = Math.floor(py / (16 * zoom));
              if (i < 0 || i >= 40 || j < 0 || j >= 30) continue;
              seen++;
              if (i < firstColumn! || i >= endColumn! || j < firstRow! || j >= endRow!) {
                missed.push(`${angle} ${zoom} ${x}: ${i},${j}`);
              }
            }
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(20_000);
    expect(missed.slice(0, 5)).toEqual([]);
  });

  it("a repeated grid has no end", () => {
    const of = view();
    const no = Number.POSITIVE_INFINITY;

    expect(cellsOf(of, 100, no, no)).toEqual([-7, -4, 7, 4]);
    expect(cellsOf(of, 100, no, 3)).toEqual([-7, 0, 7, 3]);
    expect(cellsOf(of, 100, 5, no)).toEqual([0, -4, 5, 4]);
    // Far before `at`: both ends are before it too.
    expect(cellsOf(view({ x: -5000 }), 100, no, no)).toEqual([-57, -4, -43, 4]);
  });

  it("nothing seen is an empty range", () => {
    const small = view({ x: 808, y: 605, width: 320, height: 240 });
    const no = Number.POSITIVE_INFINITY;
    const rows: readonly (readonly [why: string, cells: number[]])[] = [
      ["left of the map", cellsOf({ ...small, x: -1000 }, 16, 100, 100)],
      ["right of the map", cellsOf({ ...small, x: 3000 }, 16, 100, 100)],
      ["over the map", cellsOf({ ...small, y: -1000 }, 16, 100, 100)],
      ["under the map", cellsOf({ ...small, y: 3000 }, 16, 100, 100)],
      ["no column", cellsOf(small, 16, 0, 100)],
      ["no width", cellsOf({ ...small, width: 0, angle: 1 }, 16, 100, 100)],
      ["no height", cellsOf({ ...small, height: 0, angle: 1 }, 16, 100, 100)],
      ["zoom 0", cellsOf({ ...small, zoom: 0 }, 16, 100, 100)],
      ["density 0", cellsOf({ ...small, density: 0 }, 16, 100, 100)],
      // At the corner of the map, where a division by 0 would give the whole axis.
      ["cell width 0", cellsOf(view({ width: 320, height: 240 }), [0, 16], 100, 100)],
      ["cell height 0", cellsOf(view({ width: 320, height: 240 }), [16, 0], 100, 100)],
      ["zoom 0, no end", cellsOf({ ...small, zoom: 0 }, 16, no, no)],
      ["cell 0, no end", cellsOf(small, 0, no, no)],
    ];
    expect(rows).toEqual(rows.map(([why]) => [why, [0, 0, 0, 0]]));
  });

  it("frame rules allocate nothing", () => {
    const folder = fileURLToPath(new URL("../src/", import.meta.url));
    const declared = new Map<string, ts.FunctionDeclaration>();
    for (const file of readdirSync(folder).filter((name) => /^backdrop.*\.ts$/.test(name))) {
      const text = readFileSync(`${folder}${file}`, "utf8");
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      for (const node of source.statements) {
        if (ts.isFunctionDeclaration(node) && node.name) declared.set(node.name.text, node);
      }
    }
    const frame = [
      "writeBackdropOrigin",
      "getBackdropEdge",
      "writeBackdropCells",
      "getBackdropTile",
    ];
    const queue = frame.filter((name) => declared.has(name));
    const found: string[] = [];
    const read = new Set(queue);
    const visit = (node: ts.Node, where: string): void => {
      const allocates =
        ts.isArrayLiteralExpression(node) ||
        ts.isObjectLiteralExpression(node) ||
        ts.isNewExpression(node) ||
        ts.isSpreadElement(node) ||
        ts.isSpreadAssignment(node) ||
        ts.isArrayBindingPattern(node) ||
        (ts.isParameter(node) && node.dotDotDotToken !== undefined) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node) ||
        (ts.isFunctionDeclaration(node) && node !== declared.get(where));
      if (allocates) found.push(`${where}: ${node.getText()}`);
      if (ts.isCallExpression(node)) {
        const called = node.expression.getText();
        if (declared.has(called)) {
          if (!read.has(called)) {
            read.add(called);
            queue.push(called);
          }
          // A call this test cannot read could allocate.
        } else if (!/^(Math|Number)\.\w+$/.test(called)) found.push(`${where}: ${called}()`);
      }
      node.forEachChild((child) => visit(child, where));
    };
    // The queue grows while it is read: each helper of a rule is read too.
    for (const name of queue) visit(declared.get(name)!, name);

    expect(frame.filter((name) => declared.has(name))).toEqual(frame);
    expect(found).toEqual([]);
  });
});
