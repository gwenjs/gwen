// @vitest-environment happy-dom
/**
 * The size and the pixels of a canvas, with the count of the browser played by the test. The box
 * of the canvas in the page is proven in a real Chromium: `packages/vite/tests/browser/canvas-box.pw.ts`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as core from "../src/index.js";

/** What a box asked its observer, in order. */
let asked: string[] = [];
/** One for each box whose browser counts, in the order they were made. */
let observers: Observer[] = [];

const entryOf = (width: number, height: number): ResizeObserverEntry => ({
  target: document.body,
  contentRect: new DOMRectReadOnly(),
  borderBoxSize: [],
  contentBoxSize: [],
  devicePixelContentBoxSize: [{ inlineSize: width, blockSize: height }],
});

class Observer implements ResizeObserver {
  constructor(private readonly tell: ResizeObserverCallback) {
    observers.push(this);
  }
  observe(_target: Element, options?: ResizeObserverOptions): void {
    asked.push(`observe ${options?.box}`);
  }
  unobserve(): void {
    asked.push("unobserve");
  }
  disconnect(): void {
    asked.push("disconnect");
  }
  /** The browser reports the pixels of the box of the canvas. */
  count(width: number, height: number): void {
    this.tell([entryOf(width, height)], this);
  }
}

/** The entry of a browser that counts, and of one that does not (Safari). */
class CountingEntry {
  get devicePixelContentBoxSize(): readonly ResizeObserverSize[] {
    return [];
  }
}
class PlainEntry {}

beforeEach(() => {
  asked = [];
  observers = [];
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("ResizeObserverEntry", CountingEntry);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A canvas that writes down each write of its pixels, and keeps any CSS: happy-dom drops `max()`. */
function canvasOf() {
  const canvas = document.createElement("canvas");
  const writes: string[] = [];
  const style = { width: "", height: "" };
  let width = 300;
  let height = 150;
  Object.defineProperties(canvas, {
    style: { value: style },
    width: {
      get: () => width,
      set: (value: number) => {
        width = value;
        writes.push(`width ${value}`);
      },
    },
    height: {
      get: () => height,
      set: (value: number) => {
        height = value;
        writes.push(`height ${value}`);
      },
    },
  });
  return { canvas, writes, style };
}

function create(canvas: HTMLCanvasElement, onPixels?: (w: number, h: number) => void) {
  expect(core).toHaveProperty("createCanvasBox");
  return core.createCanvasBox(canvas, onPixels);
}

/** A box on a new canvas, its observer, and what `onPixels` was told. */
function boxOf() {
  const made = canvasOf();
  const told: string[] = [];
  const box = create(made.canvas, (width, height) => told.push(`${width}x${height}`));
  return {
    ...made,
    told,
    box,
    observer: observers.at(-1),
    pixels: (): [number, number] => [made.canvas.width, made.canvas.height],
  };
}

it("no browser count", () => {
  const without = {
    "no device count": () => vi.stubGlobal("ResizeObserverEntry", PlainEntry),
    "no ResizeObserver": () => vi.stubGlobal("ResizeObserver", undefined),
  };
  for (const [missing, remove] of Object.entries(without)) {
    vi.stubGlobal("ResizeObserver", Observer);
    vi.stubGlobal("ResizeObserverEntry", CountingEntry);
    remove();
    const { box, pixels } = boxOf();
    box.resize(201, 151, 1.25);
    box.beginPicture();
    box.beginPicture();
    expect(pixels(), missing).toEqual([251, 189]);
    expect([box.endX(251), box.endY(189)], missing).toEqual([251, 189]);
    box.stop();
  }
  expect(observers).toEqual([]);
});

it("stop for good", () => {
  const unused = boxOf();
  unused.box.stop();
  unused.box.stop();
  unused.box.beginPicture();
  expect(asked).toEqual(["disconnect", "disconnect"]);

  const first = boxOf();
  const second = boxOf();
  first.box.resize(200, 100, 1);
  first.box.beginPicture();
  second.box.resize(200, 100, 1);
  first.box.stop();
  asked = [];
  const css = { ...first.style };
  expect(css.width).not.toBe("");

  first.observer?.count(201, 101);
  first.box.beginPicture();
  first.box.resize(400, 300, 1);
  first.box.beginPicture();
  first.box.stop();
  expect(first.pixels()).toEqual([200, 100]);
  expect(first.style).toEqual(css);
  expect(first.told).toEqual(["200x100"]);
  expect(asked.filter((line) => line.startsWith("observe"))).toEqual([]);

  // The other canvas of the page goes on.
  second.box.beginPicture();
  second.observer?.count(201, 101);
  second.box.beginPicture();
  expect(second.pixels()).toEqual([201, 101]);
});

it("box limit", () => {
  // The limit is `density / 2 + 1.5` pixels: 2 at a density of 1, 2.125 at 1.25, 3 at 3.
  // `under` is the farthest count that is taken, `over` the nearest one that is not.
  for (const [density, under, over] of [
    [1, 1, 2],
    [1.25, 2, 3],
    [3, 2, 3],
  ] as const) {
    const { box, observer, pixels } = boxOf();
    box.resize(200, 100, density);
    box.beginPicture();
    const game = [200 * density, 100 * density] as const;
    const [width, height] = game;
    const counted = (w: number, h: number): [number, number] => {
      observer?.count(w, h);
      box.beginPicture();
      return pixels();
    };
    for (const [dx, dy] of [
      [under, 0],
      [-under, 0],
      [0, under],
      [0, -under],
    ] as const) {
      expect(counted(width + dx, height + dy), `${density}: under ${dx} ${dy}`).toEqual([
        width + dx,
        height + dy,
      ]);
    }
    for (const [dx, dy] of [
      [over, 0],
      [-over, 0],
      [0, over],
      [0, -over],
    ] as const) {
      counted(width + 1, height + 1);
      expect(counted(width + dx, height + dy), `${density}: over ${dx} ${dy}`).toEqual(game);
    }
  }
});

it("count of zero", () => {
  const { box, observer, pixels, writes } = boxOf();
  box.resize(200, 100, 1);
  box.beginPicture();
  for (const [good, hidden] of [
    [201, [0, 0]],
    [199, [0, 101]],
    [201, [201, 0]],
  ] as const) {
    observer?.count(good, 101);
    observer?.count(hidden[0], hidden[1]);
    box.beginPicture();
    expect(pixels(), `then ${hidden.join("x")}`).toEqual([good, 101]);
  }
  writes.length = 0;
  observer?.count(0, 0);
  box.beginPicture();
  expect(writes).toEqual([]);
});

it("write on change", () => {
  const { box, observer, told, writes, style } = boxOf();
  // The canvas has this number already: a write would clear it.
  box.resize(300, 150, 1);
  expect([writes, told]).toEqual([[], []]);
  expect(style.width).toBe("max(100%, min(300px, (1px - 100%) * 1000000))");
  expect(style.height).toBe("max(100%, min(150px, (1px - 100%) * 1000000))");

  box.resize(200, 100, 1);
  expect(writes).toEqual(["width 200", "height 100"]);
  expect(told).toEqual(["200x100"]);
  box.resize(200, 100, 1);
  box.beginPicture();
  observer?.count(200, 100);
  box.beginPicture();
  expect(writes).toHaveLength(2);
  expect(told).toEqual(["200x100"]);

  observer?.count(201, 100);
  box.beginPicture();
  observer?.count(201, 100);
  box.beginPicture();
  expect(writes).toEqual(["width 200", "height 100", "width 201", "height 100"]);
  expect(told).toEqual(["200x100", "201x100"]);
});

it("asked at the picture", () => {
  const { box, observer, pixels } = boxOf();
  const observed = "observe device-pixel-content-box";
  box.beginPicture();
  expect(asked).toEqual([]);

  box.resize(200, 100, 1);
  expect(asked).toEqual(["unobserve"]);
  box.beginPicture();
  box.beginPicture();
  expect(asked).toEqual(["unobserve", observed]);

  // A count not taken before a new size is for the box before.
  observer?.count(201, 101);
  asked = [];
  box.resize(202, 100, 1);
  box.resize(200, 100, 1);
  expect(asked).not.toContain(observed);
  box.beginPicture();
  expect(asked.filter((line) => line === observed)).toEqual([observed]);
  expect(pixels()).toEqual([200, 100]);

  // With no new count, the canvas keeps the last one.
  observer?.count(201, 101);
  box.beginPicture();
  box.beginPicture();
  expect(pixels()).toEqual([201, 101]);
});

it("viewport ends", () => {
  const { box, observer, pixels } = boxOf();
  box.resize(201, 151, 1.25);
  box.beginPicture();
  observer?.count(252, 188);
  box.beginPicture();
  expect(pixels()).toEqual([252, 188]);
  expect([box.endX(251), box.endY(189)]).toEqual([252, 188]);
  expect([box.endX(125), box.endY(94)]).toEqual([125, 94]);
  // A side of the other axis is not the end of the game.
  expect([box.endX(189), box.endY(251)]).toEqual([189, 251]);
});

it("main entry export", () => {
  expect(core).toHaveProperty("createCanvasBox");
  const box: core.CanvasBox = core.createCanvasBox(canvasOf().canvas);
  expect(Object.keys(box).sort()).toEqual(["beginPicture", "endX", "endY", "resize", "stop"]);
});
