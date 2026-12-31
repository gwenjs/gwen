/** Checks a page of `drawingPage` against the rules of `#gwen/visual`, on its pixels only. */
import {
  CASES,
  DRAWING_VIEWPORT,
  areaOf,
  colourAt,
  distanceTo,
  mixedAt,
  over,
  pointsOf,
  shapesOf,
  type Rgb,
  type Shape,
} from "./drawing/cases.js";
import { readPng, type Picture } from "./drawing/png.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import type { ConformanceFinding } from "./types.js";

export { DRAWING_VIEWPORT };

/** The part of a page that is read. A `Page` of Playwright is one. */
export interface DrawingTarget {
  evaluate(script: string): Promise<unknown>;
  screenshot(): Promise<Uint8Array>;
}

export interface CheckDrawingOptions {
  /** Device pixels for one CSS pixel, as the browser was opened: 1 or 2. */
  readonly density: number;
}

/** A channel of a pixel may differ by this much, of 255. */
const TOLERANCE = 24;
/**
 * Near the edge of a round or turned shape, two renderers blend a pixel differently: up to 67 of
 * 255 in a probe of 2026-12-28 at density 2 (its log `probe-2.log`, not in this repository). A
 * pixel that differs is forgiven there within this many CSS pixels of the computed edge.
 * Distances measured with the fixture of `drawing.pw.ts`, Chromium of Playwright 1.63.0 on
 * macOS, 2026-12-30, at density 1 and 2:
 * - as it is: no pixel of a round or turned case differs;
 * - moved by 0.5 px: they differ up to 0.83 and 0.70 px from the edge, so it is forgiven;
 * - turned 5 degrees too far: up to 3.86 and 3.88 px, so it is a finding.
 */
const EDGE = 1;

const finding = (message: string, hint: string): ConformanceFinding => ({
  code: ConformanceErrorCodes.DRAWING,
  message,
  hint,
});

/** Waits for the page, then draws the reference with a plain canvas 2D, on nothing. */
function script(shapes: readonly Shape[]): string {
  const { width, height } = DRAWING_VIEWPORT;
  return `new Promise((done) => {
  let late = false;
  setTimeout(() => (late = true), 5000);
  const reply = async () => {
    const page = globalThis.__gwenDrawing === true;
    const loading = globalThis.__gwenDrawing === "pictures";
    const under = globalThis.__gwenDrawing === "under";
    const density = devicePixelRatio;
    const state = { page, loading, under, width: innerWidth, height: innerHeight, density };
    // A page that is not ready is not compared: nothing to draw.
    if (!page) return done({ ...state, reference: "" });
    const shapes = ${JSON.stringify(shapes)};
    const images = new Map();
    for (const { picture } of shapes) {
      if (!picture || images.has(picture.sheet.url)) continue;
      const image = new Image();
      image.src = picture.sheet.url;
      const decoded = await image.decode().then(() => true, () => false);
      if (!decoded) return done({ ...state, reference: "" });
      images.set(picture.sheet.url, image);
    }
    const canvas = document.createElement("canvas");
    canvas.width = ${width} * density;
    canvas.height = ${height} * density;
    const context = canvas.getContext("2d");
    for (const s of shapes) {
      context.setTransform(density, 0, 0, density, 0, 0);
      context.translate(s.x, s.y);
      context.rotate(s.turn);
      context.scale(s.sx, s.sy);
      context.globalAlpha = s.alpha;
      if (s.picture) {
        const { sheet, frame: [x, y, w, h], copy: [cw, ch], flipX, flipY, tint, pixelated } = s.picture;
        const tile = document.createElement("canvas");
        [tile.width, tile.height] = [w, h];
        const ink = tile.getContext("2d");
        ink.drawImage(images.get(sheet.url), x, y, w, h, 0, 0, w, h);
        if (tint) {
          const pixels = ink.getImageData(0, 0, w, h);
          pixels.data.forEach((c, i) => {
            if (i % 4 < 3) pixels.data[i] = Math.round((c * tint[i % 4]) / 255);
          });
          ink.putImageData(pixels, 0, 0);
        }
        context.imageSmoothingEnabled = !pixelated;
        context.translate(s.left + (flipX ? s.w : 0), s.top + (flipY ? s.h : 0));
        context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
        for (let i = 0; i < s.w; i += cw) {
          for (let j = 0; j < s.h; j += ch) context.drawImage(tile, i, j, cw, ch);
        }
        continue;
      }
      context.fillStyle = s.color;
      context.beginPath();
      if (s.round) context.ellipse(s.left + s.w / 2, s.top + s.h / 2, s.w / 2, s.h / 2, 0, 0, 2 * Math.PI);
      else context.rect(s.left, s.top, s.w, s.h);
      context.fill();
    }
    done({ ...state, reference: canvas.toDataURL() });
  };
  const wait = () => {
    const settled = globalThis.__gwenDrawing === true || globalThis.__gwenDrawing === "under";
    if (!settled && !late) return requestAnimationFrame(wait);
    requestAnimationFrame(() => requestAnimationFrame(reply));
  };
  wait();
})`;
}

interface State {
  readonly page: boolean;
  /** The page still waits for its pictures. */
  readonly loading?: boolean;
  /** The page found no scene asleep under it. */
  readonly under?: boolean;
  readonly width: number;
  readonly height: number;
  readonly density: number;
  readonly reference: string;
}

const isState = (value: unknown): value is State =>
  typeof value === "object" &&
  value !== null &&
  "page" in value &&
  "width" in value &&
  "height" in value &&
  "density" in value &&
  "reference" in value &&
  typeof value.reference === "string";

/** Why the page cannot be compared, or nothing. */
function unfit(state: State, density: number): ConformanceFinding | undefined {
  const { width, height } = DRAWING_VIEWPORT;
  if (state.loading) {
    return finding(
      "the pictures of the page did not load",
      "preloadImage must resolve. When it rejects, its error is in the console of the page.",
    );
  }
  if (state.under) {
    return finding(
      'the game has no kept scene "drawing-under"',
      'Add src/scenes/under.ts: export const Under = defineScene("drawing-under", drawingPage(visual), { keepAlive: true });',
    );
  }
  if (!state.page) {
    return finding(
      "the page is not ready: it does not run drawingPage",
      'Make drawingPage the content of the main scene. Define the scene "drawing-cover" with { overlay: "modal" }.',
    );
  }
  if (state.density !== density) {
    return finding(
      `the page is at density ${state.density}, not ${density}`,
      "Open the browser with the density given to checkDrawing.",
    );
  }
  if (state.width !== width || state.height !== height) {
    return finding(
      `the page is ${state.width}x${state.height}`,
      `Set the viewport to DRAWING_VIEWPORT, ${width}x${height}.`,
    );
  }
  return undefined;
}

const rgbAt = ({ width, data }: Picture, x: number, y: number): Rgb => {
  const at = (y * width + x) * 4;
  return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
};

const differs = (a: Rgb, b: Rgb): boolean =>
  a.some((channel, i) => Math.abs(channel - (b[i] ?? 0)) > TOLERANCE);

/**
 * What is wrong with case `index`, with its hint: its reference at a computed point, else its
 * pixels.
 */
function compare(
  index: number,
  shot: Picture,
  reference: Picture,
  density: number,
): [what: string, hint: string][] {
  const shapes = shapesOf(index);
  const background = rgbAt(shot, 0, 0);
  const expected = (x: number, y: number): Rgb => {
    const at = (y * reference.width + x) * 4;
    return over(background, rgbAt(reference, x, y), (reference.data[at + 3] ?? 0) / 255);
  };
  for (const [x, y] of pointsOf(index)) {
    const computed = colourAt(shapes, x + 0.5 / density, y + 0.5 / density, background);
    if (differs(computed, expected(x * density, y * density))) {
      const hint = "The canvas of the browser or the suite is at fault, not your renderer.";
      return [[`the reference is wrong at (${x}, ${y})`, hint]];
    }
  }
  const soft = shapes.filter((shape) => shape.round || shape.turn !== 0);
  const forgiven = (x: number, y: number): boolean =>
    soft.some(
      (shape) => Math.abs(distanceTo(shape, (x + 0.5) / density, (y + 0.5) / density)) <= EDGE,
    );
  const [left, top, right, bottom] = areaOf(index);
  let count = 0;
  let first = "";
  for (let y = top * density; y < bottom * density; y++) {
    for (let x = left * density; x < right * density; x++) {
      const rgb = rgbAt(shot, x, y);
      if (!differs(rgb, expected(x, y)) || forgiven(x, y)) continue;
      if (mixedAt(shapes, (x + 0.5) / density, (y + 0.5) / density, rgb, TOLERANCE)) continue;
      if (count++ === 0) first = `(${x}, ${y})`;
    }
  }
  if (count === 0) return [];
  const many = count === 1 ? "pixel differs" : "pixels differ";
  const hint = "Compare your renderer with the rules of #gwen/visual.";
  return [[`${count} ${many} from the reference, the first at ${first}`, hint]];
}

/** A PNG of the viewport at `density`, in device pixels. */
const fits = (picture: Picture, density: number): boolean =>
  picture.width === DRAWING_VIEWPORT.width * density &&
  picture.height === DRAWING_VIEWPORT.height * density;

/**
 * One finding for each case the page does not draw as the reference does, or one finding when the
 * page cannot be compared.
 *
 * @param target - A page that runs `drawingPage`, its viewport at `DRAWING_VIEWPORT`.
 */
export async function checkDrawing(
  target: DrawingTarget,
  { density }: CheckDrawingOptions,
): Promise<readonly ConformanceFinding[]> {
  // At another scale the computed points fall between two device pixels.
  if (density !== 1 && density !== 2) {
    return [finding(`density ${density} is not 1 or 2`, "Run checkDrawing at density 1 and at 2.")];
  }
  const state = await target.evaluate(script(CASES.flatMap((_, index) => shapesOf(index))));
  if (!isState(state)) return [finding("the page gave no state", "Give checkDrawing a page.")];
  const wrong = unfit(state, density);
  if (wrong) return [wrong];
  const hint = "Give a screenshot of the viewport, in device pixels, as a PNG.";
  const shot = readPng(await target.screenshot());
  if (!shot) return [finding("the screenshot is not a PNG that can be read", hint)];
  if (!fits(shot, density)) {
    return [finding(`the screenshot is ${shot.width}x${shot.height}`, hint)];
  }
  const reference = readPng(Buffer.from(state.reference.split(",")[1] ?? "", "base64"));
  if (!reference || !fits(reference, density)) {
    return [
      finding(
        "the reference of the page is not a PNG of the viewport",
        "Let the page draw on a canvas: its toDataURL gives the reference.",
      ),
    ];
  }
  return CASES.flatMap(({ name }, index) =>
    compare(index, shot, reference, density).map(([what, hint]) =>
      finding(`case "${name}": ${what}`, hint),
    ),
  );
}
