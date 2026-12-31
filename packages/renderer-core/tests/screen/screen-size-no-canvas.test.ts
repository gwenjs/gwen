// @vitest-environment happy-dom
/** @file With a render host, a size a `ResizeObserver` reports waits only while a canvas is mounted. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPluginEngine } from "@gwenjs/schema";
import { ColliderOverlayPlugin } from "../../src/debug.js";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import {
  BrowserSizeProvider,
  StaticSizeProvider,
  type ScreenSizeProvider,
} from "../../src/screen-size-providers.js";
import { RENDERER_CONTRACT_VERSION, type RendererService } from "../../src/types.js";
import { recorder, renderHost, surface } from "../helpers/render-host.js";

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

function sizeOf(element: Element, width: number, height: number): void {
  Object.defineProperty(element, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(element, "clientHeight", { value: height, configurable: true });
}

/** The observers of `element` report. */
function observed(element: Element, width: number, height: number): void {
  sizeOf(element, width, height);
  for (const observer of observers) if (observer.observed.has(element)) observer.callback();
}

function root(width: number, height: number): HTMLElement {
  vi.stubGlobal("ResizeObserver", StubResizeObserver);
  vi.stubGlobal("devicePixelRatio", 1);
  const element = document.createElement("div");
  sizeOf(element, width, height);
  document.body.appendChild(element);
  roots.push(element);
  return element;
}

/** A renderer of HTML layers: no canvas. `log` holds each size it is given. */
function htmlLayers(log: string[]): RendererService {
  const layer = document.createElement("div");
  return {
    name: "html",
    contractVersion: RENDERER_CONTRACT_VERSION,
    layers: { hud: { order: 100, coordinate: "screen" } },
    mount() {},
    unmount() {},
    getLayerElement: () => layer,
    resize: (width, height) => void log.push(`${width}x${height}`),
  };
}

/** A shown list of no collider, for the collider overlay. */
const physicsDebug = definePlugin({ provides: ["physics2d:debug"] }, () => ({
  name: "test:debug-list",
  setup(engine: GwenPluginEngine) {
    engine.provide("physics2d:debug", { visible: true, colliders: () => [], rays: () => [] });
  },
}));

interface Options {
  /** The `screenSizeProvider` service of the game. */
  provider?: ScreenSizeProvider;
  /** A real `ColliderOverlayPlugin`, shown. */
  overlay?: boolean;
}

/** A started game on `container` with HTML layers, driven by `advance()`. */
async function game(container: HTMLElement, options: Options = {}) {
  const log: string[] = [];
  const engine = await createEngine({ maxEntities: 32, physicsHz: 60 });
  engines.push(engine);
  await engine.use(renderHost({ container }));
  await engine.use(ScreenPlugin());
  if (options.provider !== undefined) engine.provide("screenSizeProvider", options.provider);
  if (options.overlay === true) {
    await engine.use(physicsDebug());
    await engine.use(ColliderOverlayPlugin());
  }
  engine.inject("layerManager").register(htmlLayers(log));
  await engine.startExternal();
  const layers = engine.inject("layerManager");
  const info = engine.inject("screenService").getOrCreateInfo("main");
  return {
    engine,
    /** Each size given to the HTML layers, in order. */
    log,
    /** Mounts a surface: a canvas. */
    mount: (name: string, order = 0) => layers.register(surface(name, order, recorder())),
    unmount: (name: string) => layers.unregister(name),
    width: (): number => info.pixels.width,
    /** A picture with no step. */
    picture: () => engine.advance(0.001),
  };
}

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
  for (const element of roots.splice(0)) element.remove();
  observers.length = 0;
  vi.unstubAllGlobals();
});

describe("ScreenPlugin, a size waits only while a canvas is mounted", () => {
  it("a late surface holds, its removal gives at once", async () => {
    const container = root(400, 300);
    const a = await game(container);

    a.mount("late");
    observed(container, 500, 300);
    expect(a.width()).toBe(400);
    await a.picture();
    expect(a.width()).toBe(500);

    a.unmount("late");
    observed(container, 600, 300);
    expect(a.width()).toBe(600);
    expect(a.log).toEqual(["400x300", "500x300", "600x300"]);
  });

  it("two surfaces, held until both are gone", async () => {
    const container = root(400, 300);
    const a = await game(container);
    a.mount("one", 0);
    a.mount("two", 1);

    a.unmount("one");
    observed(container, 500, 300);
    expect(a.width()).toBe(400);
    await a.picture();
    expect(a.width()).toBe(500);

    a.unmount("two");
    observed(container, 600, 300);
    expect(a.width()).toBe(600);
    expect(a.log).toEqual(["400x300", "500x300", "600x300"]);
  });

  it("a held size is given once or dropped by a newer one", async () => {
    const container = root(400, 300);
    const a = await game(container);

    a.mount("one");
    observed(container, 500, 300);
    a.unmount("one");
    expect(a.log).toEqual(["400x300"]);
    await a.picture();
    await a.picture();
    expect(a.log).toEqual(["400x300", "500x300"]);

    a.mount("one");
    observed(container, 600, 300);
    a.unmount("one");
    observed(container, 700, 300);
    expect(a.log).toEqual(["400x300", "500x300", "700x300"]);
    await a.picture();
    expect(a.log).toEqual(["400x300", "500x300", "700x300"]);
    expect(a.width()).toBe(700);
  });

  it("own providers with no canvas", async () => {
    // The game's provider hands its callback on to a `BrowserSizeProvider` of the root.
    const container = root(400, 300);
    const inner = BrowserSizeProvider(container);
    const handsOn: ScreenSizeProvider = {
      getSize: () => inner.getSize(),
      subscribe: (callback) => inner.subscribe(callback),
    };
    const a = await game(container, { provider: handsOn });
    observed(container, 500, 300);
    expect(a.log).toEqual(["400x300", "500x300"]);

    const other = root(200, 100);
    const elsewhere = root(400, 300);
    const b = await game(elsewhere, { provider: BrowserSizeProvider(other) });
    observed(other, 250, 100);
    expect(b.log).toEqual(["200x100", "250x100"]);

    const sized = root(400, 300);
    const c = await game(sized, { provider: StaticSizeProvider({ width: 640, height: 360 }) });
    observed(sized, 500, 300);
    await c.picture();
    expect([c.width(), c.log]).toEqual([640, ["640x360"]]);
  });

  it("two games, each its own rule", async () => {
    const left = root(400, 300);
    const right = root(400, 300);
    const drawn = await game(left);
    drawn.mount("one");
    const html = await game(right);

    observed(left, 500, 300);
    observed(right, 600, 300);
    expect([drawn.width(), html.width()]).toEqual([400, 600]);
    await drawn.picture();
    expect([drawn.width(), html.width()]).toEqual([500, 600]);
  });

  it("no canvas, nothing after stop", async () => {
    const container = root(400, 300);
    const a = await game(container);

    observed(container, 500, 300);
    expect(a.log).toEqual(["400x300", "500x300"]);
    await a.engine.stop();
    observed(container, 600, 300);
    expect(a.log).toEqual(["400x300", "500x300"]);
    expect(a.width()).toBe(500);
  });

  it("the collider overlay counts while shown", async () => {
    const container = root(400, 300);
    const a = await game(container, { overlay: true });
    const overlay = a.engine.inject("colliderOverlay");
    expect(overlay.visible).toBe(true);

    observed(container, 500, 300);
    expect(a.width()).toBe(400);
    await a.picture();
    expect(a.width()).toBe(500);

    overlay.toggle(false);
    observed(container, 600, 300);
    expect(a.width()).toBe(600);

    overlay.toggle(true);
    observed(container, 700, 300);
    expect(a.width()).toBe(600);
  });
});
