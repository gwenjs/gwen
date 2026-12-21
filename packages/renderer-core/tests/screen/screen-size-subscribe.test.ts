// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserSizeProvider } from "../../src/screen-size-providers.js";

type Entries = Array<{ contentRect: { width: number; height: number } }>;
type Report = Array<number | undefined>;

const observers: StubResizeObserver[] = [];

class StubResizeObserver {
  disconnects = 0;
  constructor(readonly callback: (entries: Entries) => void) {
    observers.push(this);
  }
  observe(): void {}
  disconnect(): void {
    this.disconnects += 1;
  }
}

function sizeOf(element: HTMLElement, width: number, height: number): void {
  Object.defineProperty(element, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(element, "clientHeight", { value: height, configurable: true });
}

function collect(provider: ReturnType<typeof BrowserSizeProvider>): {
  seen: Report[];
  stop: () => void;
} {
  const seen: Report[] = [];
  const stop = provider.subscribe((...args: Report) => {
    seen.push(args);
  });
  return { seen, stop };
}

afterEach(() => {
  vi.unstubAllGlobals();
  observers.length = 0;
  sizeOf(document.documentElement, 0, 0);
});

describe("BrowserSizeProvider.subscribe reports what getSize reports", () => {
  it("subscribe reports the client size and dpr, not the entry content box", () => {
    vi.stubGlobal("devicePixelRatio", 3);
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    const element = document.createElement("div");
    sizeOf(element, 640, 480);
    const { seen } = collect(BrowserSizeProvider(element));
    observers[0]?.callback([{ contentRect: { width: 300, height: 200 } }]);
    expect(seen).toEqual([[640, 480, 3]]);
  });

  it("a window resize reaches subscribe when the target is html, default or explicit, and no other element", () => {
    vi.stubGlobal("devicePixelRatio", 2);
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    sizeOf(document.documentElement, 800, 600);
    const div = document.createElement("div");
    sizeOf(div, 100, 50);
    const byDefault = collect(BrowserSizeProvider());
    const explicit = collect(BrowserSizeProvider(document.documentElement));
    const other = collect(BrowserSizeProvider(div));
    window.dispatchEvent(new Event("resize"));
    expect(byDefault.seen).toEqual([[800, 600, 2]]);
    expect(explicit.seen).toEqual([[800, 600, 2]]);
    expect(other.seen).toEqual([]);
    for (const subscription of [byDefault, explicit, other]) subscription.stop();
  });

  it("unsubscribe stops the resize reports and disconnects the observer once", () => {
    vi.stubGlobal("devicePixelRatio", 1);
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    sizeOf(document.documentElement, 800, 600);
    const { seen, stop } = collect(BrowserSizeProvider());
    window.dispatchEvent(new Event("resize"));
    expect(seen).toHaveLength(1);
    stop();
    window.dispatchEvent(new Event("resize"));
    expect(seen).toHaveLength(1);
    expect(observers[0]?.disconnects).toBe(1);
  });

  it("unsubscribing one subscription keeps the other fed by resize", () => {
    vi.stubGlobal("devicePixelRatio", 1);
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    sizeOf(document.documentElement, 800, 600);
    const provider = BrowserSizeProvider();
    const first = collect(provider);
    const second = collect(provider);
    window.dispatchEvent(new Event("resize"));
    expect(first.seen).toHaveLength(1);
    expect(second.seen).toHaveLength(1);
    first.stop();
    window.dispatchEvent(new Event("resize"));
    expect(first.seen).toHaveLength(1);
    expect(second.seen).toHaveLength(2);
    second.stop();
  });
});

describe("BrowserSizeProvider.subscribe without ResizeObserver", () => {
  it("without ResizeObserver subscribe is a no-op: no report, no window listener, safe cleanup", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    sizeOf(document.documentElement, 800, 600);
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    try {
      const seen: Report[] = [];
      let stop: (() => void) | undefined;
      expect(() => {
        stop = BrowserSizeProvider(document.documentElement).subscribe((...args: Report) => {
          seen.push(args);
        });
      }).not.toThrow();
      expect(typeof stop).toBe("function");
      window.dispatchEvent(new Event("resize"));
      expect(seen).toEqual([]);
      expect(added).not.toHaveBeenCalled();
      expect(() => stop?.()).not.toThrow();
      expect(removed).not.toHaveBeenCalled();
    } finally {
      added.mockRestore();
      removed.mockRestore();
    }
  });
});
