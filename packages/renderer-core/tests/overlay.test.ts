// @vitest-environment happy-dom
/// <reference types="vite/client" />
/**
 * The collider overlay, from a hand-made `physics2d:debug` list, on real engines and the real render
 * host. The 2D context of the canvas is recorded: the canvas is the platform, not the thing tested.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { CameraProjection, DebugCollider2D, ViewportRegion } from "@gwenjs/schema";
import { RenderHostPlugin, ScreenPlugin } from "../src/index.js";
import { MockSizeProvider } from "../src/testing/mock-size-provider.js";

// Read by a glob: on a tree with no debug entry each test fails on what it asserts, not on the import.
const entry = import.meta.glob<typeof import("../src/debug.js")>("../src/debug.ts");

interface Stroke {
  colour: string;
  width: number;
  clip: string;
  /** Each segment as "x,y x,y", in device pixels. */
  lines: string[];
}
interface Sheet {
  strokes: Stroke[];
  texts: string[];
}

const sheets = new WeakMap<HTMLCanvasElement, Sheet>();

function sheetOf(canvas: HTMLCanvasElement): Sheet {
  const sheet = sheets.get(canvas) ?? { strokes: [], texts: [] };
  sheets.set(canvas, sheet);
  return sheet;
}

const round = (value: number): number => Math.round(value * 100) / 100 + 0;

function recordingContext(canvas: HTMLCanvasElement): object {
  const sheet = sheetOf(canvas);
  const saved: string[] = [];
  let lines: string[] = [];
  let at = "";
  let box = "";
  let clip = "";
  const context = {
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    font: "",
    save: () => void saved.push(clip),
    restore: () => void (clip = saved.pop() ?? ""),
    beginPath: () => void (lines = []),
    rect: (...sides: number[]) => void (box = sides.join(",")),
    clip: () => void (clip = box),
    moveTo: (x: number, y: number) => void (at = `${round(x)},${round(y)}`),
    lineTo(x: number, y: number) {
      const to = `${round(x)},${round(y)}`;
      lines.push(`${at} ${to}`);
      at = to;
    },
    setLineDash: () => {},
    stroke() {
      sheet.strokes.push({ colour: context.strokeStyle, width: context.lineWidth, clip, lines });
    },
    fillText: (text: string) => void sheet.texts.push(text),
    clearRect() {
      sheet.strokes = [];
      sheet.texts = [];
    },
  };
  return context;
}

const platformContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
const engines = new Set<GwenEngine>();

beforeEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value(this: HTMLCanvasElement) {
      return recordingContext(this);
    },
  });
});

afterEach(async () => {
  for (const engine of engines) await engine.stop();
  engines.clear();
  document.body.replaceChildren();
  if (platformContext !== undefined) {
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", platformContext);
  }
});

const box = (over: Partial<DebugCollider2D> = {}): DebugCollider2D => ({
  shape: { kind: "box", hw: 10, hh: 5 },
  x: 0,
  y: 0,
  angle: 0,
  state: "static",
  sensor: false,
  ...over,
});

interface Options {
  list?: DebugCollider2D[];
  visible?: boolean;
  /** `false`: no `physics2d:debug` service. */
  debug?: boolean;
  root?: HTMLElement;
  viewports?: Record<string, ViewportRegion>;
}

/** A started engine with the render host, a 200x100 screen and the overlay. */
async function open(options: Options = {}) {
  const { list = [box()], visible = true, debug = true, viewports } = options;
  const engine = await createEngine({ maxEntities: 32, physicsHz: 60 });
  engines.add(engine);
  const root = options.root ?? document.body.appendChild(document.createElement("div"));
  const screen = MockSizeProvider({ width: 200, height: 100 });
  let reads = 0;
  await engine.use(RenderHostPlugin({ container: root, viewports }));
  await engine.use(ScreenPlugin({ sizeProvider: screen }));
  if (debug) {
    const colliders = () => {
      reads += 1;
      return list;
    };
    await engine.use(
      definePlugin({ provides: ["physics2d:debug"] }, () => ({
        name: "test:debug-list",
        setup: (host) => host.provide("physics2d:debug", { visible, colliders }),
      }))(),
    );
  }
  const load = entry["../src/debug.ts"];
  if (load !== undefined) await engine.use((await load()).ColliderOverlayPlugin());
  await engine.startExternal();
  const canvas = [...root.querySelectorAll("canvas")].at(-1);
  return {
    engine,
    root,
    screen,
    canvas,
    reads: () => reads,
    sheet: (): Sheet => (canvas === undefined ? { strokes: [], texts: [] } : sheetOf(canvas)),
    lines: () => (canvas === undefined ? [] : sheetOf(canvas).strokes.map((one) => one.lines)),
    /** Two steps: the second one has the same camera before and after, so nothing is blended. */
    async frames() {
      await engine.advance(1 / 60);
      await engine.advance(1 / 60);
    },
    /** An orthographic camera at `x`, `y` on a viewport, or what `over` says. */
    look(
      over: {
        id?: string;
        x?: number;
        y?: number;
        z?: number;
        pitch?: number;
        turn?: number;
        zoom?: number;
        active?: boolean;
        projection?: CameraProjection;
      } = {},
    ) {
      const { id = "main", x = 0, y = 0, z = 0, pitch = 0, turn = 0, zoom = 1 } = over;
      engine.inject("cameraManager").set(id, {
        viewportId: id,
        active: over.active ?? true,
        priority: 0,
        worldTransform: { position: { x, y, z }, rotation: { x: pitch, y: 0, z: turn } },
        projection: over.projection ?? { type: "orthographic", zoom, near: -1, far: 1 },
      });
    },
  };
}

describe("collider overlay", () => {
  it("polygon and polyline", async () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ];
    const world = await open({
      list: [
        box({ shape: { kind: "polygon", points: [...points, { x: 0, y: 10 }] } }),
        box({ shape: { kind: "polyline", points: [...points, { x: 10, y: 10 }] }, x: 20 }),
      ],
    });
    world.look();
    await world.frames();
    expect(world.lines()).toEqual([
      ["100,50 110,50", "110,50 100,60", "100,60 100,50"],
      ["120,50 130,50", "130,50 130,60"],
    ]);
    expect(world.sheet().strokes.map((one) => one.width)).toEqual([2, 2]);

    world.look({ zoom: 4 });
    await world.frames();
    expect(world.lines()[0]?.[0]).toBe("100,50 140,50");
    expect(world.sheet().strokes.map((one) => one.width)).toEqual([2, 2]);
  });

  it("two viewports", async () => {
    const world = await open({
      viewports: {
        left: { x: 0, y: 0, width: 0.5, height: 1 },
        right: { x: 0.5, y: 0, width: 0.5, height: 1 },
      },
    });
    world.look({ id: "left" });
    world.look({ id: "right", x: 10 });
    await world.frames();
    expect(world.sheet().strokes.map((one) => [one.clip, one.lines[0]])).toEqual([
      ["0,0,100,100", "40,45 60,45"],
      ["100,0,100,100", "130,45 150,45"],
    ]);
  });

  it("turned camera", async () => {
    // The box is turned by a quarter too: its 10x5 half sides swap in the world.
    const world = await open({ list: [box({ x: 20, angle: Math.PI / 2 })] });
    world.look({ turn: Math.PI / 2 });
    await world.frames();
    expect(world.lines()).toEqual([
      ["90,25 110,25", "110,25 110,35", "110,35 90,35", "90,35 90,25"],
    ]);
  });

  it("perspective camera", async () => {
    const line = (...ys: number[]): DebugCollider2D =>
      box({ shape: { kind: "polyline", points: ys.map((y) => ({ x: 0, y })) } });
    // The camera is 10 above the plane and looks along +y: what has y below 0 is behind it.
    const world = await open({ list: [box({ y: -40 }), line(20, -20), line(-20, 20)] });
    world.look({
      z: 10,
      pitch: Math.PI / 2,
      projection: { type: "perspective", fov: Math.PI / 2, near: 0.1, far: 1000 },
    });
    await world.frames();
    const [behind, leaving, entering] = world.lines();
    expect(behind).toEqual([]);
    expect(leaving).toEqual(["100,75 100,50050"]);
    expect(entering).toEqual(["100,50050 100,75"]);
  });

  it("no active camera", async () => {
    const world = await open();
    const text = ["Colliders: no active camera"];
    await world.frames();
    expect([world.sheet().texts, world.sheet().strokes]).toEqual([text, []]);
    world.look({ active: false });
    await world.frames();
    expect(world.sheet().texts).toEqual(text);
    world.look();
    await world.frames();
    expect([world.sheet().texts, world.sheet().strokes.length]).toEqual([[], 1]);
  });

  it("resize and ratio", async () => {
    const world = await open();
    world.look();
    world.screen.emit(400, 200, 2);
    await world.frames();
    const { canvas } = world;
    expect([canvas?.width, canvas?.height]).toEqual([800, 400]);
    expect([canvas?.style.width, canvas?.style.height]).toEqual(["400px", "200px"]);
    expect(world.lines()[0]?.[0]).toBe("380,190 420,190");
    expect(world.sheet().strokes[0]?.width).toBe(4);
  });

  it("no debug service", async () => {
    const without = await open({ debug: false });
    const shown = await open();
    await without.frames();
    await shown.frames();
    const canvases = (world: typeof shown) => world.root.querySelectorAll("canvas").length;
    expect([canvases(without), canvases(shown)]).toEqual([0, 1]);
  });

  it("start state", async () => {
    const hidden = await open({ visible: false });
    const shown = await open({ visible: true });
    hidden.look();
    shown.look();
    await hidden.frames();
    await shown.frames();
    expect([hidden.lines(), hidden.reads()]).toEqual([[], 0]);
    expect(shown.sheet().strokes).toHaveLength(1);
  });

  it("stop and two engines", async () => {
    // One root for both, as two engines with no container share `document.body`.
    const root = document.body.appendChild(document.createElement("div"));
    const first = await open({ root });
    const second = await open({ root, list: [box({ state: "dynamic" })] });
    first.look();
    second.look();
    await first.frames();
    await second.frames();
    const colours = (sheet: Sheet) => sheet.strokes.map((one) => one.colour);
    expect([colours(first.sheet()), colours(second.sheet())]).toEqual([["#0000ff"], ["#00ff00"]]);

    // Removing the plugin alone removes its canvas, and the other engine keeps drawing.
    await first.engine.unuse("gwen:collider-overlay");
    expect([...root.querySelectorAll("canvas")]).toEqual([second.canvas]);
    await second.frames();
    expect(colours(second.sheet())).toEqual(["#00ff00"]);
    await second.engine.stop();
    engines.delete(second.engine);
    expect(root.querySelectorAll("canvas")).toHaveLength(0);
  });
});
