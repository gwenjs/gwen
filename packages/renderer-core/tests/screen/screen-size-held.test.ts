// @vitest-environment happy-dom
/** @file The size a `ResizeObserver` reports is given once, before the next picture. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPluginEngine } from "@gwenjs/schema";
import { createManagerServices } from "../../src/create-manager-services.js";
import { setCameraPass } from "../../src/layer-manager.js";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import { BrowserSizeProvider, type ScreenSizeProvider } from "../../src/screen-size-providers.js";
import type { SurfaceRendererService } from "../../src/types.js";
import { recorder, renderHost, rendererPlugin, surface } from "../helpers/render-host.js";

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

/** The observers of `element` report: no event of the window. */
function observed(element: Element, width: number, height: number): void {
  sizeOf(element, width, height);
  for (const observer of observers) if (observer.observed.has(element)) observer.callback();
}

function root(width: number, height: number): HTMLElement {
  vi.stubGlobal("ResizeObserver", StubResizeObserver);
  vi.stubGlobal("matchMedia", stubMatchMedia);
  vi.stubGlobal("devicePixelRatio", 1);
  const element = document.createElement("div");
  sizeOf(element, width, height);
  document.body.appendChild(element);
  roots.push(element);
  return element;
}

/** A plugin that notes in `read` the width of `main`, in hooks it registers in its setup. */
const sizeReader = (read: string[]) =>
  definePlugin({ provides: [] }, () => ({
    name: "test:size-reader",
    setup(engine: GwenPluginEngine) {
      const { pixels } = engine.inject("screenService").getOrCreateInfo("main");
      engine.hooks.hook("engine:tick", () => void read.push(`tick ${pixels.width}`));
      engine.hooks.hook("engine:render", () => void read.push(`render ${pixels.width}`));
    },
  }))();

/**
 * A started game on `container`, driven by `advance()`. `log` holds `resize WxH@dpr` and
 * `renderViews` of its renderer. `provider` is the `screenSizeProvider` service of the game.
 * `reader` is installed after `ScreenPlugin`.
 */
async function game(
  container: HTMLElement,
  provider?: ScreenSizeProvider,
  reader?: ReturnType<typeof sizeReader>,
) {
  const log: string[] = [];
  const engine = await createEngine({ maxEntities: 32, physicsHz: 60 });
  engines.push(engine);
  await engine.use(renderHost({ container }));
  await engine.use(ScreenPlugin());
  if (reader !== undefined) await engine.use(reader);
  if (provider !== undefined) engine.provide("screenSizeProvider", provider);
  const drawn: SurfaceRendererService = {
    ...surface("probe", 0, recorder()),
    resize: (width, height, dpr) => void log.push(`resize ${width}x${height}@${dpr}`),
    renderViews: () => void log.push("renderViews"),
  };
  await engine.use(rendererPlugin(drawn, true));
  await engine.startExternal();
  const info = engine.inject("screenService").getOrCreateInfo("main");
  return {
    engine,
    log,
    resizes: (): string[] => log.filter((line) => line.startsWith("resize ")),
    pixels: (): [number, number] => [info.pixels.width, info.pixels.height],
  };
}

/** A picture with no step: no `engine:tick`. */
const picture = (engine: GwenEngine): Promise<void> => engine.advance(0.001);

/** Viewport `main` and no `layerManager`: a game with no render host. */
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
  sizeOf(document.documentElement, 0, 0);
  observers.length = 0;
  densities.clear();
  vi.unstubAllGlobals();
});

describe("ScreenPlugin, a size the observer reports", () => {
  it("a window resize drops the held size", async () => {
    const container = root(400, 300);
    const a = await game(container);

    observed(container, 500, 300);
    expect(a.resizes()).toEqual(["resize 400x300@1"]);

    sizeOf(container, 600, 300);
    window.dispatchEvent(new Event("resize"));
    expect(a.resizes()).toEqual(["resize 400x300@1", "resize 600x300@1"]);

    await picture(a.engine);
    expect(a.resizes()).toEqual(["resize 400x300@1", "resize 600x300@1"]);
    expect(a.pixels()).toEqual([600, 300]);
  });

  it("a density change drops the held size", async () => {
    const container = root(400, 300);
    const a = await game(container);

    observed(container, 500, 300);
    sizeOf(container, 600, 300);
    vi.stubGlobal("devicePixelRatio", 2);
    for (const listener of densities) listener();
    expect(a.resizes()).toEqual(["resize 400x300@1", "resize 600x300@2"]);

    await picture(a.engine);
    expect(a.resizes()).toEqual(["resize 400x300@1", "resize 600x300@2"]);
    expect(a.pixels()).toEqual([600, 300]);
  });

  it("a viewport change keeps the held-back size", async () => {
    const container = root(400, 300);
    const a = await game(container);
    const viewports = a.engine.inject("viewportManager");
    const half = { x: 0, y: 0, width: 0.5, height: 1 };

    // The element is wider and the observer has not reported yet.
    sizeOf(container, 500, 300);
    viewports.set("main", half);
    expect(a.pixels()).toEqual([200, 300]);

    observed(container, 500, 300);
    viewports.set("main", { x: 0, y: 0, width: 1, height: 1 });
    expect(a.pixels()).toEqual([400, 300]);
    viewports.set("main", half);
    expect(a.pixels()).toEqual([200, 300]);
    expect(a.resizes()).toEqual(["resize 400x300@1"]);

    await picture(a.engine);
    expect(a.pixels()).toEqual([250, 300]);
    expect(a.resizes()).toEqual(["resize 400x300@1", "resize 500x300@1"]);
  });

  it("no step, size before renderViews", async () => {
    const container = root(400, 300);
    const a = await game(container);
    let ticks = 0;
    a.engine.hooks.hook("engine:tick", () => void (ticks += 1));
    setCameraPass(a.engine.inject("layerManager"), () => {
      a.log.push(`camera pass ${a.pixels().join("x")}`);
    });
    a.log.length = 0;

    observed(container, 500, 300);
    expect(a.log).toEqual([]);
    await picture(a.engine);
    expect(a.log).toEqual(["resize 500x300@1", "camera pass 500x300", "renderViews"]);
    expect(ticks).toBe(0);

    // A picture with a step gives it before that step reads it.
    let stepped: [number, number] | undefined;
    a.engine.hooks.hook("engine:update", () => void (stepped = a.pixels()));
    observed(container, 600, 300);
    await a.engine.advance(1 / 60);
    expect([ticks, stepped]).toEqual([1, [600, 300]]);

    // With no render host, `useScreen()` has it in the render of that picture.
    const html = document.documentElement;
    sizeOf(html, 800, 600);
    const bare = await createEngine({ maxEntities: 32, physicsHz: 60 });
    engines.push(bare);
    await bare.use(viewportsOnly());
    await bare.use(ScreenPlugin());
    await bare.startExternal();
    const info = bare.inject("screenService").getOrCreateInfo("main");
    observed(html, 640, 600);
    expect(info.pixels.width).toBe(800);
    await picture(bare);
    expect(info.pixels.width).toBe(640);
  });

  it("a tick hook of a plugin reads the held size", async () => {
    const container = root(400, 300);
    const read: string[] = [];
    const a = await game(container, undefined, sizeReader(read));

    observed(container, 500, 300);
    // Held until the picture: the hooks below read a size given for them.
    expect(a.resizes()).toEqual(["resize 400x300@1"]);
    await a.engine.advance(1 / 60);
    expect(read).toEqual(["tick 500", "render 500"]);

    // With no render host, a render hook of a plugin has it too in a picture with no step.
    const html = document.documentElement;
    sizeOf(html, 800, 600);
    const bareRead: string[] = [];
    const bare = await createEngine({ maxEntities: 32, physicsHz: 60 });
    engines.push(bare);
    await bare.use(viewportsOnly());
    await bare.use(ScreenPlugin());
    await bare.use(sizeReader(bareRead));
    await bare.startExternal();
    observed(html, 640, 600);
    await picture(bare);
    expect(bareRead).toEqual(["render 640"]);
  });

  it("a size held at stop reaches nothing", async () => {
    const container = root(400, 300);
    const a = await game(container);

    observed(container, 500, 300);
    await a.engine.stop();
    observed(container, 600, 300);

    expect(a.resizes()).toEqual(["resize 400x300@1"]);
    expect(a.pixels()).toEqual([400, 300]);
  });

  it("a game BrowserSizeProvider holds the last size", async () => {
    const container = root(400, 300);
    const own = root(200, 100);
    const a = await game(container, BrowserSizeProvider(own));

    observed(own, 250, 100);
    observed(own, 300, 100);
    expect(a.resizes()).toEqual(["resize 200x100@1"]);
    await picture(a.engine);
    expect(a.resizes()).toEqual(["resize 200x100@1", "resize 300x100@1"]);

    // Back to the given size before the picture: nothing to give.
    observed(own, 350, 100);
    observed(own, 300, 100);
    await picture(a.engine);
    expect(a.resizes()).toEqual(["resize 200x100@1", "resize 300x100@1"]);
    expect(a.pixels()).toEqual([300, 100]);
  });
});
