// @vitest-environment happy-dom
/** @file `toGamePoint` of the screen service: the game point under a point of the page. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import { recorder, renderHost, rendererPlugin, surface } from "../helpers/render-host.js";
import { sizeService } from "../helpers/screen-size-service.js";

/** Left, top, width and height, in page pixels. */
type Box = readonly [number, number, number, number];

const engines: GwenEngine[] = [];
const reports: Array<() => void> = [];

/** Its observers report when a test runs `reports`. */
class StubResizeObserver {
  constructor(report: () => void) {
    reports.push(report);
  }
  observe(): void {}
  disconnect(): void {}
}

/** Lays `element` out at `box`, with no border and no scroll bar. */
function place(element: Element, [left, top, width, height]: Box): void {
  const sides = { Width: Math.round(width), Height: Math.round(height) };
  Object.defineProperties(element, {
    getBoundingClientRect: {
      value: () => new DOMRect(left, top, width, height),
      configurable: true,
    },
    clientWidth: { value: sides.Width, configurable: true },
    clientHeight: { value: sides.Height, configurable: true },
    offsetWidth: { value: sides.Width, configurable: true },
    offsetHeight: { value: sides.Height, configurable: true },
  });
}

interface Options {
  /** The size of the game. Absent: the one of its root. */
  size?: readonly [number, number];
  root?: HTMLElement;
  /** The box of the root. */
  at?: Box;
  /** The box of the canvas of its surface. Absent: no surface. */
  canvas?: Box | undefined;
  viewport?: string;
}

async function setUp(options: Options = {}) {
  const root = options.root ?? document.body.appendChild(document.createElement("div"));
  place(root, options.at ?? [0, 0, 640, 360]);
  const engine = await createEngine({ maxEntities: 32, physicsHz: 60 });
  engines.push(engine);
  const viewports = options.viewport
    ? { [options.viewport]: { x: 0, y: 0, width: 0.5, height: 1 } }
    : undefined;
  await engine.use(renderHost({ container: root, viewports }));
  await engine.use(ScreenPlugin());
  if (options.size !== undefined) await engine.use(sizeService(...options.size));
  const drawn = recorder();
  if (options.canvas !== undefined) {
    await engine.use(rendererPlugin(surface("probe", 0, drawn), true));
  }
  const screen = engine.inject("screenService");
  const point = (x: number, y: number) => {
    const out = { x: 0, y: 0, scaleX: 0, scaleY: 0 };
    screen.toGamePoint?.(x, y, out);
    return out;
  };
  return { engine, root, drawn, point };
}

async function game(options: Options = {}) {
  const made = await setUp(options);
  await made.engine.startExternal();
  const { canvas } = made.drawn;
  if (canvas !== null && options.canvas !== undefined) place(canvas, options.canvas);
  return made;
}

const HALF: Box = [40, 20, 320, 180];
const at = (x: number, y: number, scaleX: number, scaleY: number) => ({ x, y, scaleX, scaleY });

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
  reports.length = 0;
  vi.unstubAllGlobals();
  document.body.replaceWith(document.createElement("body"));
});

describe("ScreenService.toGamePoint", () => {
  it("not stretched", async () => {
    const a = await game({ size: [320, 180], canvas: HALF });
    expect(a.point(120, 65)).toEqual(at(80, 45, 1, 1));
  });

  it("a side of 0", async () => {
    const thin = await game({ size: [640, 360], canvas: [40, 20, 0, 180] });
    expect(thin.point(120, 65)).toEqual(at(80, 90, 1, 2));
    const flat = await game({ size: [640, 360], canvas: [40, 20, 320, 0] });
    expect(flat.point(120, 65)).toEqual(at(160, 45, 2, 1));
    const none = await game({ size: [0, 360], canvas: HALF });
    expect(none.point(120, 65)).toEqual(at(80, 90, 1, 2));
  });

  it("two games", async () => {
    const a = await game({ size: [640, 360], canvas: HALF, viewport: "left" });
    const b = await game({ size: [800, 600], canvas: [0, 300, 200, 150], viewport: "hud" });
    expect(a.point(120, 65)).toEqual(at(160, 90, 2, 2));
    expect(b.point(120, 375)).toEqual(at(480, 300, 4, 4));
    expect(a.point(120, 65)).toEqual(at(160, 90, 2, 2));
  });

  it("under a pixel", async () => {
    const part: Box = [0, 0, 200.6, 150.6];
    for (const canvas of [part, undefined]) {
      const own = await game({ at: part, canvas });
      expect(own.point(100, 50)).toEqual(at(100, 50, 1, 1));
      const big = await game({ size: [640, 640], at: part, canvas });
      const { scaleX, scaleY } = big.point(100, 50);
      expect(scaleX).toBeCloseTo(640 / 200.6, 10);
      expect(scaleY).toBeCloseTo(640 / 150.6, 10);
    }
    const edge = await game({ size: [640, 360], canvas: [0, 0, 639.01, 361] });
    expect([edge.point(0, 0).scaleX, edge.point(0, 0).scaleY]).toEqual([1, 360 / 361]);
  });

  it("body styles", async () => {
    const styled = new MutationObserver(() => {});
    const watch = () =>
      styled.observe(document.body, { attributes: true, attributeFilter: ["style"] });
    const drawn = await game({ size: [640, 360], root: document.body, canvas: HALF });
    watch();
    expect(drawn.point(120, 65)).toEqual(at(160, 90, 2, 2));
    expect(styled.takeRecords()).toEqual([]);
    // The next render host writes the style of `body` at its mount.
    styled.disconnect();
    await drawn.engine.stop();

    const bare = await game({ size: [640, 360], root: document.body });
    watch();
    expect(bare.point(120, 65)).toEqual(at(120, 65, 1, 1));
    expect(styled.takeRecords()).toEqual([]);
    // Control: with a height ratio that is not 1, the height of `body` is asked, on its style.
    place(document.body, [0, 0, 640, 180]);
    bare.point(120, 65);
    expect(styled.takeRecords()).not.toEqual([]);
    styled.disconnect();
  });

  it("a held size", async () => {
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    const a = await game({ at: [0, 0, 400, 300], canvas: [0, 0, 400, 300] });
    place(a.root, [0, 0, 800, 300]);
    if (a.drawn.canvas !== null) place(a.drawn.canvas, [0, 0, 800, 300]);
    for (const report of reports) report();
    expect(a.point(100, 50)).toEqual(at(50, 50, 0.5, 1));
    await a.engine.advance(0.001);
    expect(a.point(100, 50)).toEqual(at(100, 50, 1, 1));
  });

  it("a size with no canvas", async () => {
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    const a = await game({ at: [0, 0, 400, 300] });
    place(a.root, [0, 0, 800, 300]);
    for (const report of reports) report();
    expect(a.point(100, 50)).toEqual(at(100, 50, 1, 1));
  });

  it("late surface", async () => {
    const a = await game({ size: [640, 360], at: [10, 10, 640, 360] });
    const late = recorder();
    a.engine.inject("layerManager").register(surface("late", 0, late));
    if (late.canvas !== null) place(late.canvas, HALF);
    expect(a.point(120, 65)).toEqual(at(160, 90, 2, 2));
    a.engine.inject("layerManager").unregister("late");
    expect(a.point(120, 65)).toEqual(at(110, 55, 1, 1));
  });

  it("no root or stopped", async () => {
    const given = at(120, 65, 1, 1);
    const a = await setUp({ size: [640, 360], at: HALF });
    expect(a.point(120, 65)).toEqual(given);
    await a.engine.startExternal();
    // Control: started, the point is measured.
    expect(a.point(120, 65)).toEqual(at(160, 90, 2, 2));
    await a.engine.stop();
    expect(a.point(120, 65)).toEqual(given);

    // With no DOM, the render host binds no root.
    const bare = await createEngine({ maxEntities: 32, physicsHz: 60 });
    engines.push(bare);
    vi.stubGlobal("document", undefined);
    await bare.use(renderHost());
    await bare.use(ScreenPlugin());
    await bare.use(sizeService(640, 360));
    await bare.startExternal();
    const out = { x: 0, y: 0, scaleX: 0, scaleY: 0 };
    bare.inject("screenService").toGamePoint?.(120, 65, out);
    expect(out).toEqual(given);
  });
});
