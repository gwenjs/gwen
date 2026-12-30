// @vitest-environment happy-dom
/** @file The size of a game is the one of the root bound to its `LayerManager`. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenLogEntry, GwenPluginEngine } from "@gwenjs/schema";
import { createManagerServices } from "../../src/create-manager-services.js";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import {
  recorder,
  renderHost,
  rendererPlugin,
  surface,
  type SurfaceRecord,
} from "../helpers/render-host.js";

const engines: GwenEngine[] = [];
const roots: HTMLElement[] = [];
const observers: StubResizeObserver[] = [];

class StubResizeObserver {
  readonly observed = new Set<Element>();
  constructor(readonly callback: () => void) {
    observers.push(this);
  }
  observe(element: Element): void {
    this.observed.add(element);
  }
  disconnect(): void {
    this.observed.clear();
  }
}

/** The media queries that have a listener. */
const densities = new Set<() => void>();

const stubMatchMedia = (): unknown => ({
  addEventListener: (_type: string, listener: () => void) => void densities.add(listener),
  removeEventListener: (_type: string, listener: () => void) => void densities.delete(listener),
});

function sizeOf(element: Element, width: number, height: number): void {
  Object.defineProperty(element, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(element, "clientHeight", { value: height, configurable: true });
}

/** A change of size the browser reports: the event of the window, then the observers of `element`. */
function report(element: Element): void {
  window.dispatchEvent(new Event("resize"));
  for (const observer of observers) if (observer.observed.has(element)) observer.callback();
}

function browser(): void {
  vi.stubGlobal("ResizeObserver", StubResizeObserver);
  vi.stubGlobal("matchMedia", stubMatchMedia);
  vi.stubGlobal("devicePixelRatio", 1);
  sizeOf(document.documentElement, 1024, 768);
}

function root(width: number, height: number): HTMLElement {
  const element = document.createElement("div");
  sizeOf(element, width, height);
  document.body.appendChild(element);
  roots.push(element);
  return element;
}

async function open(entries?: GwenLogEntry[]): Promise<GwenEngine> {
  const engine = await createEngine({
    maxEntities: 32,
    ...(entries === undefined
      ? {}
      : { logger: { providers: [{ handle: (entry: GwenLogEntry) => void entries.push(entry) }] } }),
  });
  engines.push(engine);
  return engine;
}

/** A started game on `container`, and what its renderer is told. */
async function game(
  container: HTMLElement,
): Promise<{ engine: GwenEngine; seen: SurfaceRecord["resizes"] }> {
  const rec = recorder();
  const engine = await open();
  await engine.use(renderHost({ container }));
  await engine.use(ScreenPlugin());
  await engine.use(rendererPlugin(surface("probe", 0, rec), true));
  await engine.startExternal();
  return { engine, seen: rec.resizes };
}

function mainPixels(engine: GwenEngine): [number, number] {
  const { width, height } = engine.inject("screenService").getOrCreateInfo("main").pixels;
  return [width, height];
}

/** Viewport `main` and no `layerManager`: a game with no root. */
const viewportsOnly = definePlugin({ provides: ["viewportManager"] }, () => ({
  name: "test:viewports-only",
  setup(engine: GwenPluginEngine) {
    const { viewportManager } = createManagerServices(engine);
    viewportManager.set("main", { x: 0, y: 0, width: 1, height: 1 });
    engine.provide("viewportManager", viewportManager);
  },
}));

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
  for (const element of roots.splice(0)) element.remove();
  sizeOf(document.body, 0, 0);
  observers.length = 0;
  densities.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ScreenPlugin, the size of the root", () => {
  it("two engines, two roots, also after a stop", async () => {
    browser();
    const rootA = root(400, 300);
    const rootB = root(200, 150);
    const a = await game(rootA);
    const b = await game(rootB);
    expect([a.seen, b.seen]).toEqual([[[400, 300, 1]], [[200, 150, 1]]]);
    expect([mainPixels(a.engine), mainPixels(b.engine)]).toEqual([
      [400, 300],
      [200, 150],
    ]);

    sizeOf(rootA, 500, 300);
    report(rootA);
    expect(a.seen).toEqual([
      [400, 300, 1],
      [500, 300, 1],
    ]);
    expect(b.seen).toEqual([[200, 150, 1]]);

    await a.engine.stop();
    sizeOf(rootA, 999, 999);
    sizeOf(rootB, 210, 150);
    report(rootA);
    report(rootB);
    expect(a.seen).toHaveLength(2);
    expect(b.seen).toEqual([
      [200, 150, 1],
      [210, 150, 1],
    ]);
  });

  it("bound root, else html unwarned", async () => {
    browser();
    const bound = await game(root(400, 300));
    expect(mainPixels(bound.engine)).toEqual([400, 300]);

    const entries: GwenLogEntry[] = [];
    const rootless = await open(entries);
    await rootless.use(viewportsOnly());
    await rootless.use(ScreenPlugin());
    await rootless.startExternal();
    expect(mainPixels(rootless)).toEqual([1024, 768]);
    expect(entries.filter((entry) => entry.level === "warn")).toEqual([]);

    // An unknown viewport is warned, with its advice in development.
    rootless.inject("screenService").getOrCreateInfo("typo");
    const warned = entries.filter((entry) => entry.level === "warn").map((entry) => entry.message);
    expect(warned.join().includes("Known viewports: ['main']")).toBe(__GWEN_DEV__);
  });

  it("body with no height keeps the page size", async () => {
    browser();
    sizeOf(document.body, 1000, 0);
    const { seen } = await game(document.body);
    // Each side of 0 is the one of `<html>`, 1024 by 768, until `body` has its own.
    sizeOf(document.body, 0, 300);
    report(document.body);
    sizeOf(document.body, 400, 300);
    report(document.body);
    // Another root keeps its 0.
    const other = await game(root(500, 0));
    expect([seen, other.seen]).toEqual([
      [
        [1000, 768, 1],
        [1024, 300, 1],
        [400, 300, 1],
      ],
      [[500, 0, 1]],
    ]);
  });

  it("equal size not resent", async () => {
    browser();
    const container = root(400, 300);
    const { seen } = await game(container);
    report(container);
    expect(seen).toEqual([[400, 300, 1]]);

    sizeOf(container, 500, 300);
    report(container);
    expect(seen).toEqual([
      [400, 300, 1],
      [500, 300, 1],
    ]);

    // Another density with the same size is news.
    vi.stubGlobal("devicePixelRatio", 2);
    report(container);
    expect(seen).toEqual([
      [400, 300, 1],
      [500, 300, 1],
      [500, 300, 2],
    ]);
  });

  it("stop releases all", async () => {
    browser();
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const resizes = (spy: typeof added | typeof removed): number =>
      spy.mock.calls.filter(([type]) => type === "resize").length;
    const held = () => ({
      observed: observers.flatMap((observer) => [...observer.observed]),
      resize: resizes(added) - resizes(removed),
      density: densities.size,
    });
    const container = root(400, 300);
    const { engine } = await game(container);
    expect(held()).toEqual({ observed: [container], resize: 1, density: 1 });
    await engine.stop();
    expect(held()).toEqual({ observed: [], resize: 0, density: 0 });
  });
});
