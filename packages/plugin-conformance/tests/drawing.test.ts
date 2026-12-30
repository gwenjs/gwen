import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import ts from "typescript";
import { expect, it } from "vitest";
import { importSpecifiers } from "./helpers/import-scan.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");

/** A module of `src`, or `{}` when it is absent: the test then fails on its assertion. */
const src = async <T>(name: string): Promise<Partial<T>> => {
  const file = `../src/${name}.js`;
  return import(/* @vite-ignore */ file).catch(() => ({}));
};
const png = () => src<typeof import("../src/drawing/png.js")>("drawing/png");
const cases = () => src<typeof import("../src/drawing/cases.js")>("drawing/cases");

function present<T>(value: T | undefined, name: string): T {
  expect(value, `${name} is exported`).toBeDefined();
  if (value === undefined) throw new Error(name);
  return value;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}

interface Png {
  readonly width: number;
  readonly height: number;
  /** `bpp` bytes for each pixel, row by row. */
  readonly pixels: Uint8Array;
  readonly bpp?: number;
  /** The filter type of each row, in turn. */
  readonly filters?: readonly number[];
  /** Depth, colour type, interlace, written as given. */
  readonly header?: readonly [number, number, number];
  readonly idats?: number;
}

function encode({ width, height, pixels, bpp = 4, filters = [0], header, idats = 1 }: Png): Buffer {
  const [depth, colour, interlace] = header ?? [8, bpp === 4 ? 6 : 2, 0];
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([depth, colour, 0, 0, interlace], 8);
  const stride = width * bpp;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const filter = filters[y % filters.length] ?? 0;
    raw[y * (stride + 1)] = filter;
    const at = (x: number, row: number): number =>
      x < 0 || row < 0 ? 0 : (pixels[row * stride + x] ?? 0);
    for (let x = 0; x < stride; x++) {
      const [a, b, c] = [at(x - bpp, y), at(x, y - 1), at(x - bpp, y - 1)];
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const predicted = [0, a, b, (a + b) >> 1, paeth][filter] ?? 0;
      raw[y * (stride + 1) + 1 + x] = at(x, y) - predicted;
    }
  }
  const packed = deflateSync(raw);
  const size = Math.ceil(packed.length / idats);
  const parts = Array.from({ length: idats }, (_, i) =>
    chunk("IDAT", packed.subarray(i * size, (i + 1) * size)),
  );
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", ihdr), ...parts, chunk("IEND", Buffer.alloc(0))]);
}

it("reads PNG", async () => {
  const readPng = present((await png()).readPng, "readPng");
  const [width, height] = [4, 10];
  for (const bpp of [3, 4]) {
    const pixels = Uint8Array.from(
      { length: width * height * bpp },
      (_, i) => (i * i * 7 + i) % 256,
    );
    const picture = readPng(
      encode({ width, height, pixels, bpp, filters: [0, 1, 2, 3, 4], idats: 3 }),
    );
    const rgba = Array.from({ length: width * height }, (_, i) => [
      ...pixels.subarray(i * bpp, i * bpp + 3),
      bpp === 4 ? (pixels[i * bpp + 3] ?? 0) : 255,
    ]).flat();
    expect([picture?.width, picture?.height, picture && [...picture.data]]).toEqual([
      width,
      height,
      rgba,
    ]);
  }
});

it("refuses other PNG data", async () => {
  const readPng = present((await png()).readPng, "readPng");
  const pixels = new Uint8Array(16).fill(9);
  const good = encode({ width: 2, height: 2, pixels });
  const refused: Record<string, Uint8Array> = {
    signature: Uint8Array.from(good, (byte, i) => (i === 1 ? 0 : byte)),
    "16-bit": encode({ width: 2, height: 2, pixels, header: [16, 6, 0] }),
    grey: encode({ width: 2, height: 2, pixels, header: [8, 0, 0] }),
    palette: encode({ width: 2, height: 2, pixels, header: [8, 3, 0] }),
    interlace: encode({ width: 2, height: 2, pixels, header: [8, 6, 1] }),
    "filter 5": encode({ width: 2, height: 2, pixels, filters: [5] }),
    "cut file": good.subarray(0, good.length - 20),
    // Byte 41 is the first of the zlib data: it cannot be inflated.
    "bad zlib data": Uint8Array.from(good, (byte, i) => (i === 41 ? 0 : byte)),
    // Byte 23 is the height: the header says 3 rows, the data holds 2.
    "short rows": encode({ width: 2, height: 2, pixels }).fill(3, 23, 24),
  };
  // No picture and no throw: `checkDrawing` makes the finding.
  const results = Object.entries(refused).map(([name, bytes]) => {
    try {
      return [name, readPng(bytes)];
    } catch (error) {
      return [name, String(error)];
    }
  });
  expect(results).toEqual(Object.keys(refused).map((name) => [name, undefined]));
});

const NAMES = [
  "size",
  "anchor",
  "anchor-outside",
  "order",
  "opacity",
  "visible",
  "round",
  "no-transform",
  "rotation",
  "scale",
  "sleep",
  "pool",
  "modal-pool",
  "equal-order",
  "half-order",
];

it("case list", async () => {
  const { CASES, shapesOf } = await cases();
  const all = present(CASES, "CASES");
  expect(all.map((each) => each.name)).toEqual(NAMES);
  const shapes = present(shapesOf, "shapesOf");
  for (const [index, { name, points }] of all.entries()) {
    expect(points.length, `${name} has points`).toBeGreaterThan(0);
    expect(shapes(index).length, `${name} shows a shape`).toBeGreaterThan(0);
  }
});

const [RED, BLUE, GREEN] = ["#c81e5a", "#1e5ac8", "#1ea05a"];

it("shapes back to front", async () => {
  const shapesOf = present((await cases()).shapesOf, "shapesOf");
  const of = (name: string) => shapesOf(NAMES.indexOf(name));
  const colours = (name: string): string[] => of(name).map((shape) => shape.color);
  // `set` is applied: a new size, a look hidden, and the same `order` keeps the last one in front.
  expect(of("size").map(({ w, h }) => [w, h])).toEqual([
    [40, 24],
    [50, 30],
  ]);
  expect(colours("equal-order")).toEqual([RED, BLUE]);
  expect(of("half-order").map((shape) => [shape.order, shape.color])).toEqual([
    [0, RED],
    [0.5, GREEN],
    [1, BLUE],
  ]);
  // Only the control look is left.
  for (const name of ["visible", "sleep", "pool", "modal-pool"]) {
    expect([name, ...colours(name)]).toEqual([name, BLUE]);
  }
  expect(of("no-transform")).toMatchObject([{ x: 400, y: 240, turn: 0, sx: 1, sy: 1 }]);
});

it("computed colours", async () => {
  const module = await cases();
  const colourAt = present(module.colourAt, "colourAt");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const pointsOf = present(module.pointsOf, "pointsOf");
  const [white, red, blue, green] = ["255,255,255", "200,30,90", "30,90,200", "30,160,90"];
  // One colour for each point of each case, in the order of its points.
  const known: Record<string, readonly string[]> = {
    size: [red, blue, white],
    anchor: [red, blue, white],
    "anchor-outside": [red, blue, white],
    order: [red, red, blue],
    // Half red over blue, half red over white, then the blue alone.
    opacity: ["115,60,145", "228,143,173", blue],
    visible: [blue, white, white],
    round: [red, red, white],
    "no-transform": [green, white],
    rotation: [red, red, white],
    scale: [red, white],
    sleep: [blue, white],
    pool: [blue, white],
    "modal-pool": [blue, white],
    "equal-order": [blue, red, blue],
    "half-order": [blue, green, red],
  };
  const drawn = NAMES.map((name, index) => [
    name,
    pointsOf(index).map(([x, y]) =>
      colourAt(shapesOf(index), x + 0.5, y + 0.5, [255, 255, 255]).join(),
    ),
  ]);
  expect(Object.fromEntries(drawn)).toEqual(known);
});

it("cases keep to no platform", async () => {
  present((await cases()).CASES, "CASES");
  const file = "src/drawing/cases.ts";
  const node = importSpecifiers(read(file)).filter(
    (specifier) => specifier.startsWith("node:") || builtinModules.includes(specifier),
  );
  expect(node).toEqual([]);
  const browser = new Set([
    "window",
    "document",
    "navigator",
    "location",
    "globalThis",
    "requestAnimationFrame",
    "devicePixelRatio",
    "innerWidth",
    "innerHeight",
    "performance",
    "Image",
    "HTMLCanvasElement",
    "OffscreenCanvas",
  ]);
  const found: string[] = [];
  const visit = (each: ts.Node): void => {
    if (ts.isIdentifier(each) && browser.has(each.text)) found.push(each.text);
    ts.forEachChild(each, visit);
  };
  visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true));
  expect(found).toEqual([]);
  expect(read(file)).not.toMatch(/renderer-(html|canvas|three)|\b(pixi|three)\b/i);
});
