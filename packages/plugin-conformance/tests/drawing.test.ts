import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { deflateSync } from "node:zlib";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { defineScene, useScenes } from "#gwen/scene";
import { startScenes, type SceneManifestRegistry } from "@gwenjs/core/testing";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  SLOW_TEST_MS,
  writeDeep,
  writeSource,
} from "./helpers/fixture.js";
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
const drawing = () => src<typeof import("../src/drawing.js")>("drawing");
const pictures = () => src<typeof import("../src/drawing/pictures.js")>("drawing/pictures");
const openFixture = fixtureOpener();

const BROWSER_GLOBALS = new Set([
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
const RENDERER_NAMES = /renderer-(html|canvas|three)|\b(pixi|three)\b/i;

/** The browser globals that `file` names in its code, comments excepted. */
function browserGlobals(file: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && BROWSER_GLOBALS.has(node.text)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true));
  return found;
}

const nodeImports = (file: string): string[] =>
  importSpecifiers(read(file)).filter(
    (specifier) => specifier.startsWith("node:") || builtinModules.includes(specifier),
  );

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

/** An image of every filter, its PNG, and the RGBA bytes that `readPng` must give. */
function sample(width: number, height: number, bpp: number) {
  const pixels = new Uint8Array(width * height * bpp);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * i * 7 + i + (i >> 8)) % 256;
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) {
    rgba.set(pixels.subarray(i * bpp, i * bpp + bpp), i * 4);
  }
  return { file: encode({ width, height, pixels, bpp, filters: [0, 1, 2, 3, 4] }), rgba };
}

it("readPng copies whole rows", async () => {
  const readPng = present((await png()).readPng, "readPng");
  for (const bpp of [4, 3]) {
    for (const [width, height] of [
      [4, 10],
      [1, 5],
    ] as const) {
      const { file, rgba } = sample(width, height, bpp);
      const set = vi.spyOn(Uint8Array.prototype, "set");
      let picture: ReturnType<typeof readPng>;
      let copies: number;
      try {
        picture = readPng(file);
        copies = set.mock.calls.length;
      } finally {
        set.mockRestore();
      }
      expect(picture && rgba.equals(picture.data), `${width}x${height}, ${bpp} bytes`).toBe(true);
      expect(copies, `copies of ${width}x${height}, ${bpp} bytes`).toBeLessThanOrEqual(height);
    }
    // A screenshot at density 2. No spy: one call a pixel would be millions of records.
    const { file, rgba } = sample(1600, 2240, bpp);
    const picture = readPng(file);
    expect([picture?.width, picture?.height]).toEqual([1600, 2240]);
    expect(picture && rgba.equals(picture.data), `1600x2240, ${bpp} bytes`).toBe(true);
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
  "rotation",
  "scale",
  "sleep",
  "pool",
  "modal-pool",
  "equal-order",
  "half-order",
  "picture-frame",
  "picture-flip-x",
  "picture-flip-y",
  "no-transform",
  "picture-tint",
  "picture-opacity",
  "picture-repeat",
  "picture-anchor",
  "picture-rotation",
  "picture-scale",
  "picture-pixelated",
  "picture-smooth",
  "picture-order",
  "reorder",
  "picture-reorder",
  "tint-turned",
  "size-none",
  "size-side",
  "size-repeat",
  "size-set",
  "picture-svg",
  "pool-no-transform",
  "modal-pool-no-transform",
  "woke",
  "reused",
  "scene-sleep",
  "picture-frame-repeat",
  "picture-late-size",
  "picture-late-frame",
  "picture-late-opacity",
  "picture-late-tint",
  "box-late-size",
  "box-late-color",
  "picture-svg-stretch",
  "picture-svg-bands",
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

it("picture case list", async () => {
  const module = await cases();
  const areaOf = present(module.areaOf, "areaOf");
  const centreOf = present(module.centreOf, "centreOf");
  expect(module.DRAWING_VIEWPORT).toEqual({ width: 800, height: 1120 });
  expect(module.CASES?.map((each) => each.name)).toEqual(NAMES);
  for (const name of ["no-transform", "pool-no-transform", "modal-pool-no-transform"]) {
    expect([name, centreOf(NAMES.indexOf(name))[0]]).toEqual([name, 400]);
  }
  expect(centreOf(NAMES.indexOf("no-transform"))).toEqual([400, 560]);
  // No two cases share a pixel, and together they own the whole screen.
  const areas = NAMES.map((_, index) => areaOf(index));
  const shared = areas.flatMap(([left, top, right, bottom], i) =>
    areas.flatMap(([l, t, r, b], j) =>
      i < j && l < right && left < r && t < bottom && top < b ? [[NAMES[i], NAMES[j]]] : [],
    ),
  );
  expect(shared).toEqual([]);
  const owned = areas.reduce(
    (sum, [left, top, right, bottom]) => sum + (right - left) * (bottom - top),
    0,
  );
  expect(owned).toBe(800 * 1120);
  // The cells fill the 7 rows: the last cell case owns its cell alone.
  expect(areaOf(NAMES.indexOf("size-set"))).toEqual([480, 960, 640, 1120]);
});

/** The colours of the two pictures, row by row: a square of `block` pixels of the file for each. */
const TEXELS = [
  [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 0],
  ],
  [
    [0, 255, 255],
    [255, 0, 255],
    [0, 0, 0],
    [255, 128, 0],
  ],
] as const;

it("the pictures are data urls of their texels", async () => {
  const all = present((await cases()).CASES, "CASES");
  const readPng = present((await png()).readPng, "readPng");
  const looks = all.flatMap((each) => each.actors).flatMap((actor) => actor.looks);
  // The SVG sheet has its own test.
  const sheets = new Map(
    looks.flatMap((look) =>
      look.image && !look.image.image.url.startsWith("data:image/svg")
        ? [[look.image.image.url, look.image.image.block] as const]
        : [],
    ),
  );
  expect([...sheets.values()].sort((a, b) => a - b)).toEqual([1, 10]);
  for (const [url, block] of sheets) {
    const [head, data = ""] = url.split(",");
    expect(head).toBe("data:image/png;base64");
    const picture = readPng(Buffer.from(data, "base64"));
    const [width, height] = [4 * block, 2 * block];
    expect([picture?.width, picture?.height]).toEqual([width, height]);
    const texels = Array.from({ length: width * height }, (_, i) => [
      ...(TEXELS[Math.floor(i / width / block)]?.[Math.floor((i % width) / block)] ?? []),
      255,
    ]).flat();
    expect(picture && [...picture.data]).toEqual(texels);
  }
});

it("the sizes of a picture", async () => {
  const shapesOf = present((await cases()).shapesOf, "shapesOf");
  const sizes = (name: string) => shapesOf(NAMES.indexOf(name)).map(({ w, h }) => [w, h]);
  const names = ["size-none", "size-side", "size-repeat", "size-set"];
  expect(Object.fromEntries(names.map((name) => [name, sizes(name)]))).toEqual({
    // The frame, then the whole file.
    "size-none": [
      [30, 10],
      [40, 20],
    ],
    // `w` with the ratio of a frame, `h` with that of the whole file.
    "size-side": [
      [60, 30],
      [80, 40],
    ],
    // `w`, none, `h`: the other side is that of one copy of 20 by 10.
    "size-repeat": [
      [80, 10],
      [20, 10],
      [20, 30],
    ],
    // After `set({ w })` and `set({ frame })`.
    "size-set": [
      [60, 30],
      [40, 40],
    ],
  });
});

it("computed colours of the pictures", async () => {
  const module = await cases();
  const colourAt = present(module.colourAt, "colourAt");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const pointsOf = present(module.pointsOf, "pointsOf");
  const [a, b, c, d, e, f, g, h] = TEXELS.flat().map((texel) => texel.join());
  const red = "200,30,90";
  const known: Record<string, readonly (string | undefined)[]> = {
    "picture-frame": [b, c, f, g],
    "picture-opacity": ["255,128,128", "255,192,128"],
    "picture-rotation": [a, h, d, e],
    "picture-scale": [a, h, d, e],
    "picture-pixelated": [a, b, g, h],
    "picture-order": [c, red, a, red, a, red],
    "size-none": [a, c, a, h],
    "size-side": [a, b, a, h],
    "size-repeat": [a, e, a, h, a, h],
    "size-set": [a, h, a, b, f],
  };
  const drawn = Object.keys(known).map((name) => {
    const index = NAMES.indexOf(name);
    const colours = pointsOf(index).map(([x, y]) =>
      colourAt(shapesOf(index), x + 0.5, y + 0.5, [255, 255, 255]).join(),
    );
    return [name, colours];
  });
  expect(Object.fromEntries(drawn)).toEqual(known);
});

/** The cases of the paint of a picture and of a later `order`, in their order. */
const PAINT = [
  "picture-flip-x",
  "picture-flip-y",
  "picture-tint",
  "picture-repeat",
  "picture-anchor",
  "picture-smooth",
  "reorder",
  "picture-reorder",
  "tint-turned",
];

it("paint and order case list", async () => {
  const module = await cases();
  const areaOf = present(module.areaOf, "areaOf");
  const all = present(module.CASES, "CASES");
  const names = all.map((each) => each.name);
  expect(names.filter((name) => PAINT.includes(name))).toEqual(PAINT);
  expect(module.DRAWING_VIEWPORT).toEqual({ width: 800, height: 1120 });
  // 35 cell cases on 7 rows of 5: `no-transform` is the 18th.
  const cells = all.filter((each) => !each.band).map((each) => each.name);
  expect([cells.length, cells.indexOf("no-transform")]).toEqual([35, 17]);
  expect(areaOf(33)).toEqual([480, 960, 640, 1120]);
  const looks = (name: string) =>
    all.find((each) => each.name === name)?.actors.flatMap((actor) => actor.looks) ?? [];
  expect(looks("picture-tint").map((look) => look.image?.tint)).toEqual(["#8080ff", "#ffffff"]);
  // The kind of each look, its `order`, then the one `set` gives it once it was on the screen.
  const orders = (name: string) =>
    looks(name).map((look) => [
      look.image ? "picture" : "box",
      (look.image ?? look.box).order,
      look.later?.order,
    ]);
  expect(orders("reorder")).toEqual([
    ["box", 1, 3],
    ["box", 2, undefined],
  ]);
  expect(orders("picture-reorder")).toEqual([
    ["picture", 1, 3],
    ["box", 2, undefined],
  ]);
});

it("computed colours of paint and order", async () => {
  const module = await cases();
  const colourAt = present(module.colourAt, "colourAt");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const pointsOf = present(module.pointsOf, "pointsOf");
  const [a, b, c, d, e, f, g, h] = TEXELS.flat().map((texel) => texel.join());
  const [red, blue] = ["200,30,90", "30,90,200"];
  const known: Record<string, readonly (string | undefined)[]> = {
    "picture-flip-x": [d, a, h, e],
    "picture-flip-y": [e, a, h, d],
    // Tinted with #8080ff above; below, a white tint changes no colour.
    "picture-tint": ["128,0,0", "0,128,0", c, "128,128,0", a, h],
    "picture-repeat": [a, d, a, h, e],
    "picture-anchor": [b, a, f, g, h, c],
    "picture-smooth": [a, b, g, h],
    // The look raised by the late `set` is in front where the two cross.
    reorder: [red, red, blue],
    "picture-reorder": [b, d, blue],
    "tint-turned": ["128,0,0", "128,64,0", "128,128,0", "0,128,255"],
  };
  const drawn = Object.keys(known).map((name) => {
    const index = NAMES.indexOf(name);
    const colours = pointsOf(index).map(([x, y]) =>
      colourAt(shapesOf(index), x + 0.5, y + 0.5, [255, 255, 255]).join(),
    );
    return [name, colours];
  });
  expect(Object.fromEntries(drawn)).toEqual(known);
});

it("every case keeps its pixel centres off the colour borders", async () => {
  const module = await cases();
  const areaOf = present(module.areaOf, "areaOf");
  const colourAt = present(module.colourAt, "colourAt");
  const distanceTo = present(module.distanceTo, "distanceTo");
  const shapesOf = present(module.shapesOf, "shapesOf");
  // WebGL2 places a corner on 1/16 of a device pixel. The limit is sampled, on a circle.
  const circle = Array.from({ length: 16 }, (_, i) => [
    Math.cos((i * Math.PI) / 8) / 16,
    Math.sin((i * Math.PI) / 8) / 16,
  ]);
  const near = NAMES.filter((_, index) => {
    const shapes = shapesOf(index);
    const soft = shapes.filter((shape) => shape.round || shape.turn !== 0);
    const colour = (x: number, y: number) => colourAt(shapes, x, y, [255, 255, 255]).join();
    const [left, top, right, bottom] = areaOf(index);
    return [1, 2].some((density) => {
      for (let py = top * density; py < bottom * density; py++) {
        for (let px = left * density; px < right * density; px++) {
          const [x, y] = [(px + 0.5) / density, (py + 0.5) / density];
          // The edge rule forgives 1 CSS px there.
          if (soft.some((shape) => Math.abs(distanceTo(shape, x, y)) <= 1)) continue;
          const centre = colour(x, y);
          if (
            circle.some(([dx = 0, dy = 0]) => colour(x + dx / density, y + dy / density) !== centre)
          )
            return true;
        }
      }
      return false;
    });
  });
  expect(near).toEqual([]);
});

it("the turned pictures turn by the angle of a 3 4 5 triangle", async () => {
  const all = present((await cases()).CASES, "CASES");
  const turned = ["picture-rotation", "tint-turned"].map((name) => {
    const each = all.find((one) => one.name === name);
    return [name, each?.actors.map((actor) => actor.turn), each?.points];
  });
  // prettier-ignore
  const points = [[-18, -26], [18, 26], [30, 10], [-30, -10]];
  expect(turned).toEqual([
    ["picture-rotation", [Math.atan(3 / 4)], points],
    ["tint-turned", [Math.atan(3 / 4)], points],
  ]);
});

const [RED, BLUE, GREEN] = ["#c81e5a", "#1e5ac8", "#1ea05a"];

it("shapes back to front", async () => {
  const shapesOf = present((await cases()).shapesOf, "shapesOf");
  const of = (name: string) => shapesOf(NAMES.indexOf(name));
  const colours = (name: string) => of(name).map((shape) => shape.color);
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
  expect(of("no-transform")).toMatchObject([{ x: 400, y: 560, turn: 0, sx: 1, sy: 1 }]);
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
    "pool-no-transform": [white, blue],
    "modal-pool-no-transform": [white, blue],
    woke: [red, blue],
    // The second life: half green over white. The place of the first one is empty.
    reused: [white, "143,208,173", blue],
  };
  const drawn = Object.keys(known).map((name) => {
    const index = NAMES.indexOf(name);
    const colours = pointsOf(index).map(([x, y]) =>
      colourAt(shapesOf(index), x + 0.5, y + 0.5, [255, 255, 255]).join(),
    );
    return [name, colours];
  });
  expect(Object.fromEntries(drawn)).toEqual(known);
});

it("scene-sleep case list", async () => {
  const { CASES, shapesOf, pointsOf, colourAt } = await cases();
  const each = present(CASES, "CASES").find((one) => one.name === "scene-sleep");
  // A red look of the scene under the page, and a blue control of the page.
  expect(
    each?.actors.map((actor) => [actor.state, actor.looks.map((look) => look.box?.color)]),
  ).toEqual([
    ["under", [RED]],
    [undefined, [BLUE]],
  ]);
  const index = NAMES.indexOf("scene-sleep");
  const shapes = present(shapesOf, "shapesOf")(index);
  expect(shapes.map((shape) => shape.color)).toEqual([BLUE]);
  const colours = present(
    pointsOf,
    "pointsOf",
  )(index).map(([x, y]) =>
    present(colourAt, "colourAt")(shapes, x + 0.5, y + 0.5, [255, 255, 255]).join(),
  );
  expect(colours).toEqual(["255,255,255", "30,90,200"]);
});

it("cases keep to no platform", async () => {
  present((await cases()).CASES, "CASES");
  const file = "src/drawing/cases.ts";
  expect(nodeImports(file)).toEqual([]);
  expect(browserGlobals(file)).toEqual([]);
  expect(read(file)).not.toMatch(RENDERER_NAMES);
});

it("drawing entries are exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./drawing"], {
    types: "./dist/drawing.d.ts",
    import: "./dist/drawing.js",
  });
  expect(read("vite.config.ts")).toContain("src/drawing.ts");
  expect(snapshot).toHaveProperty(["./drawing", "values"], ["DRAWING_VIEWPORT", "checkDrawing"]);
  const node = await drawing();
  expect(node.DRAWING_VIEWPORT).toEqual({ width: 800, height: 1120 });
  expect(node.checkDrawing).toBeTypeOf("function");
});

/** `entry` and every file of `src` it reaches by a relative import. */
function reached(entry: string, seen = new Set<string>()): Set<string> {
  const file = `src/${entry}`;
  expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const specifier of importSpecifiers(read(file))) {
    if (!specifier.startsWith(".")) continue;
    reached(path.join(path.dirname(entry), specifier.replace(/\.js$/, ".ts")), seen);
  }
  return seen;
}

it("platforms", () => {
  const node = [...reached("drawing.ts")];
  expect(node.flatMap(browserGlobals)).toEqual([]);
  // The files of the drawing suite: a shared table may hold the English word "three".
  for (const file of node.filter((each) => each.startsWith("src/drawing"))) {
    expect(read(file), file).not.toMatch(RENDERER_NAMES);
  }
});

const [WIDTH, HEIGHT] = [800, 1120];
const white = (): Uint8Array => new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
const clear = (): Uint8Array => new Uint8Array(WIDTH * HEIGHT * 4);
const screen = (pixels: Uint8Array): Buffer => encode({ width: WIDTH, height: HEIGHT, pixels });
const dataUrl = (png: Buffer): string => `data:image/png;base64,${png.toString("base64")}`;

/** A page whose reference and screenshot are the PNG files given. */
function page(reference: Buffer, shot: Buffer, density = 1) {
  const state = {
    page: true,
    width: WIDTH,
    height: HEIGHT,
    density,
    reference: dataUrl(reference),
  };
  return {
    evaluate: () => Promise.resolve(state),
    screenshot: () => Promise.resolve(shot),
  };
}

const refusal = (message: string) => [
  { code: "CONFORMANCE:DRAWING", message, hint: expect.any(String) },
];

it("wrong reference", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  // The reference and the screen agree, on nothing: only the computed points can tell.
  const findings = await checkDrawing(page(screen(clear()), screen(white())), { density: 1 });
  expect(findings.map((finding) => finding.message.split(" at ")[0])).toEqual(
    NAMES.map((name) => `case "${name}": the reference is wrong`),
  );
  // The first computed point of the first case, in CSS pixels.
  expect(findings[0]?.message).toBe('case "size": the reference is wrong at (45, 80)');
  // The renderer draws none of the reference: the hint does not send its author to it.
  expect([...new Set(findings.map((finding) => finding.hint))]).toEqual([
    "The canvas of the browser or the suite is at fault, not your renderer.",
  ]);
});

/** A reference right at the computed points and clear elsewhere, and the screen it gives. */
async function agreeing(density = 1) {
  const module = await cases();
  const colourAt = present(module.colourAt, "colourAt");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const pointsOf = present(module.pointsOf, "pointsOf");
  const [width, height] = [WIDTH * density, HEIGHT * density];
  const reference = new Uint8Array(width * height * 4);
  const shot = new Uint8Array(width * height * 4).fill(255);
  for (const index of NAMES.keys()) {
    for (const [x, y] of pointsOf(index)) {
      const half = 0.5 / density;
      const rgb = colourAt(shapesOf(index), x + half, y + half, [255, 255, 255]);
      const at = (y * width + x) * density * 4;
      reference.set([...rgb, 255], at);
      shot.set([...rgb, 255], at);
    }
  }
  return { width, height, reference, shot };
}

it("tolerance", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  const { reference, shot } = await agreeing();
  const off = (by: number): Buffer => {
    const copy = shot.slice();
    copy[(5 * WIDTH + 7) * 4] = 255 - by;
    return screen(copy);
  };
  expect(await checkDrawing(page(screen(reference), off(24)), { density: 1 })).toEqual([]);
  expect(await checkDrawing(page(screen(reference), off(25)), { density: 1 })).toEqual(
    refusal('case "picture-svg-stretch": 1 pixel differs from the reference, the first at (7, 5)'),
  );
});

it(
  "one case owns each pixel",
  async () => {
    const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
    // [density, x, y, owner], in device pixels: both sides of each limit between two cases, and
    // the top of a cell that gives a band.
    const pixels = [
      [1, 330, 519, "pool-no-transform"],
      [1, 330, 520, "no-transform"],
      [1, 330, 599, "no-transform"],
      [1, 330, 600, "modal-pool-no-transform"],
      [1, 650, 160, "sleep"],
      [1, 650, 279, "sleep"],
      [1, 650, 280, "woke"],
      [1, 10, 320, "pool"],
      [1, 10, 439, "pool"],
      [1, 10, 440, "reused"],
      [1, 479, 960, "size-repeat"],
      [1, 480, 960, "size-set"],
      [1, 639, 960, "size-set"],
      [1, 640, 960, "picture-svg"],
      [1, 799, 1119, "picture-svg"],
      [2, 660, 1039, "pool-no-transform"],
      [2, 660, 1040, "no-transform"],
    ] as const;
    const pictures = [await agreeing(1), await agreeing(2)] as const;
    const found = [];
    for (const [density, x, y] of pixels) {
      const { width, height, reference, shot } = pictures[density - 1] ?? pictures[0];
      const off = shot.slice();
      off[(y * width + x) * 4] = 0;
      const target = page(
        encode({ width, height, pixels: reference }),
        encode({ width, height, pixels: off }),
        density,
      );
      found.push(await checkDrawing(target, { density }));
    }
    expect(found).toEqual(
      pixels.map(([, x, y, name]) =>
        refusal(`case "${name}": 1 pixel differs from the reference, the first at (${x}, ${y})`),
      ),
    );
  },
  SLOW_TEST_MS,
);

type Mix = (from: number, to: number, at: number) => number;

const srgb: Mix = (from, to, at) => from + (to - from) * at;
const toLight = (value: number): number =>
  value <= 10 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4;
const toSrgb = (light: number): number =>
  light <= 0.0031308 ? light * 3294.6 : (1.055 * light ** (1 / 2.4) - 0.055) * 255;
const linear: Mix = (from, to, at) => toSrgb(srgb(toLight(from), toLight(to), at));
const hard: Mix = (from, to, at) => (at < 0.5 ? from : to);

/**
 * Draws `picture-smooth` on `pixels` from its data: the picture of 4 by 2 texels at 120 by 60,
 * its box at (20, 850).
 */
function smoothed(pixels: Uint8Array, mix: Mix, mirrored = false): Uint8Array {
  const copy = pixels.slice();
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 120; x++) {
      const u = mirrored ? 119.5 - x : x + 0.5;
      const [tx, ty] = [
        Math.min(3, Math.max(0, u / 30 - 0.5)),
        Math.min(1, Math.max(0, (y + 0.5) / 30 - 0.5)),
      ];
      const [x0, y0] = [Math.floor(tx), Math.floor(ty)];
      const texel = (column: number, row: number, channel: number): number =>
        TEXELS[Math.min(1, row)]?.[Math.min(3, column)]?.[channel] ?? 0;
      const rgb = [0, 1, 2].map((channel) => {
        const line = (row: number): number =>
          mix(texel(x0, row, channel), texel(x0 + 1, row, channel), tx - x0);
        return Math.round(mix(line(y0), line(y0 + 1), ty - y0));
      });
      copy.set([...rgb, 255], ((850 + y) * WIDTH + 20 + x) * 4);
    }
  }
  return copy;
}

it(
  "a smooth picture between its texels",
  async () => {
    const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
    const { reference, shot } = await agreeing();
    const bilinear = screen(smoothed(reference, srgb));
    const check = (pixels: Uint8Array) =>
      checkDrawing(page(bilinear, screen(pixels)), { density: 1 });
    expect(await check(smoothed(shot, srgb))).toEqual([]);
    expect(await check(smoothed(shot, linear))).toEqual([]);
    for (const wrong of [smoothed(shot, hard), smoothed(shot, srgb, true)]) {
      const findings = await check(wrong);
      expect(findings.map((finding) => finding.message.split(":")[0])).toEqual([
        'case "picture-smooth"',
      ]);
    }
    /** One channel of one pixel of the bilinear picture, changed. */
    const touched = (x: number, y: number, channel: number, value: number): Uint8Array => {
      const copy = smoothed(shot, srgb);
      copy[(y * WIDTH + x) * 4 + channel] = value;
      return copy;
    };
    const one = (x: number, y: number) =>
      refusal(
        `case "picture-smooth": 1 pixel differs from the reference, the first at (${x}, ${y})`,
      );
    // Midway between red and green: 25 from red passes, 24 from red is a hard pixel.
    expect(await check(touched(49, 854, 0, 230))).toEqual([]);
    expect(await check(touched(49, 854, 0, 231))).toEqual(one(49, 854));
    // No texel around has blue: 24 passes, 25 is outside.
    expect(await check(touched(40, 854, 2, 24))).toEqual([]);
    expect(await check(touched(40, 854, 2, 25))).toEqual(one(40, 854));
  },
  SLOW_TEST_MS,
);

it("refused screenshot", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  const good = screen(white());
  const bad = Buffer.from("not a PNG");
  const small = encode({ width: 2, height: 2, pixels: new Uint8Array(16) });
  const check = (reference: Buffer, shot: Buffer) =>
    checkDrawing(page(reference, shot), { density: 1 }).catch((error: unknown) => String(error));
  expect(await check(good, bad)).toEqual(refusal("the screenshot is not a PNG that can be read"));
  expect(await check(good, small)).toEqual(refusal("the screenshot is 2x2"));
  const reference = refusal("the reference of the page is not a PNG of the viewport");
  expect(await check(bad, good)).toEqual(reference);
  expect(await check(small, good)).toEqual(reference);
});

it("density other than 1 or 2", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  for (const density of [0, 1.5, 3]) {
    const findings = await checkDrawing(page(screen(clear()), screen(white()), density), {
      density,
    });
    expect(findings).toEqual(refusal(`density ${density} is not 1 or 2`));
  }
});

it(
  "test files import the drawing entries",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { checkDrawing } from "@gwenjs/plugin-conformance/drawing";',
      "export { checkDrawing };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/drawing.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    // The entry is for tests: `src` may not import it.
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

it("drawing page entry is exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./drawing-page"], {
    types: "./dist/drawing-page.d.ts",
    import: "./dist/drawing-page.js",
  });
  expect(read("vite.config.ts")).toContain("src/drawing-page.ts");
  expect(snapshot).toHaveProperty(["./drawing-page", "values"], ["drawingPage"]);
  const page = await src<typeof import("../src/drawing-page.js")>("drawing-page");
  expect(Object.keys(page)).toEqual(["drawingPage"]);
  expect(page.drawingPage).toBeTypeOf("function");
});

it(
  "the drawing page entered again sets nothing on the looks it left",
  async () => {
    const { drawingPage } = await src<typeof import("../src/drawing-page.js")>("drawing-page");
    const page = present(drawingPage, "drawingPage");
    let visit = 1;
    // Each late `set`, of `order` 3: the visit that made the look, then the one that calls it.
    const late: [made: number, called: number][] = [];
    const look = () => {
      const made = visit;
      return {
        set: ({ order }: { readonly order?: number }) => {
          if (order === 3) late.push([made, visit]);
        },
      };
    };
    const engine = await createEngine({ maxEntities: 256 });
    // A display frame of the page is a frame of the engine.
    vi.stubGlobal("requestAnimationFrame", (next: () => void) => {
      setImmediate(() => void engine.advance(1 / 60).then(next));
    });
    vi.stubGlobal("__gwenDrawing", undefined);
    const drawn = (page: object) => "__gwenDrawing" in page && page.__gwenDrawing;
    const ready = () => vi.waitFor(() => expect(drawn(globalThis)).toBe(true), { timeout: 10_000 });
    try {
      const visual = { useBox: look, useImage: look, preloadImage: () => Promise.resolve() };
      const Main = defineScene("drawing-again-main", page(visual));
      const Away = defineScene("drawing-again-away", () => {});
      const Cover = defineScene("drawing-cover", () => {}, { overlay: "modal" });
      const Under = defineScene("drawing-under", page(visual), { keepAlive: true });
      const manifest = (registry: SceneManifestRegistry) => {
        for (const scene of [Main, Away, Cover, Under]) registry.register(scene);
      };
      await startScenes(engine, manifest, Main.sceneName);
      await ready();
      await engine.run(() => useScenes().replace(Away.sceneName));
      visit = 2;
      Object.assign(globalThis, { __gwenDrawing: undefined });
      await engine.run(() => useScenes().replace(Main.sceneName));
      await ready();
      // `reorder` and `picture-reorder`, once for each visit.
      expect(late).toEqual([
        [1, 1],
        [1, 1],
        [2, 2],
        [2, 2],
      ]);
    } finally {
      await engine.stop();
      vi.unstubAllGlobals();
    }
  },
  SLOW_TEST_MS,
);

it("late set case list", async () => {
  const module = await cases();
  const all = present(module.CASES, "CASES");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const late = all.slice(-8, -2);
  const looks = (each: (typeof late)[number]) => each.actors.flatMap((actor) => actor.looks);
  // The name, the side of the band, and what `set` gets once the look was on the screen.
  expect(
    late.map((each) => [
      each.name,
      each.band && Math.abs(each.band[1]),
      looks(each).map((look) => look.later),
    ]),
  ).toEqual([
    ["picture-late-size", 60, [{ w: 60 }]],
    ["picture-late-frame", 60, [{ frame: [0, 0, 20, 20] }]],
    ["picture-late-opacity", 60, [{ opacity: 0.5 }]],
    ["picture-late-tint", 60, [{ tint: "#8080ff" }]],
    ["box-late-size", 60, [{ w: 60, h: 30 }]],
    ["box-late-color", 60, [{ color: GREEN }]],
  ]);
  // The two size cases give `w` and never `h`.
  const sides = late.slice(0, 2).flatMap(looks);
  expect(sides.map(({ image, set }) => [typeof image?.w, image?.h, set])).toEqual([
    ["number", undefined, undefined],
    ["number", undefined, undefined],
  ]);
  const shown = late.map(({ name }) => {
    const [shape] = shapesOf(NAMES.indexOf(name));
    const paint = shape?.color ?? shape?.picture.tint;
    return [name, shape?.w, shape?.h, shape?.alpha, paint, shape?.picture?.frame];
  });
  const whole = [0, 0, 40, 20];
  expect(shown).toEqual([
    ["picture-late-size", 60, 30, 1, undefined, whole],
    ["picture-late-frame", 32, 32, 1, undefined, [0, 0, 20, 20]],
    ["picture-late-opacity", 60, 30, 0.5, undefined, whole],
    ["picture-late-tint", 60, 30, 1, [128, 128, 255], whole],
    ["box-late-size", 60, 30, 1, RED, undefined],
    ["box-late-color", 60, 30, 1, GREEN, undefined],
  ]);
});

it(
  "the drawing page sets each late change once the pictures loaded",
  async () => {
    const { drawingPage } = await src<typeof import("../src/drawing-page.js")>("drawing-page");
    const page = present(drawingPage, "drawingPage");
    const sets: object[] = [];
    const look = () => ({ set: (change: object) => void sets.push(change) });
    // The pictures load when the test says.
    const loads: (() => void)[] = [];
    const preloadImage = () => new Promise<void>((done) => loads.push(done));
    const engine = await createEngine({ maxEntities: 256 });
    // A display frame of the page is a frame of the engine.
    vi.stubGlobal("requestAnimationFrame", (next: () => void) => {
      setImmediate(() => void engine.advance(1 / 60).then(next));
    });
    vi.stubGlobal("__gwenDrawing", undefined);
    const state = (page: object) => "__gwenDrawing" in page && page.__gwenDrawing;
    const reaches = (wanted: unknown) =>
      vi.waitFor(() => expect(state(globalThis)).toBe(wanted), { timeout: 10_000 });
    const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
    try {
      const visual = { useBox: look, useImage: look, preloadImage };
      const Main = defineScene("drawing-late-main", page(visual));
      const Cover = defineScene("drawing-cover", () => {}, { overlay: "modal" });
      const Under = defineScene("drawing-under", page(visual), { keepAlive: true });
      const manifest = (registry: SceneManifestRegistry) => {
        for (const scene of [Main, Cover, Under]) registry.register(scene);
      };
      await startScenes(engine, manifest, Main.sceneName);
      await reaches("pictures");
      expect(loads.length).toBe(5);
      const before = sets.length;
      // One picture is still loading: no late change yet.
      loads[0]?.();
      for (let i = 0; i < 10; i++) await frame();
      expect(sets.slice(before)).toEqual([]);
      for (const load of loads.slice(1)) load();
      await reaches(true);
      expect(sets.slice(before)).toEqual([
        { order: 3 },
        { order: 3 },
        { w: 60 },
        { frame: [0, 0, 20, 20] },
        { opacity: 0.5 },
        { tint: "#8080ff" },
        { w: 60, h: 30 },
        { color: GREEN },
      ]);
    } finally {
      await engine.stop();
      vi.unstubAllGlobals();
    }
  },
  SLOW_TEST_MS,
);

it("the drawing page keeps to the browser", () => {
  const files = [...reached("drawing-page.ts")];
  expect(files.flatMap(nodeImports)).toEqual([]);
  for (const file of files.filter((each) => each.startsWith("src/drawing"))) {
    expect(read(file), file).not.toMatch(RENDERER_NAMES);
  }
});

it(
  "test files import the drawing page entry",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { drawingPage } from "@gwenjs/plugin-conformance/drawing-page";',
      "export { drawingPage };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/drawing.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    // The entry is for tests: `src` may not import it
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

it("a page with no drawingPage says how to fix it", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  const state = { page: false, width: WIDTH, height: HEIGHT, density: 1, reference: "" };
  const target = {
    evaluate: () => Promise.resolve(state),
    screenshot: () => Promise.resolve(screen(white())),
  };
  const [finding] = await checkDrawing(target, { density: 1 });
  expect(finding?.hint).toContain('the scene "drawing-cover"');
  expect(finding?.hint).toContain('{ overlay: "modal" }');
  expect(finding?.hint).not.toContain("drawingCover");
});

it("the README names the drawing suite", () => {
  const readme = read("README.md");
  for (const name of [
    "`@gwenjs/plugin-conformance/drawing`",
    "`@gwenjs/plugin-conformance/drawing-page`",
    "`checkDrawing`",
    "`drawingPage(visual)`",
  ]) {
    expect(readme).toContain(name);
  }
});

/** The looks of the case `picture-svg`, each with its actor. */
async function svgLooks() {
  const all = present((await cases()).CASES, "CASES");
  const actors = all.find((each) => each.name === "picture-svg")?.actors ?? [];
  return actors.flatMap((actor) =>
    actor.looks.flatMap((look) => (look.image ? [{ actor, look: look.image }] : [])),
  );
}

it("the SVG case is the last cell", async () => {
  const module = await cases();
  const areaOf = present(module.areaOf, "areaOf");
  const all = present(module.CASES, "CASES");
  const cells = all.filter((each) => !each.band).map((each) => each.name);
  expect({
    cells: cells.length,
    last: cells.at(-1),
    index: all.findIndex((each) => each.name === "picture-svg"),
    area: areaOf(34),
    eighteenth: all[17]?.name,
  }).toEqual({
    cells: 35,
    last: "picture-svg",
    index: 34,
    area: [640, 960, 800, 1120],
    eighteenth: "no-transform",
  });
});

/** The attributes of the root of the SVG file of `url`, and of each of its squares. */
function svgOf(url = "") {
  const file = decodeURIComponent(url.split(",")[1] ?? "");
  const attributes = (tag: string): Record<string, string> =>
    Object.fromEntries(
      [...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name = "", value = ""]) => [name, value]),
    );
  return {
    root: attributes(/^<svg[^>]*>/.exec(file)?.[0] ?? ""),
    squares: [...file.matchAll(/<rect[^>]*>/g)].map(([tag]) => attributes(tag)),
  };
}

/** The squares of the sheet, as an SVG file writes them. */
const SQUARES = TEXELS.flatMap((row, y) =>
  row.map((rgb, x) => ({
    x: `${x * 10}`,
    y: `${y * 10}`,
    width: "10",
    height: "10",
    fill: `rgb(${rgb.join()})`,
  })),
);

it("the SVG picture says no size and holds the squares of the sheet", async () => {
  const sheets = new Set((await svgLooks()).map(({ look }) => look.image));
  expect([...sheets].map((sheet) => [sheet.block, sheet.url.split(",")[0]])).toEqual([
    [10, "data:image/svg+xml"],
  ]);
  const { root, squares } = svgOf([...sheets][0]?.url);
  expect([root["width"], root["height"], root["viewBox"], root["shape-rendering"]]).toEqual([
    undefined,
    undefined,
    "0 0 40 20",
    "crispEdges",
  ]);
  expect(squares).toEqual(SQUARES);
});

it("sized SVG pictures hold the squares", async () => {
  const { PICTURES, SHEET } = await pictures();
  const sized = present(PICTURES, "PICTURES").filter(
    ({ url }) => url.startsWith("data:image/svg") && "width" in svgOf(url).root,
  );
  const found = sized.map(({ url, block, reference }) => {
    const { root, squares } = svgOf(url);
    const { width, height, viewBox, preserveAspectRatio } = root;
    const size = [width, height, viewBox, preserveAspectRatio, root["shape-rendering"]];
    return { block, sheet: reference === SHEET, size, squares };
  });
  expect(found).toEqual(
    ["0 0 40 20", "10 0 20 20"].map((viewBox) => ({
      block: 10,
      sheet: true,
      size: ["40", "20", viewBox, undefined, "crispEdges"],
      squares: SQUARES,
    })),
  );
});

/** The box of each shape, in CSS pixels of the screen. */
const boxesOf = (shapes: ReadonlyArray<Record<"x" | "y" | "left" | "top" | "w" | "h", number>>) =>
  shapes.map(
    ({ x, y, left, top, w, h }) => [x + left, y + top, x + left + w, y + top + h] as const,
  );

/** The pairs of `boxes` that share a pixel. */
const overlapsOf = (boxes: ReturnType<typeof boxesOf>) =>
  boxes.flatMap(([left, top, right, bottom], i) =>
    boxes.flatMap(([l, t, r, b], j) =>
      i < j && l < right && left < r && t < bottom && top < b ? [[i, j]] : [],
    ),
  );

const STRETCHED = ["picture-svg-stretch", "picture-svg-bands"];

it("stretch cases are in size bands", async () => {
  const all = present((await cases()).CASES, "CASES");
  expect({
    last: all.slice(-2).map(({ name, band }) => [name, band]),
    cells: all.filter((each) => !each.band).length,
  }).toEqual({
    last: [
      ["picture-svg-stretch", ["size", -60]],
      ["picture-svg-bands", ["size", 60]],
    ],
    cells: 35,
  });
});

it("each stretch case shows file and frame", async () => {
  const module = await cases();
  const areaOf = present(module.areaOf, "areaOf");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const shown = STRETCHED.map((name) =>
    shapesOf(NAMES.indexOf(name)).map(({ w, h, picture }) => ({
      size: [w, h],
      frame: picture?.frame,
      hard: picture?.pixelated,
      viewBox: svgOf(picture?.sheet.url).root["viewBox"],
    })),
  );
  expect(shown).toEqual(
    ["0 0 40 20", "10 0 20 20"].map((viewBox) => [
      // The whole file at a ratio of 4, then a square of it at a ratio of 2.
      { size: [80, 20], frame: [0, 0, 40, 20], hard: true, viewBox },
      { size: [60, 30], frame: [0, 0, 20, 20], hard: true, viewBox },
    ]),
  );
  for (const name of STRETCHED) {
    const index = NAMES.indexOf(name);
    const boxes = boxesOf(shapesOf(index));
    const [left, top, right, bottom] = areaOf(index);
    // In the band, and off the pixel (0, 0) that `checkDrawing` reads as the background.
    const out = boxes.filter(
      ([l, t, r, b]) => l < left || t < top || r > right || b > bottom || (l < 1 && t < 1),
    );
    expect([name, out, overlapsOf(boxes)]).toEqual([name, [], []]);
  }
});

it("colours of stretched SVG files", async () => {
  const module = await cases();
  const colourAt = present(module.colourAt, "colourAt");
  const distanceTo = present(module.distanceTo, "distanceTo");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const pointsOf = present(module.pointsOf, "pointsOf");
  const white = [255, 255, 255] as const;
  // For each actor, at each of its points: the colour, and that of a draw that keeps the ratio of
  // the file. Such a draw fits the `viewBox` in the whole file at its new size, then takes the
  // frame of it.
  const drawn = STRETCHED.map((name) => {
    const index = NAMES.indexOf(name);
    const shapes = shapesOf(index);
    return shapes.map((shape) =>
      pointsOf(index)
        .map(([x, y]) => [x + 0.5, y + 0.5] as const)
        .filter(([x, y]) => distanceTo(shape, x, y) < 0)
        .map(([x, y]) => {
          const box = svgOf(shape.picture?.sheet.url).root["viewBox"]?.split(" ").map(Number);
          const [vx = 0, vy = 0, vw = 0, vh = 0] = box ?? [];
          const [fx, fy, fw, fh] = shape.picture?.frame ?? [0, 0, 0, 0];
          const [kx, ky] = [shape.w / fw, shape.h / fh];
          const [width, height] = [40 * kx, 20 * ky];
          const scale = Math.min(width / vw, height / vh);
          const u = fx * kx + x - (shape.x + shape.left);
          const v = fy * ky + y - (shape.y + shape.top);
          const px = (u - (width - vw * scale) / 2) / scale + vx;
          const py = (v - (height - vh * scale) / 2) / scale + vy;
          const inFile = u < width && v < height;
          const texel = TEXELS[Math.floor(py / 10)]?.[Math.floor(px / 10)];
          const kept = (inFile ? texel : undefined) ?? white;
          return [colourAt(shapes, x, y, white).join(), kept.join()];
        }),
    );
  });
  const [a, , , , e, f, g, h] = TEXELS.flat().map((texel) => texel.join());
  const none = white.join();
  // One list for each actor: the whole file, then the frame.
  const known = [
    [
      [a, none],
      [g, h],
    ],
    [
      [a, none],
      [f, e],
    ],
  ];
  expect(drawn).toEqual([known, known]);
});

it("the SVG case shows the file at every size, framed and repeated", async () => {
  const module = await cases();
  const colourAt = present(module.colourAt, "colourAt");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const pointsOf = present(module.pointsOf, "pointsOf");
  const index = NAMES.indexOf("picture-svg");
  const shapes = shapesOf(index);
  expect(shapes.map(({ w, h, picture }) => [w, h, picture?.frame, picture?.copy])).toEqual([
    // No size given, `w` and `h` of another scale, a frame, a repeat.
    [40, 20, [0, 0, 40, 20], [40, 20]],
    [60, 40, [0, 0, 40, 20], [60, 40]],
    [40, 40, [10, 0, 20, 20], [40, 40]],
    [80, 40, [0, 0, 40, 20], [40, 20]],
  ]);
  const boxes = boxesOf(shapes);
  const outside = boxes.filter(
    ([left, top, right, bottom]) => left < 640 || top < 960 || right > 800 || bottom > 1120,
  );
  expect(outside).toEqual([]);
  expect(overlapsOf(boxes)).toEqual([]);
  const [a, b, c, , , , g, h] = TEXELS.flat().map((texel) => texel.join());
  const colours = pointsOf(index).map(([x, y]) =>
    colourAt(shapes, x + 0.5, y + 0.5, [255, 255, 255]).join(),
  );
  // Two points for each actor.
  expect(colours).toEqual([a, h, b, h, b, g, c, h]);
});

/** Runs the script of `checkDrawing` on a fake page: the files it loads, and those it draws. */
async function referenceFiles(): Promise<{ loaded: string[]; drawn: (string | undefined)[] }> {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  let script = "";
  const target = {
    evaluate: (given: string) => Promise.resolve(void (script = given)),
    screenshot: () => Promise.resolve(screen(white())),
  };
  await checkDrawing(target, { density: 1 });
  const loaded: string[] = [];
  const drawn: (string | undefined)[] = [];
  class Picture {
    url = "";
    set src(url: string) {
      loaded.push((this.url = url));
    }
    decode = () => Promise.resolve();
  }
  const ignore = (): void => {};
  const context = {
    setTransform: ignore,
    translate: ignore,
    rotate: ignore,
    scale: ignore,
    beginPath: ignore,
    ellipse: ignore,
    rect: ignore,
    fill: ignore,
    putImageData: ignore,
    getImageData: () => ({ data: new Uint8Array(0) }),
    // A tile is drawn too: only the files are counted.
    drawImage: (source: unknown) => {
      if (source === undefined) drawn.push(undefined);
      if (source instanceof Picture) drawn.push(source.url);
    },
  };
  await runInNewContext(script, {
    __gwenDrawing: true,
    devicePixelRatio: 1,
    innerWidth: WIDTH,
    innerHeight: HEIGHT,
    setTimeout: ignore,
    requestAnimationFrame: (next: () => void) => setImmediate(next),
    Image: Picture,
    document: { createElement: () => ({ getContext: () => context, toDataURL: () => "" }) },
  });
  return { loaded, drawn };
}

it("the reference draws the SVG case from the PNG of its squares", async () => {
  const shapesOf = present((await cases()).shapesOf, "shapesOf");
  const pictures = NAMES.flatMap((_, index) => shapesOf(index)).filter((shape) => shape.picture);
  const svg = shapesOf(NAMES.indexOf("picture-svg"));
  expect(svg.map((shape) => shape.picture?.sheet.block)).toEqual([10, 10, 10, 10]);
  const { loaded, drawn } = await referenceFiles();
  // The plain PNG files only: the reference would size the SVG as a faulty renderer does.
  expect(loaded.map((url) => url.split(",")[0])).toEqual([
    "data:image/png;base64",
    "data:image/png;base64",
  ]);
  expect(drawn).toHaveLength(pictures.length);
  expect(drawn.filter((url) => url === undefined || !loaded.includes(url))).toEqual([]);
});

it("a wrong pixel of the SVG case names it", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  const { reference, shot } = await agreeing();
  shot[(1110 * WIDTH + 650) * 4] = 0;
  expect(await checkDrawing(page(screen(reference), screen(shot)), { density: 1 })).toEqual(
    refusal('case "picture-svg": 1 pixel differs from the reference, the first at (650, 1110)'),
  );
});

it("stretch cases have PNG references", async () => {
  const shapesOf = present((await cases()).shapesOf, "shapesOf");
  const shapes = STRETCHED.flatMap((name) => shapesOf(NAMES.indexOf(name)));
  expect(shapes.map(({ picture }) => picture?.sheet.reference?.url.split(",")[0])).toEqual(
    Array.from({ length: 4 }, () => "data:image/png;base64"),
  );
  const { loaded } = await referenceFiles();
  expect(loaded.filter((url) => !url.startsWith("data:image/png"))).toEqual([]);
});

it("stretch case wrong pixel", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  const { reference, shot } = await agreeing();
  const found = [];
  // A pixel of each band, beside its actors.
  for (const y of [30, 150]) {
    const off = shot.slice();
    off[(y * WIDTH + 150) * 4] = 0;
    found.push(await checkDrawing(page(screen(reference), screen(off)), { density: 1 }));
  }
  expect(found).toEqual(
    STRETCHED.map((name, i) =>
      refusal(
        `case "${name}": 1 pixel differs from the reference, the first at (150, ${30 + i * 120})`,
      ),
    ),
  );
});

it(
  "preloads three SVG pictures",
  async () => {
    const { drawingPage } = await src<typeof import("../src/drawing-page.js")>("drawing-page");
    const page = present(drawingPage, "drawingPage");
    const urls: string[] = [];
    const look = () => ({ set: () => {} });
    const visual = {
      useBox: look,
      useImage: look,
      preloadImage: ({ url }: { readonly url: string }) => Promise.resolve(void urls.push(url)),
    };
    const engine = await createEngine({ maxEntities: 256 });
    // A display frame of the page is a frame of the engine.
    vi.stubGlobal("requestAnimationFrame", (next: () => void) => {
      setImmediate(() => void engine.advance(1 / 60).then(next));
    });
    vi.stubGlobal("__gwenDrawing", undefined);
    try {
      const Main = defineScene("drawing-preload-main", page(visual));
      const Cover = defineScene("drawing-cover", () => {}, { overlay: "modal" });
      const Under = defineScene("drawing-under", page(visual), { keepAlive: true });
      const manifest = (registry: SceneManifestRegistry) => {
        for (const scene of [Main, Cover, Under]) registry.register(scene);
      };
      await startScenes(engine, manifest, Main.sceneName);
      const state = (page: object) => "__gwenDrawing" in page && page.__gwenDrawing;
      await vi.waitFor(() => expect(state(globalThis)).toBe(true), { timeout: 10_000 });
      expect(urls.map((url) => url.split(",")[0])).toEqual([
        "data:image/png;base64",
        "data:image/png;base64",
        "data:image/svg+xml",
        "data:image/svg+xml",
        "data:image/svg+xml",
      ]);
      expect(
        urls.slice(2).map((url) => [svgOf(url).root["width"], svgOf(url).root["viewBox"]]),
      ).toEqual([
        [undefined, "0 0 40 20"],
        ["40", "0 0 40 20"],
        ["40", "10 0 20 20"],
      ]);
      const [svg] = await svgLooks();
      expect(urls[2]).toBe(svg?.look.image.url);
    } finally {
      await engine.stop();
      vi.unstubAllGlobals();
    }
  },
  SLOW_TEST_MS,
);
