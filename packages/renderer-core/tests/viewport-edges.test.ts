/**
 * @file The sides of a `pixelRect`: two viewports that share a side share its pixel.
 *
 * Real engine, real `RenderHostPlugin` and `ScreenPlugin`. The size of the page comes from a
 * `ScreenSizeProvider`, which reports a new size as a browser does.
 */
import { createEngine } from "@gwenjs/core/node";
import { definePlugin } from "@gwenjs/kit/plugin";
import type {
  CameraState,
  GwenPluginEngine,
  ScreenInfoStore,
  ViewportRegion,
} from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "#gwen/core";
import * as api from "../src/index.js";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Page {
  readonly engine: GwenEngine;
  /** The size provider reports a new size of the page. */
  resize(width: number, height: number, dpr: number): void;
}

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

/** A started engine with a render host, its `viewports`, and no screen service. */
async function hostEngine(viewports: Record<string, ViewportRegion>): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 8 });
  engines.push(engine);
  await engine.use(api.RenderHostPlugin({ viewports }));
  return engine;
}

/** A started engine whose page is `width` x `height` at density `dpr`. */
async function page(
  width: number,
  height: number,
  dpr: number,
  viewports: Record<string, ViewportRegion>,
): Promise<Page> {
  const engine = await hostEngine(viewports);
  let report: (width: number, height: number, dpr?: number) => void = () => {};
  let size = { width, height, dpr };
  await engine.use(
    api.ScreenPlugin({
      sizeProvider: {
        getSize: () => size,
        subscribe(callback) {
          report = callback;
          return () => {};
        },
      },
    }),
  );
  await engine.startExternal();
  return {
    engine,
    resize(w, h, d) {
      size = { width: w, height: h, dpr: d };
      report(w, h, d);
    },
  };
}

/** `writeViewportRect` of `id` in `out`. `out` is left as it is while the export is missing. */
function written(engine: Pick<GwenPluginEngine, "tryInject">, id: string, out: Rect): Rect {
  if (typeof api.writeViewportRect === "function") api.writeViewportRect(engine, id, out);
  return out;
}

function rectOf(engine: Pick<GwenPluginEngine, "tryInject">, id: string): Rect {
  return written(engine, id, { x: -1, y: -1, width: -1, height: -1 });
}

function addCamera(engine: GwenEngine, viewportId: string): void {
  const state: CameraState = {
    worldTransform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
    projection: { type: "orthographic", zoom: 1, near: -1, far: 1 },
    viewportId,
    active: true,
    priority: 0,
  };
  engine.inject("cameraManager").set(viewportId, state);
}

/** What `writeCameraViews` writes, by viewport. */
function cameraRects(engine: GwenEngine): Record<string, Rect> {
  const slots = [...engine.inject("viewportManager").getAll().keys()].map(() => ({
    viewportId: "",
    eye: "left" as const,
    viewMatrix: new Float32Array(16),
    projectionMatrix: new Float32Array(16),
    pixelRect: { x: -1, y: -1, width: -1, height: -1 },
  }));
  const count = api.writeCameraViews(engine, slots);
  return Object.fromEntries(slots.slice(0, count).map((slot) => [slot.viewportId, slot.pixelRect]));
}

const NINE_TENTHS = {
  left: { x: 0, y: 0, width: 0.9, height: 1 },
  right: { x: 0.9, y: 0, width: 0.1, height: 1 },
};

/** Who writes the side of `left` and of `right`: a camera, or `writeViewportRect` alone. */
async function sharedSide(withCamera: readonly string[]): Promise<void> {
  const { engine, resize } = await page(1004, 600, 1, NINE_TENTHS);
  for (const id of withCamera) addCamera(engine, id);
  const expected = [
    { dpr: 1, left: [0, 0, 904, 600], right: [904, 0, 100, 600] },
    { dpr: 1.5, left: [0, 0, 1355, 900], right: [1355, 0, 151, 900] },
    { dpr: 2, left: [0, 0, 1808, 1200], right: [1808, 0, 200, 1200] },
  ];
  for (const { dpr, left, right } of expected) {
    resize(1004, 600, dpr);
    const drawn = cameraRects(engine);
    expect(Object.keys(drawn)).toEqual(withCamera);
    const rects = ["left", "right"].map((id) => drawn[id] ?? rectOf(engine, id));
    expect({ dpr, rects: rects.map((r) => [r.x, r.y, r.width, r.height]) }).toEqual({
      dpr,
      rects: [left, right],
    });
  }
}

type Cut = readonly (readonly [start: number, length: number])[];

/** The cuts as a game writes them: each start and each length is its own literal. */
const CUTS: Readonly<Record<string, Cut>> = {
  halves: [
    [0, 0.5],
    [0.5, 0.5],
  ],
  thirds: [
    [0, 1 / 3],
    [1 / 3, 1 / 3],
    [2 / 3, 1 / 3],
  ],
  "0.9/0.1": [
    [0, 0.9],
    [0.9, 0.1],
  ],
  "0.7/0.1/0.2": [
    [0, 0.7],
    [0.7, 0.1],
    [0.8, 0.2],
  ],
  four: [
    [0, 0.25],
    [0.25, 0.25],
    [0.5, 0.25],
    [0.75, 0.25],
  ],
  "0.3/0.6/0.1": [
    [0, 0.3],
    [0.3, 0.6],
    [0.9, 0.1],
  ],
  // 4/6 + 1/6 is one unit in the last place under 5/6.
  sixths: [
    [0, 1 / 6],
    [1 / 6, 1 / 6],
    [2 / 6, 1 / 6],
    [3 / 6, 1 / 6],
    [4 / 6, 1 / 6],
    [5 / 6, 1 / 6],
  ],
};

describe("the sides of a pixelRect", () => {
  it("cuts 1004 at 904", async () => {
    const { engine } = await page(1004, 600, 1, NINE_TENTHS);
    addCamera(engine, "left");
    addCamera(engine, "right");

    expect(cameraRects(engine)).toEqual({
      left: { x: 0, y: 0, width: 904, height: 600 },
      right: { x: 904, y: 0, width: 100, height: 600 },
    });
  });

  it("no gap at any size", { timeout: 60_000 }, async () => {
    const viewports: Record<string, ViewportRegion> = {};
    for (const [name, cut] of Object.entries(CUTS)) {
      for (const [index, [start, length]] of cut.entries()) {
        viewports[`x ${name} ${index}`] = { x: start, y: 0, width: length, height: 1 };
        viewports[`y ${name} ${index}`] = { x: 0, y: start, width: 1, height: length };
      }
    }
    const { engine, resize } = await page(1, 1, 1, viewports);
    const out: Rect = { x: -1, y: -1, width: -1, height: -1 };
    const failures: string[] = [];
    for (const dpr of [1, 1.25, 1.5, 2, 3]) {
      for (let size = 1; size <= 2000; size += 1) {
        resize(size, size, dpr);
        for (const [name, cut] of Object.entries(CUTS)) {
          for (const axis of ["x", "y"] as const) {
            let end = 0;
            for (const index of cut.keys()) {
              const rect = written(engine, `${axis} ${name} ${index}`, out);
              const from = axis === "x" ? rect.x : rect.y;
              if (from !== end) failures.push(`${axis} ${name} ${size}@${dpr}: ${from} ≠ ${end}`);
              end = from + (axis === "x" ? rect.width : rect.height);
            }
            if (end !== Math.round(size * dpr)) {
              failures.push(`${axis} ${name} ${size}@${dpr}: ends at ${end}`);
            }
          }
        }
      }
    }

    expect({ count: failures.length, first: failures.slice(0, 5) }).toEqual({
      count: 0,
      first: [],
    });
  });

  it("two cameras share a side", async () => {
    await sharedSide(["left", "right"]);
  });

  it("no camera shares a side", async () => {
    await sharedSide([]);
  });

  it("one camera shares a side", async () => {
    await sharedSide(["left"]);
  });

  it("a float sum shares its side", async () => {
    // 0.3 + 0.6 is 0.8999999999999999, and 15 pixels put that side on a half pixel.
    const { engine } = await page(15, 10, 1, {
      middle: { x: 0.3, y: 0, width: 0.6, height: 1 },
      end: { x: 0.9, y: 0, width: 0.1, height: 1 },
    });
    addCamera(engine, "middle");
    addCamera(engine, "end");

    expect(cameraRects(engine)).toEqual({
      middle: { x: 5, y: 0, width: 9, height: 10 },
      end: { x: 14, y: 0, width: 1, height: 10 },
    });
  });

  it("a side keeps its half pixel", async () => {
    const { engine, resize } = await page(1203, 1203, 1, {
      wide: { x: 0, y: 0, width: 5 / 6, height: 1 },
      rest: { x: 5 / 6, y: 0, width: 1 / 6, height: 1 },
      tall: { x: 0, y: 0, width: 1, height: 5 / 6 },
      part: { x: 0, y: 0, width: 0.7, height: 1 },
      full: { x: 0, y: 0, width: 1, height: 1 },
    });
    const screen = engine.inject("screenService");

    // 5/6 of 1203 is 1002.5: the side is not rounded before it is in pixels.
    expect(screen.getOrCreateInfo("wide").pixels.width).toBe(1003);
    expect(screen.getOrCreateInfo("tall").pixels.height).toBe(1003);
    expect([rectOf(engine, "wide"), rectOf(engine, "rest"), rectOf(engine, "tall")]).toEqual([
      { x: 0, y: 0, width: 1003, height: 1203 },
      { x: 1003, y: 0, width: 200, height: 1203 },
      { x: 0, y: 0, width: 1203, height: 1003 },
    ]);

    // 0.7 of 45 is 31.499999999999996 in floats: it stays 31.
    resize(45, 45, 1);
    expect(rectOf(engine, "part").width).toBe(31);
    // So is a page of 45 at density 0.7: its canvas is 31 wide, and so is a full viewport.
    resize(45, 45, 0.7);
    expect(rectOf(engine, "full")).toEqual({ x: 0, y: 0, width: 31, height: 31 });
  });

  it("pixels span the rounded sides", async () => {
    const { engine, resize } = await page(1001, 600, 1, {
      left: { x: 0, y: 0, width: 0.5, height: 1 },
      right: { x: 0.5, y: 0, width: 0.5, height: 1 },
    });
    const screen = engine.inject("screenService");
    for (const dpr of [1, 1.5, 2]) {
      resize(1001, 600, dpr);
      const widths = ["left", "right"].map((id) => screen.getOrCreateInfo(id).pixels.width);
      expect({ dpr, widths }).toEqual({ dpr, widths: [501, 500] });
    }
    expect(["left", "right"].map((id) => rectOf(engine, id).width)).toEqual([1002, 1000]);
  });

  it("writes zeros, never NaN", async () => {
    const zeros = { x: 0, y: 0, width: 0, height: 0 };
    const viewports = {
      main: { x: 0, y: 0, width: 1, height: 1 },
      half: { x: 0.5, y: 0, width: 0.5, height: 1 },
      thin: { x: 0.5, y: 0, width: 0, height: 1 },
      flat: { x: 0, y: 0.5, width: 1, height: 0 },
    };
    const { engine, resize } = await page(0, 0, 1, viewports);
    expect([rectOf(engine, "main"), rectOf(engine, "half")]).toEqual([zeros, zeros]);
    resize(800, 600, 0);
    expect([rectOf(engine, "main"), rectOf(engine, "half")]).toEqual([zeros, zeros]);

    resize(800, 600, 1);
    expect(rectOf(engine, "thin")).toEqual({ x: 400, y: 0, width: 0, height: 600 });
    expect(rectOf(engine, "flat")).toEqual({ x: 0, y: 300, width: 800, height: 0 });
    const out = rectOf(engine, "half");
    expect(out).toEqual({ x: 400, y: 0, width: 400, height: 600 });
    engine.inject("viewportManager").remove("half");
    expect(written(engine, "half", out)).toEqual(zeros);
    expect(rectOf(engine, "unknown")).toEqual(zeros);

    const noScreen = await hostEngine(viewports);
    await noScreen.startExternal();
    expect(rectOf(noScreen, "main")).toEqual(zeros);
    expect(rectOf({ tryInject: () => undefined }, "main")).toEqual(zeros);

    // An unknown viewport asks the service for no info: GWEN's service would log and keep one.
    const asked: string[] = [];
    const custom = await customService(viewports, { width: 10, height: 10 }, 1, asked);
    expect(rectOf(custom, "unknown")).toEqual(zeros);
    expect(asked).toEqual([]);
  });

  it("a page width not whole", async () => {
    const { engine } = await page(1000.5, 600, 2, { main: { x: 0, y: 0, width: 1, height: 1 } });
    addCamera(engine, "main");

    expect(cameraRects(engine)).toEqual({ main: { x: 0, y: 0, width: 2001, height: 1200 } });
  });

  it("another screen service", async () => {
    const engine = await customService(
      {
        part: { x: 0.5, y: 0.25, width: 0.5, height: 0.25 },
        none: { x: 0.5, y: 0.25, width: 0, height: 0 },
      },
      { width: 333, height: 101 },
      1.5,
      [],
    );
    addCamera(engine, "part");
    addCamera(engine, "none");

    // x: 0.5 / 0.5 * 333 * 1.5 = 499.5. y: 0.25 / 0.25 * 101 * 1.5 = 151.5.
    const part = { x: 500, y: 152, width: 500, height: 152 };
    const none = { x: 0, y: 0, width: 500, height: 152 };
    expect(cameraRects(engine)).toEqual({ part, none });
    expect([rectOf(engine, "part"), rectOf(engine, "none")]).toEqual([part, none]);
  });

  it("a new region, two engines", async () => {
    const half = { p: { x: 0.5, y: 0, width: 0.5, height: 1 } };
    const wide = await page(1004, 600, 1, half);
    const narrow = await page(800, 400, 1, half);
    expect(rectOf(wide.engine, "p")).toEqual({ x: 502, y: 0, width: 502, height: 600 });

    wide.engine.inject("viewportManager").set("p", NINE_TENTHS.right);

    expect(rectOf(wide.engine, "p")).toEqual({ x: 904, y: 0, width: 100, height: 600 });
    expect(rectOf(narrow.engine, "p")).toEqual({ x: 400, y: 0, width: 400, height: 400 });
  });
});

/** An engine whose `screenService` is not GWEN's: every viewport has `pixels` at density `dpr`. */
async function customService(
  viewports: Record<string, ViewportRegion>,
  pixels: { width: number; height: number },
  dpr: number,
  asked: string[],
): Promise<GwenEngine> {
  const service: ScreenInfoStore = {
    devicePixelRatio: dpr,
    getOrCreateInfo(id) {
      asked.push(id);
      return { pixels, dpr, bounds: undefined };
    },
    registerBoundsProvider() {},
    hasBoundsProvider: () => false,
    computeBoundsFor: () => undefined,
    setContainerSize() {},
    removeViewport() {},
    computeAllBounds() {},
  };
  const engine = await hostEngine(viewports);
  await engine.use(
    definePlugin({ provides: ["screenService"] }, () => ({
      name: "test:other-screen",
      setup(target: GwenPluginEngine) {
        target.provide("screenService", service);
      },
    }))(),
  );
  await engine.startExternal();
  return engine;
}
