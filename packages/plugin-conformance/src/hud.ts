/** Checks a page of `hudPage` against the rules of `#gwen/hud`: on screenshots, and on one click. */
import { DRAWING_VIEWPORT } from "./drawing/cases.js";
import { differs, readPng, rgbAt, type Picture } from "./drawing/png.js";
import type { CheckDrawingOptions, DrawingTarget } from "./drawing.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { STEPS, isStep, type Step } from "./hud/steps.js";
import type { ConformanceFinding } from "./types.js";

export { DRAWING_VIEWPORT };
/** The part of a page that is read. A `Page` of Playwright is one. */
export type HudTarget = DrawingTarget;
export type CheckHudOptions = CheckDrawingOptions;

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
    const show = globalThis.__gwenHud;
    if (typeof show !== "function") return requestAnimationFrame(ask);
    asked = true;
    show(${JSON.stringify(step)}).then((known) =>
      reply(known === "no-cover" ? known : known ? "shown" : "unknown"));
  };
  ask();
})`;

/** Asks the page what is under a point, with and without its text, 5 s at most. */
const underScript = (x: number, y: number): string => `new Promise((done) => {
  setTimeout(() => done("late"), 5000);
  globalThis.__gwenHudUnder?.(${x}, ${y}).then((same) => done(same ? "same" : "other"));
})`;

/** Why `step` cannot be read, or nothing. */
function unfit(state: unknown, step: Step, density: number): ConformanceFinding | undefined {
  const [status, size, at] = typeof state === "string" ? state.split(" ") : [];
  const viewport = `${DRAWING_VIEWPORT.width}x${DRAWING_VIEWPORT.height}`;
  if (!status) return finding("the page gave no state", "Give checkHud a page.");
  if (status === "absent") {
    return finding("the page does not run hudPage", "Make hudPage the content of the main scene.");
  }
  if (at !== `${density}`) {
    const hint = "Open the browser with the density given to checkHud.";
    return finding(`the page is at density ${at}, not ${density}`, hint);
  }
  if (size !== viewport) {
    return finding(`the page is ${size}`, `Set the viewport to DRAWING_VIEWPORT, ${viewport}.`);
  }
  if (status === "shown") return undefined;
  if (status === "no-cover") {
    const hint =
      'Add src/scenes/cover.ts with defineScene("hud-cover", () => {}, { overlay: "modal" }).';
    return finding('the game has no scene "hud-cover"', hint);
  }
  return status === "unknown"
    ? finding(`the page does not know the step "${step}"`, "Use one version of the package.")
    : finding(`the step "${step}" is never ready`, "Look at the console of the page.");
}

/** What is wrong with a click at the centre of the ink of `shot`, its text on the screen. */
async function clicked(
  target: HudTarget,
  ink: Ink | undefined,
  density: number,
): Promise<string | undefined> {
  if (!ink) return NO_TEXT;
  // In CSS pixels, as the page reads a point.
  const x = (ink.left + ink.right + 1) / (2 * density);
  const y = (ink.top + ink.bottom + 1) / (2 * density);
  const answer = await target.evaluate(underScript(x, y));
  if (answer === "same") return undefined;
  return answer === "other"
    ? "a click on a text does not reach what is under it"
    : "the page does not say what is under the text";
}

interface Taken {
  readonly pictures: ReadonlyMap<Step, Picture>;
  /** What is wrong with a click on a text, or nothing. */
  readonly click: string | undefined;
}

/** A screenshot of each step, or why one cannot be had. */
async function shoot(target: HudTarget, density: number): Promise<Taken | ConformanceFinding> {
  const pictures = new Map<Step, Picture>();
  let click: string | undefined;
  const hint = "Give a screenshot of the viewport, in device pixels, as a PNG.";
  const { width, height } = DRAWING_VIEWPORT;
  for (const step of Object.keys(STEPS).filter(isStep)) {
    const wrong = unfit(await target.evaluate(script(step)), step, density);
    if (wrong) return wrong;
    const shot = readPng(await target.screenshot());
    if (!shot) return finding("the screenshot is not a PNG that can be read", hint);
    if (shot.width !== width * density || shot.height !== height * density) {
      return finding(`the screenshot is ${shot.width}x${shot.height}`, hint);
    }
    pictures.set(step, shot);
    const none = pictures.get("none");
    // Asked while the text of `left` is still on the screen.
    if (step === "left" && none) click = await clicked(target, changed(shot, none), density);
  }
  return { pictures, click };
}

type Ink = Readonly<Record<"left" | "top" | "right" | "bottom", number>>;

/** The first and last device pixels, on each axis, that differ above row `end`, or nothing. */
function changed(shot: Picture, other: Picture, end = shot.height): Ink | undefined {
  let [left, top, right, bottom] = [shot.width, end, -1, -1];
  const row = (of: Picture, y: number): Uint8Array =>
    of.data.subarray(y * of.width * 4, (y + 1) * of.width * 4);
  for (let y = 0; y < end; y++) {
    // Most rows of two steps are the same bytes: they are not read pixel by pixel.
    if (Buffer.compare(row(shot, y), row(other, y)) === 0) continue;
    for (let x = 0; x < shot.width; x++) {
      if (!differs(rgbAt(shot, x, y), rgbAt(other, x, y))) continue;
      [left, top] = [Math.min(left, x), Math.min(top, y)];
      [right, bottom] = [Math.max(right, x), Math.max(bottom, y)];
    }
  }
  return right < 0 ? undefined : { left, top, right, bottom };
}

/** What the cases ask of the screenshots. */
interface Shots {
  readonly density: number;
  readonly ink: (step: Step) => Ink | undefined; // what differs from the step with no text
  readonly same: (step: Step, other: Step, end?: number) => boolean; // above row `end`
  readonly click: string | undefined; // what is wrong with a click on a text
}

const NO_TEXT = "no text shown";
/** `two` has a line under `one`: a round letter goes a pixel under a flat one of the same line. */
const lower = (one: Ink, two: Ink): boolean =>
  two.bottom - one.bottom > (one.bottom - one.top + 1) / 2;

const width = ({ left, right }: Ink): number => right - left + 1;

/** `holds` is true for the ink of two steps, else `what` is wrong. */
function compare(
  shots: Shots,
  [one, two]: readonly [Step, Step],
  holds: (one: Ink, two: Ink) => boolean,
  what: string,
): string | undefined {
  const [first, second] = [shots.ink(one), shots.ink(two)];
  if (!first || !second) return NO_TEXT;
  return holds(first, second) ? undefined : what;
}

/** A text in `side`: the ink is in that half of the screen, in its top half. */
function corner(shots: Shots, side: "left" | "right"): string | undefined {
  const ink = shots.ink(side);
  if (!ink) return `no text in top-${side}`;
  const half = (DRAWING_VIEWPORT.width * shots.density) / 2;
  const inside = side === "left" ? ink.right < half : ink.left >= half;
  if (inside && ink.bottom < (DRAWING_VIEWPORT.height * shots.density) / 2) return undefined;
  return `the text of top-${side} is not in its corner`;
}

/** Two callers of one name: the text of the second is under that of the first. */
function sameName(shots: Shots): string | undefined {
  const [one, both] = [shots.ink("left"), shots.ink("same-name")];
  if (!one || !both) return NO_TEXT;
  return lower(one, both) ? undefined : "two callers of one name do not have one text each";
}

/** Two texts in `side`: the first stays where it is alone, the next is under it. */
function stack(shots: Shots, side: "left" | "right"): string | undefined {
  const [first, both] = [shots.ink(side), shots.ink(`${side}-two`)];
  if (!first) return `no text in top-${side}`;
  if (!shots.same(side, `${side}-two`, first.bottom + 1)) {
    return `in top-${side} the first text does not stay in its place`;
  }
  return both && lower(first, both)
    ? undefined
    : `in top-${side} the next text is not under the first`;
}

/** The picture of `step` is that of the first text alone, else `what` is wrong. */
function alone(shots: Shots, step: Step, what: string): string | undefined {
  if (!shots.ink("left")) return NO_TEXT;
  return shots.same(step, "left") ? undefined : what;
}

/** The text of each kind of owner shows. */
function owners(shots: Shots): string | undefined {
  if (!shots.ink("left")) return "the text of an actor does not show";
  if (!shots.ink("system")) return "the text of a system does not show";
  return shots.ink("scene") ? undefined : "the text of a scene does not show";
}

/** A case: its name, the rule it reads, and what is wrong with it, or nothing. */
type Case = readonly [name: string, hint: string, check: (shots: Shots) => string | undefined];

const CASES: readonly Case[] = [
  [
    "corner",
    "A text is in the corner its caller asks for.",
    (shots) => corner(shots, "left") ?? corner(shots, "right"),
  ],
  ["same-name", "A name is not a key: each caller has its own text.", sameName],
  [
    "stack",
    "The texts of a corner are stacked, the first created on top.",
    (shots) => stack(shots, "left") ?? stack(shots, "right"),
  ],
  [
    "empty",
    'A text that is "" or was never set takes no place.',
    (shots) =>
      alone(shots, "never-set", "a text never set takes a place") ??
      alone(shots, "emptied", 'a text set to "" takes a place'),
  ],
  [
    "set-again",
    "set replaces the text.",
    (shots) => alone(shots, "set-again", "set again does not give the last text alone"),
  ],
  [
    "escaped",
    "The text shows as written: it is not markup.",
    // Eight characters against one: a bold `x` is not twice as wide as an `x`.
    (shots) =>
      compare(
        shots,
        ["letter", "tags"],
        (one, two) => width(two) > 2 * width(one),
        "<b>x</b> is not shown as written",
      ),
  ],
  [
    "spaces",
    "Spaces are kept.",
    (shots) =>
      compare(
        shots,
        ["space", "spaces"],
        (one, two) => width(two) > width(one),
        "the spaces are not kept",
      ),
  ],
  [
    "newline",
    "\\n makes a line.",
    (shots) => compare(shots, ["line", "lines"], lower, "\\n does not make a line"),
  ],
  [
    "no-wrap",
    "There is no automatic wrap.",
    (shots) =>
      compare(shots, ["word", "words"], (one, two) => !lower(one, two), "a long text wraps"),
  ],
  ["owners", "A text asked in an actor, a system or a scene shows.", owners],
  [
    "leaves",
    "A text leaves with its owner, and takes no place.",
    (shots) =>
      alone(shots, "left-gone", "the text of an owner that left is there, or takes a place"),
  ],
  [
    "sleeps",
    "A text is hidden while its owner sleeps, and back when it wakes.",
    (shots) =>
      alone(shots, "asleep", "a sleeping owner has its text, or takes a place") ??
      (shots.same("woken", "turned") ? undefined : "a woken owner does not have its text again"),
  ],
  [
    "pool",
    "A text is hidden while its owner waits in a pool, and back when it is acquired.",
    (shots) =>
      alone(shots, "released", "a released owner has its text, or takes a place") ??
      (shots.same("reused", "turned")
        ? undefined
        : "an owner acquired again does not have its text once"),
  ],
  [
    "modal",
    "A text stays on the screen under a modal scene.",
    (shots) => alone(shots, "covered", "a text is not the same under a modal scene"),
  ],
  [
    "viewports",
    "The texts belong to the whole screen, not to a viewport.",
    (shots) =>
      alone(shots, "split", "with two viewports the text is not the same") ??
      alone(shots, "split-gone", "when a viewport goes away the text is not the same"),
  ],
  ["click", "A text does not take the clicks of the game.", (shots) => shots.click],
];

/**
 * One finding for each case the page does not show as `#gwen/hud` says, or one finding when the
 * page cannot be read.
 * @param target - A page that runs `hudPage`, its viewport at `DRAWING_VIEWPORT`.
 */
export async function checkHud(
  target: HudTarget,
  { density }: CheckHudOptions,
): Promise<readonly ConformanceFinding[]> {
  if (density !== 1 && density !== 2) {
    return [finding(`density ${density} is not 1 or 2`, "Run checkHud at density 1 and at 2.")];
  }
  const taken = await shoot(target, density);
  if ("code" in taken) return [taken];
  const { pictures, click } = taken;
  const none = pictures.get("none");
  const inks = new Map([...pictures].map(([step, shot]) => [step, none && changed(shot, none)]));
  const shots: Shots = {
    density,
    ink: (step) => inks.get(step),
    same(step, other, end) {
      const [one, two] = [pictures.get(step), pictures.get(other)];
      return one !== undefined && two !== undefined && changed(one, two, end) === undefined;
    },
    click,
  };
  return CASES.flatMap(([name, hint, check]) => {
    const what = check(shots);
    return what === undefined ? [] : [finding(`case "${name}": ${what}`, hint)];
  });
}
