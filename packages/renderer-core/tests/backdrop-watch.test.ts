// @vitest-environment happy-dom
/** What the backdrop painter does when the browser empties its canvases. */
import type { TileGrid } from "@gwenjs/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as renderer from "../src/index.js";
import type { Backdrop, BackdropPainter, BackdropView, CanvasWatch } from "../src/index.js";
import { closeBrowser, fakeBrowser, type FakeBrowser, send } from "./fixtures/backdrop/witness.js";

let browser: FakeBrowser;
const screens = new Set<HTMLCanvasElement>();
const painters: { painter: BackdropPainter; free(): void }[] = [];

beforeEach(() => {
  browser = fakeBrowser({ lossEvents: true });
});
afterEach(() => {
  for (const { canvas } of browser.witnesses()) send(canvas, "webglcontextrestored");
  for (const one of painters.splice(0)) {
    one.free();
    one.painter.end();
  }
  vi.useRealTimers();
  closeBrowser();
});

/** The delays are moved by hand. Call it after `fakeBrowser`, which has timers of its own. */
const fakeDelays = (): void => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

const VIEW: BackdropView = {
  x: 0,
  y: 0,
  zoom: 1,
  density: 1,
  width: 400,
  height: 300,
  angle: 0,
};

/** One tile of `size` pixels, everywhere. */
const block = (columns: number, rows: number, size = 16): TileGrid => ({
  tiles: Array.from({ length: columns * rows }, () => 1),
  mapWidthTiles: columns,
  mapHeightTiles: rows,
  tileSizePx: size,
});

function skyPicture(side: number): HTMLImageElement {
  const image = new Image();
  Object.defineProperties(image, { naturalWidth: { value: side }, naturalHeight: { value: side } });
  return image;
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

/** The witness made last. */
const witness = (): HTMLCanvasElement | undefined => browser.witnesses().at(-1)?.canvas;
/** The browser lost its graphics process, and it is back. */
const signal = (): void => void send(witness(), "contextrestored");

function open(onEmptied?: () => void) {
  const painter = renderer.createBackdropPainter(onEmptied);
  const screen = document.createElement("canvas");
  const context = screen.getContext("2d");
  if (context === null) throw new Error("no context");
  screens.add(screen);
  const ref = { kind: "image", key: "sheet", url: "/sheet.png" } as const;
  /** A map whose picture has 4 tiles, 2 on a row. */
  const chunks = (grid = block(4, 4)) => {
    const side = (grid.tileSizePx ?? 16) * 2;
    return painter.chunksOf(grid, new Image(), { ref, width: side, height: side });
  };
  const made: Backdrop["cells"][] = [];
  const paint = (view: Partial<BackdropView>, ...backdrops: Backdrop[]): void => {
    painter.beginPicture();
    painter.draw(context, { ...VIEW, ...view }, backdrops);
  };
  /** A map and a small picture that repeats: one canvas of chunk, one of copies. */
  const level = () => {
    const map = chunks();
    const sky = painter.copiesOf(skyPicture(10), "both");
    made.push(map, sky);
    return { map, sky, backdrops: [backdrop(map), backdrop(sky)] };
  };
  const one = { painter, paint, chunks, level, free: () => made.forEach((cells) => cells?.free()) };
  painters.push(one);
  return one;
}

/** The canvases that the painters keep: no screen and no witness. */
const kept = (): HTMLCanvasElement[] =>
  browser.asked
    .filter((one) => !screens.has(one.canvas) && !browser.witnesses().includes(one))
    .map(({ canvas }) => canvas);

const widths = (canvases: readonly HTMLCanvasElement[]): number[] =>
  canvases.map(({ width }) => width);

const inUse = (): HTMLCanvasElement[] => kept().filter(({ width }) => width > 0);

it("a loss between pictures", () => {
  const { paint, level } = open();
  const { backdrops } = level();
  paint({ angle: 1 }, ...backdrops);
  const before = inUse();
  // The copies, the chunk and the canvas of the turned view.
  expect(before).toHaveLength(3);
  signal();
  paint({ angle: 1 }, ...backdrops);
  expect(widths(before)).toEqual([0, 0, 0]);
  expect(inUse()).toHaveLength(3);
});

it("one witness, while kept", () => {
  // A picture as large as it is wide needs no canvas: nothing is watched.
  const bare = open();
  bare.painter.copiesOf(skyPicture(300));
  expect(browser.witnesses()).toHaveLength(0);

  const [one, two] = [open(), open()];
  const map = one.chunks();
  one.paint({}, backdrop(map));
  const other = two.chunks();
  two.paint({}, backdrop(other));
  expect(browser.witnesses()).toHaveLength(1);
  const flat = witness();
  const given = () => flat?.width === 0;
  map.free();
  expect(given()).toBe(false);
  other.free();
  expect(given()).toBe(true);

  const live = () => browser.witnesses().filter(({ canvas }) => canvas.width === 1).length;
  // The canvas of a turned view is watched until the camera turns no more.
  const turning = open();
  const sky = turning.painter.copiesOf(skyPicture(300));
  turning.paint({ angle: 1 }, backdrop(sky));
  expect(live()).toBe(1);
  turning.paint({}, backdrop(sky));
  turning.paint({}, backdrop(sky));
  expect(live()).toBe(0);
  // A signal releases the turned canvas: a picture later, nothing is kept.
  turning.paint({ angle: 1 }, backdrop(sky));
  send(witness(), "contextrestored");
  turning.paint({}, backdrop(sky));
  expect(live()).toBe(1);
  turning.paint({}, backdrop(sky));
  expect(live()).toBe(0);

  // The copies outlive `end`.
  const ended = open();
  const copies = ended.painter.copiesOf(skyPicture(10), "x");
  ended.painter.end();
  expect(live()).toBe(1);
  copies.free();
  expect(live()).toBe(0);

  // A signal gives nothing back, though the painter draws later: one witness after two losses.
  const late = open();
  const chunks = late.chunks();
  late.paint({}, backdrop(chunks));
  const before = browser.witnesses().length;
  const current = browser.witnesses().at(-1)?.canvas;
  for (let loss = 0; loss < 2; loss += 1) {
    send(current, "contextrestored");
    late.paint({}, backdrop(chunks));
  }
  expect([browser.witnesses().length, current?.width]).toEqual([before, 1]);
  late.painter.end();
  expect(current?.width).toBe(0);

  // The last watch stops in a signal: the witness is given back after all of them are told.
  const inSignal: (number | undefined)[] = [];
  const last: CanvasWatch | undefined = renderer.createCanvasWatch?.(() => {
    last?.stop();
    inSignal.push(browser.witnesses().at(-1)?.canvas.width);
  });
  const alone = browser.witnesses().at(-1)?.canvas;
  send(alone, "contextrestored");
  expect([inSignal, alone?.width]).toEqual([[1], 0]);
});

it("forgets all, then tells", () => {
  const seen: number[][] = [];
  let before: HTMLCanvasElement[] = [];
  const { painter, paint, level, chunks } = open(() => seen.push(widths(before)));
  const { map, sky, backdrops } = level();
  paint({ angle: 1 }, ...backdrops);
  before = inUse();
  expect(seen).toEqual([]);
  signal();
  expect(seen).toEqual([[0, 0, 0]]);
  // The cells are still good, and give back what they hold.
  paint({}, ...backdrops);
  before = inUse();
  expect(before).toHaveLength(2);
  signal();
  expect(seen).toEqual([
    [0, 0, 0],
    [0, 0],
  ]);
  paint({}, ...backdrops);
  map.free();
  sky.free();
  painter.end();
  expect(inUse()).toEqual([]);

  // What is forgotten counts no more in the 64 MB: 12 chunks of 4 MB, twice.
  const large = backdrop(chunks(block(192, 16, 64)));
  const see = (chunk: number): HTMLCanvasElement | undefined => {
    paint({ x: chunk * 1024 + 512, y: 512 }, large);
    return inUse().at(-1);
  };
  for (let chunk = 0; chunk < 12; chunk += 1) see(chunk);
  signal();
  const first = see(0);
  for (let chunk = 1; chunk < 12; chunk += 1) see(chunk);
  see(11);
  expect(first?.width).toBe(1024);
  large.cells?.free();
});

it("frames read nothing", () => {
  closeBrowser();
  browser = fakeBrowser({ lossEvents: false });
  const { paint, level } = open();
  const { backdrops } = level();
  paint({ angle: 1 }, ...backdrops);
  expect(browser.witnesses()).toHaveLength(1);
  // Lost for lack of room: a picture that keeps no new canvas does not make another witness.
  send(witness(), "webglcontextlost");
  const asked = browser.asked.length;
  for (let picture = 0; picture < 20; picture += 1) paint({ angle: 1 + picture }, ...backdrops);
  expect([browser.asked.length, browser.work, browser.witnesses().length]).toEqual([asked, [], 1]);
});

it("remade copies", () => {
  const { paint, painter } = open();
  const cells = painter.copiesOf(skyPicture(10), "both");
  const told: unknown[] = [];
  const sky = backdrop(cells, { fail: (error) => told.push(error) });
  paint({}, sky);
  signal();
  expect(inUse()).toEqual([]);
  browser.refused.add("2d");
  paint({}, sky);
  expect(told[0]).toMatchObject({
    name: "GwenError",
    code: "RENDERER:CANVAS_UNAVAILABLE",
    message: expect.stringContaining("The browser gives no canvas for the scenery."),
  });
  browser.refused.clear();
  told.length = 0;
  paint({}, sky);
  expect([told, widths(inUse().slice(-1))]).toEqual([[], [1020]]);

  signal();
  cells.free();
  const asked = browser.asked.length;
  expect(cells.at(0, 0)).toBeUndefined();
  expect(browser.asked).toHaveLength(asked);
});

it("asked while drawing", () => {
  closeBrowser();
  browser = fakeBrowser({ lossEvents: false });
  fakeDelays();
  browser.refused.add("webgl");
  const asks = (): number => browser.witnesses().length;
  const { paint, painter } = open();
  const sky = backdrop(painter.copiesOf(skyPicture(10), "both"));
  const held = [sky.cells];
  painters.push({ painter, free: () => held.forEach((cells) => cells?.free()) });
  expect(asks()).toBe(1);
  // No new canvas: the picture alone asks.
  paint({}, sky);
  expect(asks(), "at once after the first refusal").toBe(2);
  paint({}, sky);
  vi.advanceTimersByTime(999);
  paint({}, sky);
  expect(asks()).toBe(2);
  vi.advanceTimersByTime(1);
  expect(asks(), "nothing asks alone").toBe(2);
  // A painter that keeps no canvas asks nothing.
  open().paint({});
  expect(asks()).toBe(2);
  paint({}, sky);
  paint({}, sky);
  expect(asks()).toBe(3);
  // A new canvas that is kept asks too.
  vi.advanceTimersByTime(2000);
  held.push(painter.copiesOf(skyPicture(10), "x"));
  expect(asks()).toBe(4);
});

it("a late witness mid-picture", async () => {
  closeBrowser();
  browser = fakeBrowser({ lossEvents: false });
  fakeDelays();
  browser.refused.add("webgl");
  let told = 0;
  const first = renderer.createCanvasWatch(() => {});
  const second = renderer.createCanvasWatch(() => {});
  browser.refused.clear();
  vi.advanceTimersByTime(1000);

  // This painter keeps nothing yet: it asks with the chunk that it makes while it draws.
  const { paint, chunks } = open(() => (told += 1));
  const map = chunks();
  try {
    paint({}, backdrop(map));
    const drawn = inUse();
    expect([told, drawn.length]).toEqual([0, 1]);
    await Promise.resolve();
    expect([told, widths(drawn)]).toEqual([1, [0]]);
  } finally {
    map.free();
    first.stop();
    second.stop();
  }
});
