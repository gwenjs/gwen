/** Checks on screenshots that the clip of a page of `clockPage` follows `engine.timeScale`. */
import { CASES, COLOURS, SHEET, cellAt } from "./clock/sheet.js";
import { DRAWING_VIEWPORT } from "./drawing/cases.js";
import { differs, readPng, rgbAt, type Picture } from "./drawing/png.js";
import type { CheckDrawingOptions, DrawingTarget } from "./drawing.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import type { ConformanceFinding } from "./types.js";

export { DRAWING_VIEWPORT };
/** The part of a page that is read. A `Page` of Playwright is one. */
export type ClockTarget = DrawingTarget;
export type CheckClockOptions = CheckDrawingOptions;

const finding = (message: string, hint: string): ConformanceFinding => ({
  code: ConformanceErrorCodes.DRAWING,
  message,
  hint,
});

/** The rule that each case reads. */
const HINTS: Readonly<Record<(typeof CASES)[number]["name"], string>> = {
  "speed-1": "A clip goes on by the dt of each step, in game time.",
  "speed-half": "A clip follows engine.timeScale: at 0.5 it plays half as fast.",
  "speed-0": "A clip does not go on while engine.timeScale is 0.",
};

/**
 * Waits for the page and asks it for `name`: "status WxH density seconds". The page counts its
 * steps, so a slow page takes longer and gives the same answer: 30 s is for a case that never ends.
 */
const script = (name: string): string => `new Promise((done) => {
  let asked = false;
  let over = false;
  const reply = (status, seconds) => {
    over = true;
    done(status + " " + innerWidth + "x" + innerHeight + " " + devicePixelRatio + " " + seconds);
  };
  setTimeout(() => asked || reply("absent"), 5000);
  setTimeout(() => reply("late"), 30000);
  const ask = () => {
    if (over) return;
    const show = globalThis.__gwenClock;
    if (typeof show !== "function") return requestAnimationFrame(ask);
    asked = true;
    show(${JSON.stringify(name)}).then((seconds) =>
      reply(typeof seconds === "number" ? "shown" : "unknown", seconds));
  };
  ask();
})`;

interface Shot {
  /** The game time the page says it ran. */
  readonly seconds: number;
  readonly picture: Picture;
}

/** Why the page cannot be read, or the game time of `name`. */
function answerOf(state: unknown, name: string, density: number): number | ConformanceFinding {
  const [status, size, at, seconds] = typeof state === "string" ? state.split(" ") : [];
  const viewport = `${DRAWING_VIEWPORT.width}x${DRAWING_VIEWPORT.height}`;
  if (!status) return finding("the page gave no state", "Give checkClock a page.");
  if (status === "absent") {
    const hint = "Make clockPage the content of the main scene.";
    return finding("the page does not run clockPage", hint);
  }
  if (at !== `${density}`) {
    const hint = "Open the browser with the density given to checkClock.";
    return finding(`the page is at density ${at}, not ${density}`, hint);
  }
  if (size !== viewport) {
    return finding(`the page is ${size}`, `Set the viewport to DRAWING_VIEWPORT, ${viewport}.`);
  }
  if (status === "shown") return Number(seconds);
  return status === "unknown"
    ? finding(`the page does not know the case "${name}"`, "Use one version of the package.")
    : finding(`the case "${name}" never ends`, "Look at the console of the page.");
}

/** A screenshot of the viewport once the page has run `name`, or why there is none. */
async function shoot(
  target: ClockTarget,
  name: string,
  density: number,
): Promise<Shot | ConformanceFinding> {
  const seconds = answerOf(await target.evaluate(script(name)), name, density);
  if (typeof seconds !== "number") return seconds;
  const hint = "Give a screenshot of the viewport, in device pixels, as a PNG.";
  const picture = readPng(await target.screenshot());
  if (!picture) return finding("the screenshot is not a PNG that can be read", hint);
  const { width, height } = DRAWING_VIEWPORT;
  if (picture.width !== width * density || picture.height !== height * density) {
    return finding(`the screenshot is ${picture.width}x${picture.height}`, hint);
  }
  return { seconds, picture };
}

/**
 * The cells whose colour is on a quarter of the pixels of the sprite or more, wherever they are.
 * Only the pixels of `shot` that differ from `before` are read.
 */
function cellsOf(shot: Picture, before: Picture, density: number): number[] {
  const counts = COLOURS.map(() => 0);
  const row = (of: Picture, y: number): Uint8Array =>
    of.data.subarray(y * of.width * 4, (y + 1) * of.width * 4);
  for (let y = 0; y < shot.height; y++) {
    // Most rows are the same bytes: they are not read pixel by pixel.
    if (Buffer.compare(row(shot, y), row(before, y)) === 0) continue;
    for (let x = 0; x < shot.width; x++) {
      const rgb = rgbAt(shot, x, y);
      if (!differs(rgb, rgbAt(before, x, y))) continue;
      const cell = COLOURS.findIndex((colour) => !differs(rgb, colour));
      if (cell >= 0) counts[cell] = (counts[cell] ?? 0) + 1;
    }
  }
  const quarter = (SHEET.w * density) ** 2 / 4;
  return counts.flatMap((count, cell) => (count >= quarter ? [cell] : []));
}

/** What is wrong when the cells `found` are not the one cell `expected`, or nothing. */
function wrongCells(found: readonly number[], expected: number): string | undefined {
  if (found.length === 1 && found[0] === expected) return undefined;
  const seen =
    found.length === 0
      ? "no cell is seen"
      : found.length === 1
        ? `cell ${found[0]} is seen`
        : `cells ${found.join(" and ")} are seen`;
  return `${seen}, expected cell ${expected}`;
}

/**
 * One finding for each case whose clip does not show the cell of its game time, or one finding
 * when the page cannot be read.
 *
 * @param target - A page that runs `clockPage`, its viewport at `DRAWING_VIEWPORT`.
 */
export async function checkClock(
  target: ClockTarget,
  { density }: CheckClockOptions,
): Promise<readonly ConformanceFinding[]> {
  if (density !== 1 && density !== 2) {
    return [finding(`density ${density} is not 1 or 2`, "Run checkClock at density 1 and at 2.")];
  }
  // The page before any case: what it holds already is not the sprite.
  const before = await shoot(target, "none", density);
  if ("code" in before) return [before];
  const findings: ConformanceFinding[] = [];
  for (const { name } of CASES) {
    const shot = await shoot(target, name, density);
    if ("code" in shot) return [shot];
    const found = cellsOf(shot.picture, before.picture, density);
    const wrong = wrongCells(found, cellAt(shot.seconds));
    if (wrong !== undefined) findings.push(finding(`case "${name}": ${wrong}`, HINTS[name]));
  }
  return findings;
}
