// @vitest-environment happy-dom
/** @file A density that changes with no change of size: browser zoom, another monitor. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserSizeProvider } from "../../src/screen-size-providers.js";

class QuietResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

/** The listeners of the media queries, each with the query it listens to. */
const listening = new Map<() => void, string>();

const stubMatchMedia = (query: string): unknown => ({
  addEventListener: (_type: string, listener: () => void) => void listening.set(listener, query),
  removeEventListener: (_type: string, listener: () => void) => void listening.delete(listener),
});

/** The browser tells the listeners of the ratio that stops matching. */
function changeDensity(next: number): void {
  const left = `(resolution: ${devicePixelRatio}dppx)`;
  vi.stubGlobal("devicePixelRatio", next);
  const told = [...listening].filter(([, query]) => query === left);
  for (const [listener] of told) listener();
}

afterEach(() => {
  listening.clear();
  vi.unstubAllGlobals();
});

describe("BrowserSizeProvider, the density", () => {
  it("BrowserSizeProvider reports a density that changes alone, twice", () => {
    vi.stubGlobal("ResizeObserver", QuietResizeObserver);
    vi.stubGlobal("matchMedia", stubMatchMedia);
    vi.stubGlobal("devicePixelRatio", 1);
    const element = document.createElement("div");
    Object.defineProperty(element, "clientWidth", { value: 640 });
    Object.defineProperty(element, "clientHeight", { value: 480 });
    const seen: Array<Array<number | undefined>> = [];
    const stop = BrowserSizeProvider(element).subscribe((...args: Array<number | undefined>) => {
      seen.push(args);
    });
    try {
      changeDensity(2);
      changeDensity(3);
      expect(seen).toEqual([
        [640, 480, 2],
        [640, 480, 3],
      ]);
    } finally {
      stop();
    }
    expect(listening.size).toBe(0);
  });
});
