/**
 * Checks a page of `backdropPage` against the rules of `#gwen/backdrop`, on screenshots: the map,
 * its gaps, how it turns with the camera, its parallax, the scenery, a big map, the order of the
 * backdrops, a `set` made before the picture is loaded, two viewports, a wrong map, and how one
 * lives with its owner. What each pixel must show comes from the data of the step. An error of the
 * renderer is a finding too.
 */
import {
  AT,
  FULL,
  GRID,
  LOOK,
  PLAYS,
  SHEET,
  STEPS,
  isStep,
  layerOf,
  shotOf,
  type Spot,
  type Step,
} from "./backdrop/steps.js";
import { DRAWING_VIEWPORT } from "./drawing/cases.js";
import { differs, readPng, rgbAt, type Picture } from "./drawing/png.js";
import type { CheckDrawingOptions, DrawingTarget } from "./drawing.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import type { ConformanceFinding } from "./types.js";

export { DRAWING_VIEWPORT };

/** Answers one request that `route` caught. */
type Answer = (route: {
  fulfill(response: { readonly contentType: string; readonly body: Buffer }): Promise<void>;
}) => Promise<void>;

/** The part of a page that is read and routed. A `Page` of Playwright is one. */
export interface BackdropTarget extends DrawingTarget {
  route(url: string, answer: Answer): Promise<unknown>;
  unroute(url: string, answer: Answer): Promise<unknown>;
}
/** The name of a step before its first "-". */
type KindOf<Name> = Name extends `${infer Kind}-${string}` ? Kind : never;
type Kind = KindOf<Step>;
const kindOf = (step: Step): string => step.split("-")[0] ?? "";

export interface CheckBackdropOptions extends CheckDrawingOptions {
  /**
   * The kinds of steps to play, to repair a renderer. The test of a renderer gives none, so that
   * every step is played.
   */
  readonly only?: readonly Kind[];
}

const finding = (message: string, hint: string): ConformanceFinding => ({
  code: ConformanceErrorCodes.DRAWING,
  message,
  hint,
});

/** Waits for the page and asks it for `step`, 5 s at most: "status WxH density". */
const script = (step: Step, phase = 0): string => `new Promise((done) => {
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
    show(${JSON.stringify(step)}, ${phase}).then(
      (known) => reply(typeof known === "string" ? known : known ? "shown" : "unknown"),
      () => reply("failed"));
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
  if (status === "development") {
    const message = 'case "wrong": the page is in development, its wrong maps are not drawn';
    return finding(message, "Run the suite on a built game: `gwen build`, then `gwen preview`.");
  }
  if (status === "no-visual") {
    const message = `case "${kindOf(step)}": at step "${step}", the page has no #gwen/visual`;
    return finding(message, "Give backdropPage what #gwen/visual exports, as its second argument.");
  }
  return status === "unknown"
    ? finding(`the page does not know the step "${step}"`, "Use one version of the package.")
    : finding(`the step "${step}" is never ready`, "Look at the console of the page.");
}

/** The errors of the renderer not read yet, by step. `end`: the last step leaves first. */
async function given(
  target: BackdropTarget,
  end: boolean,
): Promise<readonly (readonly [Step, ConformanceFinding])[]> {
  const said = await target.evaluate(`globalThis.__gwenBackdropError?.(${end}) ?? []`);
  const lines: readonly unknown[] = Array.isArray(said) ? said : [];
  return lines.flatMap((line) => {
    const [step = "", ...words] = String(line).split(" ");
    if (!isStep(step)) return [];
    const message = `case "${kindOf(step)}": at step "${step}", the renderer gives an error: ${words.join(" ")}`;
    const hint = "Draw each step with no error. Look at the console of the page.";
    return [[step, finding(message, hint)] as const];
  });
}

/** A screenshot has one colour only while nothing is drawn. */
function blank({ data }: Picture): boolean {
  for (let at = 4; at < data.length; at += 4) {
    if (data[at] !== data[0] || data[at + 1] !== data[1] || data[at + 2] !== data[2]) return false;
  }
  return true;
}

/** The first screenshot that is `done`, taken again for `wait` ms at most, or the last one. */
async function shoot(
  target: BackdropTarget,
  density: number,
  wait: number,
  done: (shot: Picture) => boolean,
): Promise<Picture | ConformanceFinding> {
  const hint = "Give a screenshot of the viewport, in device pixels, as a PNG.";
  const { width, height } = DRAWING_VIEWPORT;
  let late = false;
  const timer = setTimeout(() => (late = true), wait);
  try {
    for (;;) {
      const shot = readPng(await target.screenshot());
      if (!shot) return finding("the screenshot is not a PNG that can be read", hint);
      if (shot.width !== width * density || shot.height !== height * density) {
        return finding(`the screenshot is ${shot.width}x${shot.height}`, hint);
      }
      if (done(shot) || late) return shot;
      // A screenshot that answers at once does not hold the timer back.
      await new Promise((next) => setTimeout(next, 50));
    }
  } finally {
    clearTimeout(timer);
  }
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

/** The colour of a quarter of a tile, from 1. */
const shade = (sheet: Picture, tile: number, right: number, down: number): Colour =>
  rgbAt(sheet, ((tile - 1) % 4) * 16 + right * 8, Math.floor((tile - 1) / 4) * 16 + down * 8);

/** The tile, from 1, that has this colour. */
function tileOf(sheet: Picture, colour: Colour): number | undefined {
  for (let tile = 1; tile <= 8; tile++) {
    const [half, full] = [shade(sheet, tile, 0, 0), shade(sheet, tile, 1, 1)];
    if (!differs(colour, half) || !differs(colour, full)) return tile;
  }
  return undefined;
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
  for (const [y, row] of rows.entries()) {
    if (row === undefined) continue;
    for (const [x, column] of columns.entries()) {
      if (column === undefined) continue;
      const inside =
        column >= 0 && column < 2 * mapWidthTiles && row >= 0 && row < 2 * mapHeightTiles;
      // Out of the map is as a hole.
      const tile = inside ? (tiles[(row >> 1) * mapWidthTiles + (column >> 1)] ?? 0) : 0;
      const seen = rgbAt(shot, x, y);
      const right = tile === 0 ? undefined : shade(sheet, tile, column & 1, row & 1);
      if (right ? !differs(seen, right) : tileOf(sheet, seen) === undefined) continue;
      const should = right
        ? `not rgb(${right.join()}) of tile ${tile}`
        : `the colour of tile ${tileOf(sheet, seen)}, in a hole`;
      return finding(
        `case "map": at step "${step}", the pixel (${x}, ${y}) is rgb(${seen.join()}), ${should}`,
        "Each pixel of the map is the one of its tile, with hard pixels. A hole shows no tile.",
      );
    }
  }
  return undefined;
}

/** `seen` is one of `colours` or a mix of them: the nearest mix, one colour at a time. */
function mixes(seen: Colour, colours: readonly Colour[]): boolean {
  let [r, g, b] = colours[0] ?? seen;
  for (let round = 0; round < 64 && differs(seen, [r, g, b]); round++) {
    const toward = ([x, y, z]: Colour): number =>
      (x - r) * (seen[0] - r) + (y - g) * (seen[1] - g) + (z - b) * (seen[2] - b);
    const best = colours.reduce((one, other) => (toward(other) > toward(one) ? other : one));
    const [x, y, z] = [best[0] - r, best[1] - g, best[2] - b];
    const part = Math.min(1, Math.max(0, toward(best) / (x * x + y * y + z * z || 1)));
    [r, g, b] = [r + x * part, g + y * part, b + z * part];
  }
  return !differs(seen, [r, g, b]);
}

/** Why `seen` is wrong at a place that the tiles `near` touch. */
function faultOf(sheet: Picture, seen: Colour, near: ReadonlySet<number>): string {
  const tile = tileOf(sheet, seen);
  if (tile !== undefined && !near.has(tile)) return "a tile that does not touch this place";
  // Exactly a colour of the sheet: nothing of the background is in it.
  const exact =
    tile !== undefined &&
    [0, 1].some((half) => shade(sheet, tile, half, half).join() === seen.join());
  return exact ? "a part of a tile that is not at this place" : "the background inside of the map";
}

/** What to do about a wrong pixel, by the first word of the step. */
const HINTS: Readonly<Record<string, string>> = {
  parallax: "Draw a backdrop as by a camera at camera * parallax, at any zoom.",
  scenery: "Repeat a picture without end on the axes of `repeat`, and on no other one.",
  order:
    "`front` puts a backdrop over every look, else under them. On one side: `order`, then the last created. `set` changes `order`, `opacity` and `visible`.",
  early: "Keep what `set` gives before the picture is loaded: the last value wins.",
  split: "Draw a backdrop in each viewport, with its camera, cut at its sides.",
  wrong: "Draw a wrong map as the production column of the table of `#gwen/backdrop` says.",
  owner:
    "A backdrop stands in the world. It leaves with its owner, and is hidden while its owner sleeps or waits in a pool.",
};

/** The quarter of the grid that is at `i`, on an axis that repeats without end or not. */
const quarterAt = (i: number, count: number, repeats: boolean): number =>
  repeats ? ((i % count) + count) % count : i;

/**
 * The first pixel inside of the map or of the picture that does not hold what is at its place.
 * Within one device pixel of a line between two quarters, a mix of what touches there is right.
 * Out of a picture of the scenery, no pixel holds a colour of the sheet.
 */
function wrongAround(
  step: Step,
  shot: Picture,
  sheet: Picture,
  density: number,
): ConformanceFinding | undefined {
  const { x: placeX, y: placeY, zoom, turn, parallax: [byX, byY] = [1, 1], repeat } = shotOf(step);
  const { grid, at } = layerOf(step);
  const { tiles, mapWidthTiles, mapHeightTiles } = grid;
  const [columnCount, rowCount] = [2 * mapWidthTiles, 2 * mapHeightTiles];
  const kind = kindOf(step);
  const scenery = kind === "scenery";
  const [endlessX, endlessY] = [
    repeat === "x" || repeat === "both",
    repeat === "y" || repeat === "both",
  ];
  // A backdrop is drawn as by a camera at `camera * parallax`.
  const [cameraX, cameraY] = [placeX * byX, placeY * byY];
  const scale = zoom * density;
  const [cos, sin, reach] = [Math.cos(turn), Math.sin(turn), 1 / scale];
  const tileAt = (column: number, row: number): number =>
    tiles[(row >> 1) * mapWidthTiles + (column >> 1)] ?? 0;
  const wrong = (x: number, y: number, seen: Colour, fault: string): ConformanceFinding =>
    finding(
      `case "${kind}": at step "${step}", the pixel (${x}, ${y}) is rgb(${seen.join()}), ${fault}`,
      HINTS[kind] ??
        "Round each line to a whole device pixel. Draw a turned map straight, then turn it in one piece.",
    );
  for (let y = 0; y < shot.height; y++) {
    const down = (y + 0.5 - shot.height / 2) / scale;
    for (let x = 0; x < shot.width; x++) {
      const across = (x + 0.5 - shot.width / 2) / scale;
      // The pixel in the world, from the corner of the map.
      const worldX = cameraX + across * cos - down * sin - at[0];
      const worldY = cameraY + across * sin + down * cos - at[1];
      const left = Math.floor((worldX - reach) / QUARTER);
      const right = Math.floor((worldX + reach) / QUARTER);
      const top = Math.floor((worldY - reach) / QUARTER);
      const bottom = Math.floor((worldY + reach) / QUARTER);
      const outX = !endlessX && (left < 0 || right >= columnCount);
      const outY = !endlessY && (top < 0 || bottom >= rowCount);
      // The outer edge of a map and what is out of it are not read, nor the edge of a picture.
      if (outX || outY) {
        const away =
          (!endlessX && (right < 0 || left >= columnCount)) ||
          (!endlessY && (bottom < 0 || top >= rowCount));
        if (!scenery || !away) continue;
        const seen = rgbAt(shot, x, y);
        if (tileOf(sheet, seen) === undefined) continue;
        return wrong(x, y, seen, "a colour of the sheet out of the picture");
      }
      // A repeated axis has its quarters again: their count is even, so their halves too.
      const column = quarterAt(left, columnCount, endlessX);
      const row = quarterAt(top, rowCount, endlessY);
      const seen = rgbAt(shot, x, y);
      const first = shade(sheet, tileAt(column, row), column & 1, row & 1);
      if (!differs(seen, first)) continue;
      const colours: Colour[] = [];
      const near = new Set<number>();
      for (let lower = top; lower <= bottom; lower++) {
        for (let further = left; further <= right; further++) {
          const column = quarterAt(further, columnCount, endlessX);
          const row = quarterAt(lower, rowCount, endlessY);
          near.add(tileAt(column, row));
          colours.push(shade(sheet, tileAt(column, row), column & 1, row & 1));
        }
      }
      if (mixes(seen, colours)) continue;
      const fault = faultOf(sheet, seen, near);
      return wrong(x, y, seen, scenery ? fault.replace("of the map", "of the picture") : fault);
    }
  }
  return undefined;
}

/** Tiles far from the centre of the view, by column and row. */
const FAR = [
  [29, 21],
  [10, 21],
  [17, 4],
] as const;

/** The first tile of `FAR` that is not at its turned place. */
function notTurned(
  step: Step,
  shot: Picture,
  sheet: Picture,
  density: number,
): ConformanceFinding | undefined {
  const { x: cameraX, y: cameraY, zoom, turn } = STEPS[step];
  const { tiles, mapWidthTiles, tileSizePx: size = 16 } = FULL;
  const [cos, sin, scale] = [Math.cos(turn), Math.sin(turn), zoom * density];
  for (const [column, row] of FAR) {
    // The middle of its bottom right quarter, from the camera.
    const across = AT[0] + column * size + 12 - cameraX;
    const down = AT[1] + row * size + 12 - cameraY;
    const x = Math.floor(shot.width / 2 + (across * cos + down * sin) * scale);
    const y = Math.floor(shot.height / 2 + (down * cos - across * sin) * scale);
    const tile = tiles[row * mapWidthTiles + column] ?? 0;
    const [seen, right] = [rgbAt(shot, x, y), shade(sheet, tile, 1, 1)];
    if (!differs(seen, right)) continue;
    return finding(
      `case "turn": at step "${step}", the pixel (${x}, ${y}) is rgb(${seen.join()}), not rgb(${right.join()}) of tile ${tile}, the map does not turn with the camera`,
      "Turn the map by -rotation.z of the camera, around the centre of the view.",
    );
  }
  return undefined;
}

const channel = (at: number): number => Number.parseInt(LOOK.slice(at, at + 2), 16);
const LOOK_RGB: Colour = [channel(1), channel(3), channel(5)];

/** What a spot must show: its colour, and its name. */
function wanted(
  sheet: Picture,
  background: Colour,
  shows: Spot[2],
  part = 1,
): readonly [Colour, string] {
  if (shows === "look") return [LOOK_RGB, "the look"];
  // For "some", the background is the one colour that is wrong.
  if (shows === "some" || !shows) return [background, shows ? "the picture" : "the background"];
  const tile = shade(sheet, shows, 1, 1);
  if (part === 1) return [tile, `tile ${shows}`];
  const [[r, g, b], [underR, underG, underB]] = [tile, LOOK_RGB];
  const mix = (over: number, under: number): number => over * part + under * (1 - part);
  return [[mix(r, underR), mix(g, underG), mix(b, underB)], `tile ${shows} at opacity ${part}`];
}

/** The first pixel of `spots` that does not show what it must. */
function wrongSpot(
  step: Step,
  shot: Picture,
  sheet: Picture,
  density: number,
  spots: readonly Spot[],
): ConformanceFinding | undefined {
  // No step that reads spots draws in the top left corner of the screen.
  const background = rgbAt(shot, 0, 0);
  const kind = kindOf(step);
  for (const [across, down, shows, part] of spots) {
    const [x, y] = [shot.width / 2 + across * density, shot.height / 2 + down * density];
    const seen = rgbAt(shot, x, y);
    const [colour, should] = wanted(sheet, background, shows, part);
    if (shows === "some" ? differs(seen, colour) : !differs(seen, colour)) continue;
    return finding(
      `case "${kind}": at step "${step}", the pixel (${x}, ${y}) is rgb(${seen.join()}), not ${should}`,
      HINTS[kind] ?? "Read the step.",
    );
  }
  return undefined;
}

/** A page that shows nothing at all on its first step is not asked for the other ones. */
const nothingShows = (step: Step): ConformanceFinding =>
  finding(
    `case "${kindOf(step)}": at step "${step}", nothing shows after 5 s`,
    "useTiles and useScenery draw once their picture is loaded.",
  );

/** The picture that the step `early-set` asks for, and that `checkBackdrop` holds. */
const LATE = "**/backdrop-late.png";

/** A picture that the page gets no answer for until `release`. */
interface Held {
  /** Kept once the page asks for it. */
  readonly asked: Promise<void>;
  readonly release: () => void;
}

/** Plays `read` while `backdrop-late.png` is held. Each request for it then gets `body`. */
async function holding<T>(
  target: BackdropTarget,
  body: Buffer,
  read: (held: Held) => Promise<T>,
): Promise<T> {
  let release = (): void => {};
  const released = new Promise<void>((done) => (release = done));
  let ask = (): void => {};
  const asked = new Promise<void>((done) => (ask = done));
  const served: Promise<void>[] = [];
  const answer: Answer = (route) => {
    ask();
    const sent = released
      .then(() => route.fulfill({ contentType: "image/png", body }))
      // A page that is closed takes no answer.
      .catch(() => {});
    served.push(sent);
    return sent;
  };
  await target.route(LATE, answer);
  try {
    return await read({ asked, release });
  } finally {
    // A request that stays held can keep `unroute`, or the close of the page, waiting.
    release();
    await Promise.all(served);
    // A page that is closed has no route left, and what ended the step is the error to give.
    await target.unroute(LATE, answer).catch(() => {});
  }
}

/** Whether `event` comes within `ms`. */
async function within(event: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((done) => (timer = setTimeout(() => done(false), ms)));
  try {
    return await Promise.race([event.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What is wrong in a step that reads spots, read again after each thing that happens in it. `end`:
 * the page cannot be read, or shows nothing on the `first` step played. `slow`: a picture was
 * waited for.
 */
async function played(
  target: BackdropTarget,
  step: Step,
  phases: readonly (readonly Spot[])[],
  sheet: Picture,
  density: number,
  wait: number,
  first: boolean,
  hold?: Held,
): Promise<
  | {
      readonly end: boolean;
      readonly slow?: boolean;
      readonly development?: boolean;
      readonly found: ConformanceFinding;
    }
  | undefined
> {
  for (const [phase, spots] of phases.entries()) {
    const state = await target.evaluate(script(step, phase));
    const unread = unfit(state, step, density);
    if (unread) {
      const development = String(state).startsWith("development ");
      // A page with no `#gwen/visual`, or in development, can still show the other steps.
      const end = !development && !String(state).startsWith("no-visual ");
      return { end, development, found: unread };
    }
    const wrong = (shot: Picture) => wrongSpot(step, shot, sheet, density, spots);
    // A screenshot with no spot is taken while the picture of the step is held.
    const held = spots.length ? undefined : hold;
    // Nothing on the screen proves nothing until the page asks for the picture.
    if (held && !(await within(held.asked, wait))) {
      const message = `case "${kindOf(step)}": at step "${step}", the page did not ask for its picture`;
      const hint = "Ask for the picture of a backdrop that is in the view.";
      return { end: false, slow: true, found: finding(message, hint) };
    }
    // A change of pictures that were on the screenshot before needs no long wait.
    const short = phases[phase - 1]?.length;
    const shot = await shoot(target, density, short ? 1000 : wait, (seen) => !wrong(seen));
    if ("code" in shot) return { end: true, found: shot };
    if (held) {
      if (blank(shot)) {
        held.release();
        continue;
      }
      const message = `case "${kindOf(step)}": at step "${step}", a backdrop is drawn before its picture is loaded`;
      const hint = "Draw nothing of a backdrop until its picture is loaded.";
      return { end: false, found: finding(message, hint) };
    }
    if (first && !phase && blank(shot)) return { end: true, found: nothingShows(step) };
    const found = wrong(shot);
    if (found) return { end: false, slow: true, found };
  }
  return undefined;
}

/**
 * One finding for each step the page does not show as `#gwen/backdrop` says, or whose renderer
 * gives an error. The check stops when the page cannot be read, or shows nothing with no error on
 * the first step played. In development, one finding says it for all the wrong maps.
 * @param target - A page that runs `backdropPage`, its viewport at `DRAWING_VIEWPORT`.
 * @param options - The density of the page, and `only` the kinds of steps to play.
 */
export async function checkBackdrop(
  target: BackdropTarget,
  { density, only }: CheckBackdropOptions,
): Promise<readonly ConformanceFinding[]> {
  if (density !== 1 && density !== 2) {
    const hint = "Run checkBackdrop at density 1 and at 2.";
    return [finding(`density ${density} is not 1 or 2`, hint)];
  }
  const file = Buffer.from(SHEET.url?.split(",")[1] ?? "", "base64");
  const sheet = readPng(file);
  if (!sheet) return [finding("the sheet of the suite cannot be read", "Install it again.")];
  const steps = Object.keys(STEPS).filter(isStep);
  const kinds = new Set(steps.map(kindOf));
  const unknown = only?.filter((name) => !kinds.has(name)) ?? [];
  if (only && (!only.length || unknown.length)) {
    const message = only.length ? `"${unknown[0]}" is not a kind of step` : "`only` is empty";
    return [finding(message, `Give only some of ${[...kinds].join(", ")}, or leave it out.`)];
  }
  const asked = new Set<string>(only ?? kinds);
  // The finding of each step, and the steps whose finding is an error of the renderer.
  const found = new Map<Step, ConformanceFinding>();
  const failed = new Set<Step>();
  /** Keeps the first error of each step, in place of what its screenshots said. */
  const hear = async (end = false): Promise<void> => {
    for (const [step, error] of await given(target, end)) {
      if (!failed.has(step)) found.set(step, error);
      failed.add(step);
    }
  };
  const inOrder = (): ConformanceFinding[] => steps.flatMap((step) => found.get(step) ?? []);
  let wait = 5000;
  for (const [index, step] of steps.filter((step) => asked.has(kindOf(step))).entries()) {
    // A page in development draws no wrong map: one finding said it.
    if (!asked.has(kindOf(step))) continue;
    const phases = PLAYS[step];
    if (phases) {
      const play = (hold?: Held) =>
        played(target, step, phases, sheet, density, wait, !index, hold);
      const read = await (step === "early-set" ? holding(target, file, play) : play());
      if (read?.development) asked.delete("wrong");
      await hear();
      // An error of the renderer says more than what is on the screen.
      if (read && !failed.has(step)) {
        found.set(step, read.found);
        if (read.end) return inOrder();
      }
      // A step that is not right costs the full wait once.
      if (read?.slow) wait = 1000;
      continue;
    }
    const unread = unfit(await target.evaluate(script(step)), step, density);
    const shot = unread ?? (await shoot(target, density, wait, (seen) => !blank(seen)));
    await hear();
    if (failed.has(step)) {
      // A picture that never shows costs the full wait once.
      if (!("code" in shot) && blank(shot)) wait = 1000;
      continue;
    }
    if ("code" in shot) {
      found.set(step, shot);
      return inOrder();
    }
    if (blank(shot)) {
      if (!index) return [nothingShows(step)];
      const hint = "Draw a backdrop at its place wherever the camera is.";
      found.set(step, finding(`case "${kindOf(step)}": at step "${step}", no picture shows`, hint));
      // A picture that never shows costs the full wait once.
      wait = 1000;
      continue;
    }
    const wrong = step.startsWith("map-")
      ? wrongPixel(step, shot, sheet, density)
      : ((STEPS[step].turn ? notTurned(step, shot, sheet, density) : undefined) ??
        wrongAround(step, shot, sheet, density));
    if (wrong) found.set(step, wrong);
  }
  await hear(true);
  return inOrder();
}
