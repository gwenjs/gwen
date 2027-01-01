// @vitest-environment happy-dom
/**
 * What the painter asks of a 2D context. It needs no engine and no renderer.
 * `packages/vite/tests/browser/backdrop-painter.pw.ts` reads the pixels.
 */
import type { TileGrid } from "@gwenjs/schema";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as renderer from "../src/index.js";
import type {
  Backdrop,
  BackdropCell,
  BackdropGrid,
  BackdropPainter,
  BackdropView,
} from "../src/index.js";

/** One picture drawn on a canvas: from where, and the numbers after it. */
interface Drawn {
  readonly on: HTMLCanvasElement;
  readonly source: unknown;
  readonly at: readonly number[];
  readonly alpha: number;
  readonly smooth: boolean;
}

let drawn: Drawn[] = [];
/** How the contexts were turned and placed. */
let calls: unknown[][] = [];
/** The canvases that the browser refuses to draw. */
let refused: unknown;
/** A 2D context that draws nothing and says what it is asked. */
function contextOf(canvas: HTMLCanvasElement): object {
  const made = {
    canvas,
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    save: () => void calls.push(["save"]),
    restore: () => void calls.push(["restore"]),
    translate: (...by: number[]) => void calls.push(["translate", ...by]),
    rotate: (...by: number[]) => void calls.push(["rotate", ...by]),
    scale: (...by: number[]) => void calls.push(["scale", ...by]),
    clearRect: () => {},
    drawImage(source: unknown, ...at: number[]) {
      if (source === refused) throw new Error("the browser refuses it");
      const { globalAlpha: alpha, imageSmoothingEnabled: smooth } = made;
      drawn.push({ on: canvas, source, at, alpha, smooth });
    },
  };
  return made;
}

const real = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
beforeEach(() => {
  drawn = [];
  calls = [];
  refused = undefined;
  const contexts = new WeakMap<HTMLCanvasElement, object>();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value(this: HTMLCanvasElement) {
      const context = contexts.get(this) ?? contextOf(this);
      contexts.set(this, context);
      return context;
    },
  });
});
afterEach(() => {
  if (real) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", real);
});

const VIEW: BackdropView = {
  x: 0,
  y: 0,
  zoom: 1,
  density: 1,
  width: 400,
  height: 300,
  angle: 0,
};

function open() {
  const painter = renderer.createBackdropPainter?.();
  const screen = document.createElement("canvas");
  const context = screen.getContext("2d");
  if (context === null) throw new Error("no context");
  /** What one picture of the game draws on the screen. */
  const paint = (view: Partial<BackdropView>, ...backdrops: Backdrop[]): Drawn[] => {
    drawn = [];
    calls = [];
    painter?.beginPicture();
    painter?.draw(context, { ...VIEW, ...view }, backdrops);
    return drawn.filter(({ on }) => on === screen);
  };
  return { painter, paint };
}

/** A map of `columns` by `rows` tiles, all the same. */
const block = (columns: number, rows: number, tileSizePx = 16, tile = 1): TileGrid => ({
  tiles: Array.from({ length: columns * rows }, () => tile),
  mapWidthTiles: columns,
  mapHeightTiles: rows,
  tileSizePx,
});

/** The cells of a map whose picture has 4 tiles, 2 on a row. */
function cellsOf(painter: BackdropPainter | undefined, grid: TileGrid) {
  const side = (grid.tileSizePx ?? 16) * 2;
  const ref = { kind: "image", key: "sheet", url: "/sheet.png" } as const;
  return painter?.chunksOf(grid, new Image(), { ref, width: side, height: side });
}

const backdrop = (cells: Backdrop["cells"], more: Partial<Backdrop> = {}): Backdrop => ({
  rank: 0,
  smooth: false,
  style: {},
  present: true,
  cells,
  fail: (error) => {
    throw error;
  },
  ...more,
});

it("the painter adds copiesOf and end, and no export", () => {
  const painter = renderer.createBackdropPainter?.();
  expect(Object.keys(painter ?? {}).sort()).toEqual([
    "beginPicture",
    "chunksOf",
    "copiesOf",
    "draw",
    "end",
    "sort",
  ]);
  expect(
    Object.keys(renderer)
      .filter((name) => /backdrop/i.test(name))
      .sort(),
  ).toEqual([
    "createBackdropPainter",
    "getBackdropEdge",
    "getBackdropTile",
    "writeBackdropCells",
    "writeBackdropOrigin",
  ]);
  const grid: BackdropGrid | undefined = cellsOf(painter, block(1, 1));
  const cell: BackdropCell | undefined = grid?.at(0, 0);
  expect([cell?.width, cell?.height]).toEqual([16, 16]);
});

it("chunks meet on one whole pixel", () => {
  const { painter, paint } = open();
  const map = backdrop(cellsOf(painter, block(64, 64)), { style: { at: [-307.3, -388.3] } });
  // At 1.1 and 3.7, a chunk is not a whole number of pixels high nor wide.
  for (const zoom of [0.75, 1, 1.1, 1.25, 1.5, 3.7]) {
    for (const x of [0, 0.1, 1 / 3, 0.5]) {
      const view = { zoom, x, y: x, density: 1.5, width: 2400, height: 1800 };
      const places = paint(view, map).map(({ at }) => at);
      expect(places.length).toBeGreaterThan(1);
      expect(places.flat().filter((one) => !Number.isInteger(one))).toEqual([]);
      const lefts = new Set(places.map(([left = 0]) => left));
      const tops = new Set(places.map(([, top = 0]) => top));
      const last = [Math.max(...lefts), Math.max(...tops)];
      for (const [left = 0, top = 0, width = 0, height = 0] of places) {
        if (left !== last[0]) expect(lefts).toContain(left + width);
        if (top !== last[1]) expect(tops).toContain(top + height);
      }
    }
  }
});

it("a chunk holds its tiles", () => {
  const { painter, paint } = open();
  // 17 columns: the last one is a chunk of its own, and it is empty.
  const tiles = [4, 0, 2, ...Array<number>(14).fill(0)];
  const map = backdrop(cellsOf(painter, { tiles, mapWidthTiles: 17, mapHeightTiles: 1 }));
  // A view wide enough to see the two chunks.
  const onScreen = paint({ width: 600 }, map);
  expect(onScreen.map(({ at }) => at)).toEqual([[300, 150, 256, 16]]);
  const inChunk = drawn.filter(({ on }) => on === onScreen[0]?.source);
  expect(inChunk.map(({ at }) => at)).toEqual([
    [16, 16, 16, 16, 0, 0, 16, 16],
    [16, 0, 16, 16, 32, 0, 16, 16],
  ]);
});

it("seen chunks, made once", () => {
  const { painter, paint } = open();
  const map = backdrop(cellsOf(painter, block(200, 50)));
  expect(paint({ x: 1600, y: 400 }, map)).toHaveLength(9);
  expect(drawn).toHaveLength(9 + 9 * 256);
  expect(paint({ x: 1600, y: 400 }, map)).toHaveLength(9);
  expect(drawn).toHaveLength(9);
  expect(paint({ x: -300 }, map)).toEqual([]);
});

it("the 64 MB limit", () => {
  const { painter, paint } = open();
  // Two maps of 12 chunks of 4 MB: the limit is for both.
  const maps = [0, 1].map(() => backdrop(cellsOf(painter, block(192, 16, 64))));
  const sources = new Map<number, unknown>();
  const see = (chunk: number): boolean => {
    const map = maps[Math.floor(chunk / 12)];
    if (map === undefined) throw new Error("no map");
    const [one] = paint({ x: (chunk % 12) * 1024 + 512, y: 512 }, map);
    const kept = sources.get(chunk) === one?.source;
    sources.set(chunk, one?.source);
    return kept;
  };
  for (let chunk = 0; chunk < 16; chunk += 1) see(chunk);
  expect(see(0)).toBe(true);
  see(16);
  // The picture after gives back the oldest one: the chunk 1.
  expect([see(0), see(2)]).toEqual([true, true]);
  expect(see(1)).toBe(false);
  const all = { x: 6144, y: 512, zoom: 0.03 };
  const before = paint(all, ...maps).map(({ source }) => source);
  expect(before).toHaveLength(24);
  expect(paint(all, ...maps).map(({ source }) => source)).toEqual(before);

  // A map that is freed gives its pixels back once: the limit stays right after it.
  const other = open();
  const [gone, ...kept] = [0, 1, 2].map(() => backdrop(cellsOf(other.painter, block(192, 16, 64))));
  const one = (map: Backdrop | undefined, chunk: number): unknown =>
    map && other.paint({ x: chunk * 1024 + 512, y: 512 }, map)[0]?.source;
  for (let chunk = 0; chunk < 6; chunk += 1) one(gone, chunk);
  gone?.cells?.free();
  // 17 chunks of 4 MB: one more than the limit, so the picture after gives back the oldest one.
  const canvases = Array.from({ length: 17 }, (_, at) => one(kept[Math.floor(at / 12)], at % 12));
  other.paint({});
  expect([canvases[0], canvases[1], canvases[16]]).toEqual([
    expect.objectContaining({ width: 0 }),
    expect.objectContaining({ width: 1024 }),
    expect.objectContaining({ width: 1024 }),
  ]);
});

it("large tiles", () => {
  const { painter, paint } = open();
  const sizeOf = (size: number) =>
    paint({ zoom: 0.01 }, backdrop(cellsOf(painter, block(4, 4, size)))).map(({ source }) =>
      source instanceof HTMLCanvasElement ? [source.width, source.height] : [],
    );
  expect(sizeOf(256)).toEqual([[1024, 1024]]);
  expect(sizeOf(400)).toEqual(Array(4).fill([800, 800]));
  expect(sizeOf(2000)).toEqual(Array(16).fill([2000, 2000]));
});

it("`free` frees its map only", () => {
  const { painter, paint } = open();
  const [one, two] = [0, 1].map(() => backdrop(cellsOf(painter, block(4, 4))));
  if (!one || !two) throw new Error("no map");
  const chunks = paint({}, one, two).map(({ source }) => source);
  one.cells?.free();
  expect(chunks).toEqual([
    expect.objectContaining({ width: 0 }),
    expect.objectContaining({ width: 64 }),
  ]);
});

it("`sort`: order, then rank", () => {
  const { painter } = open();
  const made = ([rank, order]: readonly [number, number?]) =>
    backdrop(undefined, { rank, style: order === undefined ? {} : { order } });
  const all = ([[2], [1, 5], [0], [3, -1], [4, 0]] as const).map(made);
  painter?.sort(all);
  expect(all.map(({ rank }) => rank)).toEqual([3, 0, 2, 4, 1]);
});

it("opacity, pixels and hidden ones", () => {
  const { painter, paint } = open();
  const cells = cellsOf(painter, block(4, 4));
  const looks = paint(
    {},
    backdrop(cells, { style: { opacity: 0.5 } }),
    backdrop(cells, { smooth: true, style: { opacity: 7 } }),
    backdrop(cells, { style: { opacity: Number.NaN } }),
    backdrop(cells, { style: { opacity: -1 } }),
    backdrop(cells, { style: { visible: false } }),
    backdrop(cells, { present: false }),
    backdrop(undefined),
  );
  expect(looks.map(({ alpha, smooth }) => [alpha, smooth])).toEqual([
    [0.5, false],
    [1, true],
    [1, false],
    [0, false],
  ]);
});

it("refusal, then next", () => {
  const { painter, paint } = open();
  const told: unknown[] = [];
  const first = backdrop(cellsOf(painter, block(4, 4)), { fail: (error) => told.push(error) });
  const second = backdrop(cellsOf(painter, block(4, 4)));
  refused = paint({}, first)[0]?.source;
  expect(paint({}, first, second)).toHaveLength(1);
  expect(told).toEqual([new Error("the browser refuses it")]);
});

it("no canvas: the code", () => {
  const { painter, paint } = open();
  const told: unknown[] = [];
  const map = backdrop(cellsOf(painter, block(4, 4)), { fail: (error) => told.push(error) });
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => null,
  });
  expect(paint({}, map)).toEqual([]);
  expect(told).toEqual([
    expect.objectContaining({
      name: "GwenError",
      code: "RENDERER:CANVAS_UNAVAILABLE",
      message: expect.stringContaining("The browser gives no canvas for the tiles."),
      hint: __GWEN_DEV__ ? expect.stringContaining("smaller canvases") : undefined,
    }),
  ]);
});

it("two painters share nothing", () => {
  const [one, two] = [open(), open()];
  const map = ({ painter }: typeof one) => backdrop(cellsOf(painter, block(192, 16, 64)));
  const all = { x: 6144, y: 512, zoom: 0.03 };
  // 24 MB of pixels in one picture, more than the limit of one painter: all are seen, all stay.
  const maps = [map(one), map(one)];
  const look = () => one.paint(all, ...maps).map(({ source }) => source);
  const first = look();
  expect(look()).toEqual(first);
  expect(first).toHaveLength(24);
  const other = map(two);
  two.paint(all, other);
  two.paint(all, other);
  expect(look()).toEqual(first);
});

/** The canvas that a picture drawn on the screen comes from. */
function canvasOf(one: Drawn | undefined): HTMLCanvasElement {
  if (!(one?.source instanceof HTMLCanvasElement)) throw new Error("not a canvas");
  return one.source;
}

it("for a camera that turns, draws straight between whole pixels, then turns it in one piece", () => {
  const { painter, paint } = open();
  const map = backdrop(cellsOf(painter, block(200, 50)), {
    style: { at: [-1600.3, -400], opacity: 0.5 },
  });
  // It leaves its opacity on the context, as a look of the game does.
  paint({}, map);
  const onScreen = paint({ zoom: 1.5, angle: Math.PI / 6 }, map);
  // The box around a view of 400 by 300 turned by 30 degrees, and a pixel on each side.
  const [w, h] = [Math.ceil(200 * Math.sqrt(3) + 150) + 2, Math.ceil(200 + 150 * Math.sqrt(3)) + 2];
  expect(onScreen.map(({ at, alpha }) => [...at, alpha])).toEqual([
    [0, 0, w, h, -w / 2, -h / 2, w, h, 1],
  ]);
  expect(calls).toEqual([
    ["save"],
    ["translate", 200, 150],
    ["rotate", -Math.PI / 6],
    ["scale", 1, 1],
    ["restore"],
  ]);
  const canvas = canvasOf(onScreen[0]);
  const chunks = drawn.filter(({ on }) => on === canvas);
  expect(chunks.length).toBeGreaterThan(1);
  for (const { at, alpha } of chunks) {
    expect(at.filter((one) => !Number.isInteger(one))).toEqual([]);
    expect(alpha).toBe(0.5);
  }
  // They cover the whole box.
  const ends = (from: 0 | 1) => chunks.map(({ at }) => (at[from] ?? 0) + (at[from + 2] ?? 0));
  expect(Math.min(...chunks.map(({ at: [left = 0] }) => left))).toBeLessThanOrEqual(0);
  expect(Math.min(...chunks.map(({ at: [, top = 0] }) => top))).toBeLessThanOrEqual(0);
  expect(Math.max(...ends(0))).toBeGreaterThanOrEqual(w);
  expect(Math.max(...ends(1))).toBeGreaterThanOrEqual(h);
});

it("the canvas of a camera that turns keeps its size at any angle, and is given back after it", () => {
  const { painter, paint } = open();
  const map = backdrop(cellsOf(painter, block(4, 4)));
  const canvas = canvasOf(paint({ angle: 0.01 }, map)[0]);
  const size = [canvas.width, canvas.height];
  expect(size).toEqual([502, 502]);
  for (let angle = 0.3; angle < 7; angle += 0.3) {
    expect(canvasOf(paint({ angle }, map)[0])).toBe(canvas);
    expect([canvas.width, canvas.height]).toEqual(size);
  }
  paint({}, map);
  expect(canvas.width, "the last picture was turned").toBe(502);
  paint({}, map);
  expect(canvas.width).toBe(0);
});

it("a view that is too large is drawn smaller, on 4096 by 4096 pixels at most, then made larger", () => {
  const { painter, paint } = open();
  const map = backdrop(cellsOf(painter, block(100, 50)), { style: { at: [-800, -400] } });
  const view = { width: 3840, height: 2160, density: 2, angle: Math.PI / 4 };
  const onScreen = paint(view, map);
  const canvas = canvasOf(onScreen[0]);
  expect([canvas.width, canvas.height]).toEqual([4096, 4096]);
  const [, , w = 0, h = 0] = onScreen[0]?.at ?? [];
  const larger = Number(calls.find(([name]) => name === "scale")?.[1]);
  expect(larger).toBeCloseTo((Math.hypot(3840, 2160) + 2) / 4096, 3);
  // What it shows is still the box around the view, and the map has its size in it.
  const box = (3840 + 2160) * Math.SQRT1_2;
  expect(Math.abs(w * larger - box)).toBeLessThan(4);
  expect(Math.abs(h * larger - box)).toBeLessThan(4);
  const chunks = drawn.filter(({ on }) => on === canvas);
  const left = Math.min(...chunks.map(({ at }) => at[0] ?? 0));
  const right = Math.max(...chunks.map(({ at }) => (at[0] ?? 0) + (at[2] ?? 0)));
  expect((right - left) * larger).toBeCloseTo(1600 * 2, -1);
  expect((left + right) / 2).toBeCloseTo(w / 2, 0);
});

it("those with the same pixels are turned together, and those that are hidden not at all", () => {
  const { painter, paint } = open();
  const cells = cellsOf(painter, block(4, 4));
  const hidden = backdrop(cells, { present: false });
  expect(paint({ angle: 1 }, hidden, backdrop(undefined))).toEqual([]);
  const [hard, smooth] = [backdrop(cells), backdrop(cells, { smooth: true })];
  const turned = paint({ angle: 1 }, hard, hard, hidden, smooth, hard);
  expect(turned.map((one) => one.smooth)).toEqual([false, true, false]);
});

/** A picture of the scenery. happy-dom decodes no file. */
function pictureOf(width: number, height: number): HTMLImageElement {
  const image = new Image();
  Object.defineProperties(image, {
    naturalWidth: { value: width },
    naturalHeight: { value: height },
  });
  return image;
}

it.each([
  [undefined, [[200, 150, 1100, 1200]]],
  [
    "x",
    [
      [-900, 150, 1100, 1200],
      [200, 150, 1100, 1200],
    ],
  ],
  [
    "y",
    [
      [200, -1050, 1100, 1200],
      [200, 150, 1100, 1200],
    ],
  ],
  [
    "both",
    [
      [-900, -1050, 1100, 1200],
      [200, -1050, 1100, 1200],
      [-900, 150, 1100, 1200],
      [200, 150, 1100, 1200],
    ],
  ],
] as const)(
  "a picture that repeats on %s fills the view on this axis, on both sides",
  (repeat, places) => {
    const { painter, paint } = open();
    const image = pictureOf(1100, 1200);
    const sky = paint({}, backdrop(painter?.copiesOf?.(image, repeat)));
    expect(sky.map(({ at }) => at)).toEqual(places);
    expect(sky.every(({ source }) => source === image)).toBe(true);
  },
);

it("a small picture that repeats is held several times on one canvas, and given back", () => {
  const { painter, paint } = open();
  const cells = painter?.copiesOf?.(pictureOf(10, 300), "x");
  expect([cells?.width, cells?.height]).toEqual([260, 300]);
  const copies = canvasOf(paint({}, backdrop(cells))[0]);
  expect([copies.width, copies.height]).toEqual([260, 300]);
  // Each column of 10 pixels of the canvas is drawn once.
  const fresh = renderer.createBackdropPainter?.();
  drawn = [];
  fresh?.copiesOf?.(pictureOf(10, 300), "x");
  expect(drawn.map(({ at }) => at)).toEqual([
    [0, 0, 10, 300],
    [10, 0],
    [20, 0],
    [40, 0],
    [80, 0],
    [160, 0],
  ]);
  cells?.free();
  expect(copies.width).toBe(0);
});

it("a picture that repeats on both axes is held on 1024 pixels, so a far camera draws few of them", () => {
  const { painter, paint } = open();
  const far = { width: 1920, height: 1080, zoom: 0.1 };
  const cells = painter?.copiesOf?.(pictureOf(256, 256), "both");
  const sky = paint(far, backdrop(cells));
  // 19,200 by 10,800 units are seen, on both sides of 0: 20 by 12 of them.
  expect(sky.length).toBe(240);
  const copies = canvasOf(sky[0]);
  expect([cells?.width, cells?.height, copies.width, copies.height]).toEqual([
    1024, 1024, 1024, 1024,
  ]);
  cells?.free();
  expect(copies.width).toBe(0);
});

it.each([
  ["x", 100, [300, 100]],
  ["y", 100, [100, 300]],
  ["both", 100, [1000, 1000]],
  ["both", 512, [1024, 1024]],
  ["both", 513, [513, 513]],
  ["both", 1024, [1024, 1024]],
  ["both", 1025, [1025, 1025]],
] as const)("repeated on %s, a picture of %i pixels is held on %j", (repeat, side, held) => {
  const cells = open().painter?.copiesOf?.(pictureOf(side, side), repeat);
  expect([cells?.width, cells?.height]).toEqual(held);
});

it("`end` gives back the chunks of every map and the canvas of a camera that turns", () => {
  const { painter, paint } = open();
  const maps = [0, 1].map(() => backdrop(cellsOf(painter, block(4, 4))));
  const chunks = paint({}, ...maps).map(canvasOf);
  const straight = canvasOf(paint({ angle: 1 }, ...maps)[0]);
  // The copies of a picture are not a map: their `free` gives them back.
  const cells = painter?.copiesOf?.(pictureOf(10, 10), "x");
  const copies = paint({}, backdrop(cells))[0]?.source;
  painter?.end?.();
  expect([...chunks, straight].map(({ width }) => width)).toEqual([0, 0, 0]);
  expect(copies).toEqual(expect.objectContaining({ width: 260 }));
});

const noCanvas = (words: string): unknown =>
  expect.objectContaining({
    name: "GwenError",
    code: "RENDERER:CANVAS_UNAVAILABLE",
    message: expect.stringContaining(words),
    hint: __GWEN_DEV__ ? expect.stringContaining("smaller canvases") : undefined,
  });

/** From now on, the browser gives no context to a canvas that has none yet. */
function refuseCanvases(): void {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => null,
  });
}

it("no canvas for a camera that turns: the code", () => {
  const { painter, paint } = open();
  const told: unknown[] = [];
  const cells = cellsOf(painter, block(4, 4));
  const map = backdrop(cells, { fail: (error) => told.push(error) });
  // The chunk is made now: only the canvas of the camera is left to ask.
  paint({}, map);
  refuseCanvases();
  expect(paint({ angle: 1 }, map, map)).toEqual([]);
  const refusal = noCanvas("The browser gives no canvas for a camera that turns.");
  expect(told).toEqual([refusal, refusal]);
});

it("no canvas for the scenery: the code", () => {
  const { painter } = open();
  refuseCanvases();
  expect(() => painter?.copiesOf?.(pictureOf(10, 10), "x")).toThrow(
    noCanvas("The browser gives no canvas for the scenery."),
  );
});
