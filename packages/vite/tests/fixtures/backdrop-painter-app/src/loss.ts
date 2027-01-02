/**
 * Painters kept from one picture to the next, while the browser empties their canvases. It counts the
 * canvases of the page and the contexts asked of them.
 */
import * as renderer from "@gwenjs/renderer-core";
import type { Backdrop, BackdropPainter } from "@gwenjs/renderer-core";
import { backdrop, coloursOf, mapOf, own, screen, SIZE } from "./draw";

/** A context that a canvas was asked for. `pixel`: the canvas had one pixel at that time. */
type Asked = Record<"canvas", HTMLCanvasElement> &
  Record<"context", RenderingContext | null> & { type: string; pixel: boolean };

const VIEW = { ...SIZE, zoom: 1 };
const asked: Asked[] = [];
const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
const real: (this: HTMLCanvasElement, type: string, options?: unknown) => RenderingContext | null =
  descriptor?.value;
let watched = false;
/** The asks for a witness that the page refuses still. */
let refusals = 0;

function countCanvases(): void {
  if (watched) return;
  watched = true;
  const seen = new WeakSet<HTMLCanvasElement>();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    ...descriptor,
    value(this: HTMLCanvasElement, type: string, options?: unknown) {
      const pixel = this.width === 1 && this.height === 1;
      // A witness has one pixel: refused here, as a browser with no context to give.
      if (pixel && !seen.has(this) && refusals > 0) {
        refusals -= 1;
        return null;
      }
      const context = real.call(this, type, options);
      if (!seen.has(this)) {
        seen.add(this);
        asked.push({ canvas: this, context, type, pixel });
      }
      return context;
    },
  });
}

const witnesses = (): Asked[] =>
  asked.filter((one) => !own.has(one.canvas) && (one.type === "webgl" || one.pixel));

const webgl = (): WebGLRenderingContext[] =>
  witnesses().flatMap(({ context }) => (context instanceof WebGLRenderingContext ? [context] : []));

const painters: { painter: BackdropPainter; map: Backdrop; sky: Backdrop }[] = [];
let told = 0;

async function skyPicture(): Promise<HTMLImageElement> {
  const canvas = document.createElement("canvas");
  own.add(canvas);
  [canvas.width, canvas.height] = [5, 7];
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#0000ff";
    context.fillRect(0, 0, 5, 7);
  }
  const image = new Image();
  image.src = canvas.toDataURL();
  await image.decode();
  return image;
}

/** Refuses the next `times` asks for a witness. */
export function refuse(times: number): void {
  countCanvases();
  refusals = times;
}

/** The asks that are to be refused still. */
export const toRefuse = (): number => refusals;

/** One more painter, which keeps a map and a picture that repeats, and has drawn both once. */
export async function keep(): Promise<void> {
  countCanvases();
  const painter = renderer.createBackdropPainter(() => (told += 1));
  const map = await mapOf(painter);
  const sky = backdrop(painter.copiesOf(await skyPicture(), "both"), [-7.3, 11.7]);
  painters.push({ painter, map, sky });
  const one = screen(painter);
  one(VIEW, map);
  one(VIEW, sky);
}

/** The pixels of the first look, by picture. */
const first = new Map<string, string[]>();

/** What the last painter draws: its map and its sky, straight and turned. */
export function look(): Looks | undefined {
  const kept = painters.at(-1);
  if (kept === undefined) return undefined;
  const seen = (name: string, angle: number, one: Backdrop) => {
    const pixel = screen(kept.painter)({ ...VIEW, angle }, one);
    const pixels: string[] = [];
    for (let y = 0; y < SIZE.height; y += 1) {
      for (let x = 0; x < SIZE.width; x += 1) pixels.push(pixel(x, y));
    }
    const before = first.get(name) ?? pixels;
    first.set(name, before);
    return {
      colours: coloursOf(pixel),
      changed: pixels.filter((colour, at) => colour !== before[at]).length,
    };
  };
  return {
    map: seen("map", 0, kept.map),
    turnedMap: seen("turnedMap", Math.PI / 6, kept.map),
    sky: seen("sky", 0, kept.sky),
    turnedSky: seen("turnedSky", Math.PI / 6, kept.sky),
  };
}

/** Ends a painter: its copies stay. */
export function end(at: number): void {
  painters[at]?.painter.end();
}

/** Gives back the copies of a painter. */
export function free(at: number): void {
  painters[at]?.sky.cells?.free();
}

export function count(): Witnesses {
  const all = witnesses();
  return {
    flat: all.filter(({ type }) => type === "2d").length,
    webgl: all.filter(({ type }) => type === "webgl").length,
    live: all.filter(({ canvas, context }) =>
      context instanceof WebGLRenderingContext ? !context.isContextLost() : canvas.width === 1,
    ).length,
    told,
  };
}

const once = (target: EventTarget, type: string): Promise<void> =>
  new Promise((done) => target.addEventListener(type, () => done(), { once: true }));

/** A canvas of the page, drawn on: `restored` says that the browser can draw again. */
let back: Promise<void> | undefined;

export function armLoss(): void {
  const canvas = document.createElement("canvas");
  own.add(canvas);
  canvas.width = canvas.height = 16;
  canvas.getContext("2d")?.fillRect(0, 0, 16, 16);
  document.body.append(canvas);
  back = once(canvas, "contextrestored");
}

export const returned = (): Promise<void> | undefined => back;

let extensions: { context: WebGLRenderingContext; ext: WEBGL_lose_context }[] = [];

/** Loses the WebGL context of each witness, as a loss of the graphics process does in WebKit. */
export async function lose(): Promise<void> {
  extensions = webgl().flatMap((context) => {
    // A context that is lost already sends no event: it is skipped.
    const ext = context.isContextLost() ? null : context.getExtension("WEBGL_lose_context");
    return ext ? [{ context, ext }] : [];
  });
  for (const { context, ext } of extensions) {
    const lost = once(context.canvas, "webglcontextlost");
    ext.loseContext();
    await lost;
  }
}

export async function restore(): Promise<void> {
  for (const { context, ext } of extensions) {
    const restored = once(context.canvas, "webglcontextrestored");
    ext.restoreContext();
    await restored;
  }
}

let emptied: HTMLCanvasElement[] = [];

/** Empties every canvas that a painter has now, as the browser did. */
export function empty(): number {
  emptied = asked
    .filter((one) => one.type === "2d" && !one.pixel && !own.has(one.canvas))
    .map(({ canvas }) => canvas)
    .filter(({ width }) => width > 0);
  for (const canvas of emptied) canvas.width = Number(canvas.width);
  return emptied.length;
}

/** The emptied canvases that are still held. */
export const stillHeld = (): number => emptied.filter(({ width }) => width > 0).length;
