// @vitest-environment happy-dom
/**
 * A canvas in `body`: what follows `body`, with the height and the reports of the browser played by
 * the test. Its box is proven in a real Chromium: `packages/vite/tests/browser/canvas-box-body.pw.ts`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCanvasBox } from "../src/index.js";

/** The height that `body` writes, or 0: happy-dom lays nothing out. */
let written = 0;
/** The name of each element an observer started to follow, in order. */
let asked: string[] = [];
let observers: Observer[] = [];

class Observer implements ResizeObserver {
  readonly targets = new Set<Element>();
  constructor(private readonly tell: ResizeObserverCallback) {
    observers.push(this);
  }
  observe(target: Element): void {
    asked.push(target.tagName);
    this.targets.add(target);
  }
  unobserve(target: Element): void {
    this.targets.delete(target);
  }
  disconnect(): void {
    this.targets.clear();
  }
  report(): void {
    if (this.targets.size > 0) this.tell([], this);
  }
}

/** The browser reports to each observer that follows something. */
const report = (): void => {
  for (const observer of observers) observer.report();
};

/** A browser that counts the pixels of a box. */
class CountingEntry {
  get devicePixelContentBoxSize(): readonly ResizeObserverSize[] {
    return [];
  }
}

beforeEach(() => {
  written = 0;
  asked = [];
  observers = [];
  Object.defineProperty(document.body, "clientHeight", { configurable: true, get: () => written });
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("ResizeObserverEntry", CountingEntry);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** The height of the CSS of today. */
const today = (size: number): string => `max(100%, min(${size}px, (1px - 100%) * 1000000))`;

/** A box on a new canvas in `body`, which keeps any CSS: happy-dom drops `max()`. */
function boxOf() {
  const canvas = document.body.appendChild(document.createElement("canvas"));
  const style = { width: "", height: "" };
  Object.defineProperty(canvas, "style", { value: style });
  return { box: createCanvasBox(canvas), style };
}

const followed = (): string[] => asked.filter((name) => name === "BODY");

it("body followed from the picture", () => {
  const { box, style } = boxOf();
  box.beginPicture();
  expect([followed(), style.height]).toEqual([[], ""]);
  box.resize(200, 100, 1);
  expect([followed(), style.height]).toEqual([[], "100px"]);
  box.beginPicture();
  box.beginPicture();
  box.resize(200, 100, 1);
  box.beginPicture();
  expect(followed()).toEqual(["BODY"]);
  // `body` gets a height, then loses it, with no `resize`.
  written = 300;
  report();
  expect(style.height).toBe(today(100));
  written = 0;
  report();
  expect(style.height).toBe("100px");
  box.stop();
});

it("stop ends the following of body", () => {
  const first = boxOf();
  const second = boxOf();
  for (const { box } of [first, second]) {
    box.resize(200, 100, 1);
    box.beginPicture();
  }
  first.box.stop();
  first.box.stop();
  first.box.beginPicture();
  written = 300;
  report();
  expect([first.style.height, second.style.height]).toEqual(["100px", today(100)]);
  second.box.stop();
  expect(observers.map((observer) => observer.targets.size)).toEqual([0, 0, 0, 0]);
});

it("body followed with no device count", () => {
  vi.stubGlobal("ResizeObserverEntry", class {});
  const { box, style } = boxOf();
  box.resize(200, 100, 1);
  box.beginPicture();
  expect(followed()).toEqual(["BODY"]);
  written = 300;
  report();
  expect(style.height).toBe(today(100));
  box.stop();
});

it("body with no ResizeObserver", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  const { box, style } = boxOf();
  box.resize(200, 100, 1);
  box.beginPicture();
  expect(style.height).toBe("100px");
  written = 300;
  box.beginPicture();
  expect(style.height).toBe("100px");
  box.resize(200, 100, 1);
  expect(style.height).toBe(today(100));
  box.stop();
});
