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
import type { CameraProjection, DebugCollider2D, DebugRay2D, ViewportRegion } from "@gwenjs/schema";
import { RenderHostPlugin, ScreenPlugin } from "../src/index.js";
import { MockSizeProvider } from "../src/testing/mock-size-provider.js";

// Read by a glob: on a tree with no debug entry each test fails on what it asserts, not on the import.
const entry = import.meta.glob<typeof import("../src/debug.js")>("../src/debug.ts");

interface Stroke {
  colour: string;
  width: number;
  clip: string;
  /** The dash pattern at the stroke; empty for a plain line. */
  dash: number[];
  /** Each segment as "x,y x,y", in device pixels. */
  lines: string[];
}
interface Sheet {
  strokes: Stroke[];
  texts: string[];
}

const sheets = new WeakMap<HTMLCanvasElement, Sheet>();
/** Every `clearRect`, on any canvas: each draw starts with one. */
let clears = 0;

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
  let dash: number[] = [];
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
    setLineDash: (pattern: number[]) => void (dash = [...pattern]),
    stroke() {
      const { strokeStyle: colour, lineWidth: width } = context;
      sheet.strokes.push({ colour, width, clip, dash, lines });
    },
    fillText: (text: string) => void sheet.texts.push(text),
    clearRect() {
      clears += 1;
      sheet.strokes = [];
      sheet.texts = [];
    },
  };
  return context;
}

const platformContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
const platformListen = window.addEventListener;
const platformUnlisten = window.removeEventListener;
/** The `keydown` listeners that are on `window` now: the platform records them. */
const keyListeners = new Set<EventListenerOrEventListenerObject>();
const engines = new Set<GwenEngine>();

beforeEach(() => {
  keyListeners.clear();
  window.addEventListener = (type: string, listener: EventListenerOrEventListenerObject) => {
    if (type === "keydown") keyListeners.add(listener);
    platformListen.call(window, type, listener);
  };
  window.removeEventListener = (type: string, listener: EventListenerOrEventListenerObject) => {
    if (type === "keydown") keyListeners.delete(listener);
    platformUnlisten.call(window, type, listener);
  };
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
  window.addEventListener = platformListen;
  window.removeEventListener = platformUnlisten;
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
  rays?: DebugRay2D[];
  visible?: boolean;
  /** `false`: no `physics2d:debug` service. */
  debug?: boolean;
  root?: HTMLElement;
  viewports?: Record<string, ViewportRegion>;
  /** Runs after the installs and before `engine:init`. */
  beforeStart?: (engine: GwenEngine) => void;
}

/** What a key press of the toggle key sends, from `target`. */
function press(init: KeyboardEventInit = {}, target: EventTarget = document.body): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, ...init }));
}

/** A started engine with the render host, a 200x100 screen and the overlay. */
async function open(options: Options = {}) {
  const { list = [box()], rays = [], visible = true, debug = true, viewports } = options;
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
        setup: (host) => host.provide("physics2d:debug", { visible, colliders, rays: () => rays }),
      }))(),
    );
  }
  const load = entry["../src/debug.ts"];
  if (load !== undefined) await engine.use((await load()).ColliderOverlayPlugin());
  options.beforeStart?.(engine);
  await engine.startExternal();
  const canvas = [...root.querySelectorAll("canvas")].at(-1);
  const overlay = () => engine.tryInject("colliderOverlay");
  const canvases = () => [...root.querySelectorAll("canvas")];
  return {
    engine,
    root,
    screen,
    canvas,
    overlay,
    canvases,
    /** The `visible` of the service and the canvases in the root. */
    state: () => [overlay()?.visible, canvases().length],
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

  it("asleep is a plain red line", async () => {
    // The sensor first: its dashes must not stay on the next line.
    const world = await open({
      list: [box({ state: "asleep", sensor: true }), box({ state: "asleep" })],
    });
    world.look();
    await world.frames();
    expect(world.sheet().strokes.map((one) => [one.colour, one.dash])).toEqual([
      ["#ff00ff", [6, 4]],
      ["#ff0000", []],
    ]);
  });

  it("service start value", async () => {
    const shown = await open();
    const hidden = await open({ visible: false });
    expect([shown.overlay()?.visible, hidden.overlay()?.visible]).toEqual([true, false]);
  });

  it("toggle shows and hides", async () => {
    const world = await open({ visible: false });
    world.look();
    await world.frames();
    world.overlay()?.toggle();
    // The next frame draws.
    await world.engine.advance(1 / 60);
    const [first] = world.canvases();
    expect([world.state(), first && sheetOf(first).strokes.length]).toEqual([[true, 1], 1]);

    world.overlay()?.toggle(true);
    world.overlay()?.toggle(true);
    expect(world.canvases()).toEqual([first]);
    expect(world.state()).toEqual([true, 1]);
    const states = [false, false, undefined, undefined].map((wanted) => {
      world.overlay()?.toggle(wanted);
      return world.state();
    });
    expect(states).toEqual([
      [false, 0],
      [false, 0],
      [true, 1],
      [false, 0],
    ]);
  });

  it("hidden leaves nothing", async () => {
    const world = await open();
    world.look();
    await world.frames();
    world.overlay()?.toggle(false);
    // No frame ran: the canvas and its pixels are already off the page.
    expect([world.canvas?.isConnected, world.canvases()]).toEqual([false, []]);
    const before = [world.reads(), clears];
    await world.frames();
    expect([world.reads(), clears]).toEqual(before);
  });

  it("toggle before start", async () => {
    const early: (boolean | undefined)[] = [];
    const shown = await open({
      visible: false,
      beforeStart(engine) {
        const overlay = engine.tryInject("colliderOverlay");
        overlay?.toggle();
        early.push(overlay?.visible);
      },
    });
    const hidden = await open({
      beforeStart: (engine) => engine.tryInject("colliderOverlay")?.toggle(false),
    });
    expect(early).toEqual([false]);
    expect([shown.state(), hidden.state()]).toEqual([
      [true, 1],
      [false, 0],
    ]);
  });

  it("F2 toggles", async () => {
    const world = await open();
    press();
    const first = world.state();
    press();
    expect([first, world.state()]).toEqual([
      [false, 0],
      [true, 1],
    ]);
  });

  it("F2 ignored", async () => {
    const world = await open();
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const inside = editable.appendChild(document.createElement("span"));
    const input = document.createElement("input");
    const area = document.createElement("textarea");
    document.body.append(input, area, editable);
    const modifiers = ["repeat", "ctrlKey", "altKey", "metaKey", "shiftKey"];
    const seen: (boolean | undefined)[] = [];
    for (const modifier of modifiers) {
      press({ [modifier]: true });
      seen.push(world.overlay()?.visible);
    }
    for (const field of [input, area, editable, inside]) {
      press({}, field);
      seen.push(world.overlay()?.visible);
    }
    expect(seen).toEqual(Array.from({ length: 9 }, () => true));
    // The control: the same key, alone, does toggle.
    press();
    expect(world.state()).toEqual([false, 0]);
  });

  it("without debug the service stays off", async () => {
    const without = await open({
      debug: false,
      beforeStart: (engine) => engine.tryInject("colliderOverlay")?.toggle(true),
    });
    without.overlay()?.toggle();
    without.overlay()?.toggle(true);
    expect([without.state(), keyListeners.size]).toEqual([[false, 0], 0]);
    await open();
    expect(keyListeners.size).toBe(1);
  });

  it("stop and unuse remove the key", async () => {
    const first = await open();
    const second = await open();
    expect(keyListeners.size).toBe(2);
    const unused = first.overlay();
    await first.engine.unuse("gwen:collider-overlay");
    expect(keyListeners.size).toBe(1);
    unused?.toggle(true);
    expect([unused?.visible, first.canvases()]).toEqual([false, []]);

    const stopped = second.overlay();
    await second.engine.stop();
    engines.delete(second.engine);
    expect(keyListeners.size).toBe(0);
    stopped?.toggle(true);
    expect([stopped?.visible, second.canvases()]).toEqual([false, []]);
  });

  it("F2 on two engines", async () => {
    const first = await open();
    const second = await open();
    press();
    const both = [first.state(), second.state()];
    first.overlay()?.toggle();
    expect([both, [first.state(), second.state()]]).toEqual([
      [
        [false, 0],
        [false, 0],
      ],
      [
        [true, 1],
        [false, 0],
      ],
    ]);
  });

  const CYAN = "#00ffff";
  /** A ray from `start` to `end`, with a hit at `end` when a normal is given. */
  const ray = (
    start: [number, number],
    end: [number, number],
    normal?: [number, number],
  ): DebugRay2D => ({
    start: { x: start[0], y: start[1] },
    end: { x: end[0], y: end[1] },
    ...(normal === undefined
      ? {}
      : { hit: { point: { x: end[0], y: end[1] }, normal: { x: normal[0], y: normal[1] } } }),
  });
  const drawn = (sheet: Sheet) =>
    sheet.strokes.map(({ colour, width, dash, lines }) => ({ colour, width, dash, lines }));

  it("a ray with its hit", async () => {
    // The sensor is drawn first: its dashes must not stay on the ray.
    const world = await open({
      list: [box({ sensor: true, x: 500 })],
      rays: [ray([-20, 0], [10, 0], [0, -1]), ray([-20, 0], [10, 0], [0, 0])],
    });
    world.look();
    await world.frames();
    const cross = ["106,50 114,50", "110,46 110,54"];
    const line = "80,50 110,50";
    expect(drawn(world.sheet()).slice(1)).toEqual([
      { colour: CYAN, width: 2, dash: [], lines: [line, ...cross, "110,50 110,34"] },
      { colour: CYAN, width: 2, dash: [], lines: [line, ...cross] },
    ]);

    // The cross and the normal keep their size on screen under a zoom.
    world.look({ zoom: 4 });
    await world.frames();
    expect(world.lines()[1]).toEqual([
      "20,50 140,50",
      "136,50 144,50",
      "140,46 140,54",
      "140,50 140,34",
    ]);

    // Twice the device pixels per CSS pixel: twice the sizes.
    world.look();
    world.screen.emit(200, 100, 2);
    await world.frames();
    expect(drawn(world.sheet())[1]).toEqual({
      colour: CYAN,
      width: 4,
      dash: [],
      lines: ["160,100 220,100", "212,100 228,100", "220,92 220,108", "220,100 220,68"],
    });
  });

  it("a ray that misses", async () => {
    const world = await open({ list: [], rays: [ray([0, 0], [30, 40])] });
    world.look();
    await world.frames();
    expect(drawn(world.sheet())).toEqual([
      { colour: CYAN, width: 2, dash: [], lines: ["100,50 130,90"] },
    ]);
  });

  it("rays under the cameras", async () => {
    const split = await open({
      list: [],
      rays: [ray([0, 0], [20, 0], [1, 0])],
      viewports: {
        left: { x: 0, y: 0, width: 0.5, height: 1 },
        right: { x: 0.5, y: 0, width: 0.5, height: 1 },
      },
    });
    split.look({ id: "left" });
    // A quarter turn: a world point (x, y) is at the region centre + (y, -x).
    split.look({ id: "right", turn: Math.PI / 2 });
    await split.frames();
    expect(split.sheet().strokes.map((one) => [one.clip, one.lines])).toEqual([
      ["0,0,100,100", ["50,50 70,50", "66,50 74,50", "70,46 70,54", "70,50 86,50"]],
      ["100,0,100,100", ["150,50 150,30", "146,30 154,30", "150,26 150,34", "150,30 150,14"]],
    ]);

    // The camera is 10 above the plane and looks along +y: what has y below 0 is behind it.
    const world = await open({
      list: [],
      rays: [
        ray([0, 20], [0, -20], [1, 0]),
        ray([0, -30], [0, -20], [1, 0]),
        ray([0, -20], [0, 20], [1, 0]),
      ],
    });
    world.look({
      z: 10,
      pitch: Math.PI / 2,
      projection: { type: "perspective", fov: Math.PI / 2, near: 0.1, far: 1000 },
    });
    await world.frames();
    // A cut point gets no mark; a visible one does, of the same size on screen.
    expect(world.lines()).toEqual([
      ["100,75 100,50050"],
      [],
      ["100,50050 100,75", "96,75 104,75", "100,71 100,79", "100,75 116,75"],
    ]);
  });
});
