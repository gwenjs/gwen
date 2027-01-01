/**
 * Checks a page of `backdropPage` against the rules of `#gwen/backdrop`, on screenshots. What each
 * pixel must show is computed from the data of the step.
 */
import { AT, GRID, SHEET, STEPS, isStep, type Step } from "./backdrop/steps.js";
import { DRAWING_VIEWPORT } from "./drawing/cases.js";
import { differs, readPng, rgbAt, type Picture } from "./drawing/png.js";
import type { CheckDrawingOptions, DrawingTarget } from "./drawing.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import type { ConformanceFinding } from "./types.js";

export { DRAWING_VIEWPORT };
/** The part of a page that is read. A `Page` of Playwright is one. */
export type BackdropTarget = DrawingTarget;
export type CheckBackdropOptions = CheckDrawingOptions;

const finding = (message: string, hint: string): ConformanceFinding => ({
  code: ConformanceErrorCodes.DRAWING,
  message,
  hint,
});

/** Waits for the page and asks it for `step`, 5 s at most: "status WxH density". */
const script = (step: Step): string => `new Promise((done) => {
  let asked = false;
  let over = false;
  const reply = (status) => {
    over = true;
    done(status + " " + innerWidth + "x" + innerHeight + " " + devicePixelRatio);
  };
  setTimeout(() => reply(asked ? "late" : "absent"), 5000);
  const ask = () => {
    if (over) return;
    const show = globalThis.__gwenBackdrop;
    if (typeof show !== "function") return requestAnimationFrame(ask);
    asked = true;
    show(${JSON.stringify(step)}).then((known) => reply(known ? "shown" : "unknown"));
  };
  ask();
})`;

/** Why `step` cannot be read, or nothing. */
function unfit(state: unknown, step: Step, density: number): ConformanceFinding | undefined {
  const [status, size, at] = typeof state === "string" ? state.split(" ") : [];
  const viewport = `${DRAWING_VIEWPORT.width}x${DRAWING_VIEWPORT.height}`;
  if (!status) return finding("the page gave no state", "Give checkBackdrop a page.");
  if (status === "absent") {
    const hint = "Make backdropPage the content of the main scene.";
    return finding("the page does not run backdropPage", hint);
  }
  if (at !== `${density}`) {
    const hint = "Open the browser with the density given to checkBackdrop.";
    return finding(`the page is at density ${at}, not ${density}`, hint);
  }
  if (size !== viewport) {
    return finding(`the page is ${size}`, `Set the viewport to DRAWING_VIEWPORT, ${viewport}.`);
  }
  if (status === "shown") return undefined;
  return status === "unknown"
    ? finding(`the page does not know the step "${step}"`, "Use one version of the package.")
    : finding(`the step "${step}" is never ready`, "Look at the console of the page.");
}

/** A screenshot has one colour only while nothing is drawn. */
function blank({ data }: Picture): boolean {
  for (let at = 4; at < data.length; at += 4) {
    if (data[at] !== data[0] || data[at + 1] !== data[1] || data[at + 2] !== data[2]) return false;
  }
  return true;
}

/** The screenshot of the step once its map shows, taken again for 5 s at most. */
async function shoot(
  target: BackdropTarget,
  step: Step,
  density: number,
): Promise<Picture | ConformanceFinding> {
  const wrong = unfit(await target.evaluate(script(step)), step, density);
  if (wrong) return wrong;
  const hint = "Give a screenshot of the viewport, in device pixels, as a PNG.";
  const { width, height } = DRAWING_VIEWPORT;
  let late = false;
  const timer = setTimeout(() => (late = true), 5000);
  try {
    do {
      const shot = readPng(await target.screenshot());
      if (!shot) return finding("the screenshot is not a PNG that can be read", hint);
      if (shot.width !== width * density || shot.height !== height * density) {
        return finding(`the screenshot is ${shot.width}x${shot.height}`, hint);
      }
      if (!blank(shot)) return shot;
      // A screenshot that answers at once does not hold the timer back.
      await new Promise((done) => setTimeout(done, 50));
    } while (!late);
  } finally {
    clearTimeout(timer);
  }
  return finding(
    `case "map": at step "${step}", no map shows after 5 s`,
    "useTiles draws the map once its picture is loaded.",
  );
}

type Colour = readonly [number, number, number];

/** The side, in world units, of a quarter of a tile: the sheet has one colour in each. */
const QUARTER = 8;

/**
 * For each device pixel of one axis, the quarter that holds all of it, counted from the corner of
 * the map, or nothing when the pixel touches a line between two quarters.
 */
function quarters(pixels: number, from: number, scale: number): readonly (number | undefined)[] {
  return Array.from({ length: pixels }, (_, pixel) => {
    const start = (from + (pixel - pixels / 2) / scale) / QUARTER;
    const first = Math.floor(start + 1e-6);
    return first === Math.floor(start + 1 / scale / QUARTER - 1e-6) ? first : undefined;
  });
}

/** The first pixel off the lines that is not what the data of the step says, row by row. */
function wrongPixel(
  step: Step,
  shot: Picture,
  sheet: Picture,
  density: number,
): ConformanceFinding | undefined {
  const { x: cameraX, y: cameraY, zoom } = STEPS[step];
  const { tiles, mapWidthTiles, mapHeightTiles } = GRID;
  const columns = quarters(shot.width, cameraX - AT[0], zoom * density);
  const rows = quarters(shot.height, cameraY - AT[1], zoom * density);
  const shade = (tile: number, right: number, down: number): Colour =>
    rgbAt(sheet, ((tile - 1) % 4) * 16 + right * 8, Math.floor((tile - 1) / 4) * 16 + down * 8);
  /** The tile, from 1, that has this colour. */
  const tileOf = (colour: Colour): number | undefined => {
    for (let tile = 1; tile <= 8; tile++) {
      if (!differs(colour, shade(tile, 0, 0)) || !differs(colour, shade(tile, 1, 1))) return tile;
    }
    return undefined;
  };
  for (const [y, row] of rows.entries()) {
    if (row === undefined) continue;
    for (const [x, column] of columns.entries()) {
      if (column === undefined) continue;
      const inside =
        column >= 0 && column < 2 * mapWidthTiles && row >= 0 && row < 2 * mapHeightTiles;
      // Out of the map is as a hole.
      const tile = inside ? (tiles[(row >> 1) * mapWidthTiles + (column >> 1)] ?? 0) : 0;
      const seen = rgbAt(shot, x, y);
      const right = tile === 0 ? undefined : shade(tile, column & 1, row & 1);
      if (right ? !differs(seen, right) : tileOf(seen) === undefined) continue;
      const should = right
        ? `not rgb(${right.join()}) of tile ${tile}`
        : `the colour of tile ${tileOf(seen)}, in a hole`;
      return finding(
        `case "map": at step "${step}", the pixel (${x}, ${y}) is rgb(${seen.join()}), ${should}`,
        "Each pixel of the map is the one of its tile, with hard pixels. A hole shows no tile.",
      );
    }
  }
  return undefined;
}

/**
 * One finding for each step the page does not show as `#gwen/backdrop` says, or one finding when
 * the page cannot be read or shows no map.
 * @param target - A page that runs `backdropPage`, its viewport at `DRAWING_VIEWPORT`.
 */
export async function checkBackdrop(
  target: BackdropTarget,
  { density }: CheckBackdropOptions,
): Promise<readonly ConformanceFinding[]> {
  if (density !== 1 && density !== 2) {
    const hint = "Run checkBackdrop at density 1 and at 2.";
    return [finding(`density ${density} is not 1 or 2`, hint)];
  }
  const sheet = readPng(Buffer.from(SHEET.url?.split(",")[1] ?? "", "base64"));
  if (!sheet) return [finding("the sheet of the suite cannot be read", "Install it again.")];
  const findings: ConformanceFinding[] = [];
  for (const step of Object.keys(STEPS).filter(isStep)) {
    const shot = await shoot(target, step, density);
    if ("code" in shot) return [shot];
    const wrong = wrongPixel(step, shot, sheet, density);
    if (wrong) findings.push(wrong);
  }
  return findings;
}
