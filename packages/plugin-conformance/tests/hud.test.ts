import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { deflateSync } from "node:zlib";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { startScenes } from "@gwenjs/core/testing";
import { getCurrentScope } from "@gwenjs/kit";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { defineScene } from "#gwen/scene";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import { STEPS } from "../src/hud/steps.js";
import {
  editManifest,
  fixtureOpener,
  SLOW_TEST_MS,
  writeDeep,
  writeSource,
} from "./helpers/fixture.js";
import { importSpecifiers } from "./helpers/import-scan.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");
const openFixture = fixtureOpener();

/** A module of `src`, or `{}` when it is absent: the test then fails on its assertion. */
const src = async <T>(name: string): Promise<Partial<T>> => {
  const file = `../src/${name}.js`;
  return import(/* @vite-ignore */ file).catch(() => ({}));
};

it("hud entry exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./hud-page"], {
    types: "./dist/hud-page.d.ts",
    import: "./dist/hud-page.js",
  });
  expect(read("vite.config.ts")).toContain("src/hud-page.ts");
  expect(snapshot).toHaveProperty(["./hud-page", "values"], ["hudPage"]);
  expect(read("README.md")).toContain("`@gwenjs/plugin-conformance/hud-page`");
  expect(read("README.md")).toContain("### `./hud-page`");
  const page = await src<typeof import("../src/hud-page.js")>("hud-page");
  expect(Object.keys(page)).toEqual(["hudPage"]);
});

it(
  "hud entry imported",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { hudPage } from "@gwenjs/plugin-conformance/hud-page";',
      "export { hudPage };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/hud.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    // The entry is for tests: `src` may not import it.
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

/** `entry` and every file of `src` it reaches by a relative import. */
function reached(entry: string, seen = new Set<string>()): Set<string> {
  const file = `src/${entry}`;
  expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const specifier of importSpecifiers(read(file))) {
    if (!specifier.startsWith(".")) continue;
    reached(path.join(path.dirname(entry), specifier.replace(/\.js$/, ".ts")), seen);
  }
  return seen;
}

const RENDERER_OR_ELEMENT =
  /renderer-(html|canvas|three)|\b(pixi|three)\b|querySelector|getElements?By|textContent|innerHTML|shadowRoot|\bdocument\b/i;

it("hud platforms", () => {
  const files = [...reached("hud-page.ts")];
  const nodeImports = files
    .flatMap((file) => importSpecifiers(read(file)))
    .filter((each) => each.startsWith("node:") || builtinModules.includes(each));
  expect(nodeImports).toEqual([]);
  for (const file of files) {
    // What is under a point is asked of the document: it reads no element of the renderer.
    const code = read(file).replaceAll("document.elementFromPoint", "");
    expect(code, file).not.toMatch(RENDERER_OR_ELEMENT);
  }
});

/** The `en` and `fr` lines of code `name` in the table that generates the errors pages. */
const texts = (name: string): string[] =>
  read("errors.table.json").split(`"name": "${name}",`)[1]?.split("\n").slice(1, 3) ?? [];

it("hud error texts", () => {
  const imports = texts("IMPORT_FOREIGN_PLUGIN");
  expect(imports).toHaveLength(2);
  for (const text of imports) expect(text).toContain("`@gwenjs/plugin-conformance/hud-page`");
});

declare global {
  var __gwenHud: ((step: string) => Promise<boolean>) | undefined;
}

interface Game {
  readonly show: (step: string) => Promise<boolean>;
  /** Each `set` call: its text, and the display frames passed when it is made. */
  readonly sets: readonly (readonly [text: string, frame: number])[];
  /** The text of each caller that is still there, in the order they were made. */
  readonly shown: () => string[];
  /** The callers of the system and of the scene, by name: the scope that asked, and the text. */
  readonly stayed: () => Record<string, readonly [scope: string | undefined, text: string]>;
  /** The id and the region of each viewport of the engine. */
  readonly views: () => unknown[];
  /** The scenes entered, bottom first. */
  readonly stack: () => readonly string[];
  /** The renderer throws for the next caller. */
  readonly refuse: () => void;
}

/** What the game has beside the page. */
interface Has {
  /** The plugin that gives `viewportManager`. */
  readonly viewports?: boolean;
  /** The factory of its modal scene "hud-cover". */
  readonly cover?: () => void;
}

/** Runs `body` on `hudPage` in a real engine, over a renderer that records. */
async function onHudPage(body: (game: Game) => Promise<void>, has: Has = {}): Promise<void> {
  const { hudPage } = await src<typeof import("../src/hud-page.js")>("hud-page");
  if (!hudPage) throw new Error("hudPage");
  let frame = 0;
  const waiting: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => {
    if (waiting.push(next) > 1) return;
    setImmediate(() => {
      frame++;
      for (const each of waiting.splice(0)) each();
    });
  });
  vi.stubGlobal("__gwenHud", undefined);
  const callers = new Set<{ text: string }>();
  const sets: [string, number][] = [];
  // The callers of the system and of the scene are there in every step: they are kept apart.
  const stayed = new Map<string, { scope: string | undefined; text: string }>();
  let refused = false;
  const useHudText = (name: string) => {
    if (name === "in-system" || name === "in-scene") {
      const caller = { scope: getCurrentScope()?.meta.type, text: "" };
      stayed.set(name, caller);
      return {
        set(text: string): void {
          caller.text = text;
        },
      };
    }
    if (refused) {
      refused = false;
      throw new Error("no HUD");
    }
    const caller = { text: "" };
    callers.add(caller);
    getCurrentScope()?.onCleanup(() => callers.delete(caller));
    return {
      set(text: string): void {
        caller.text = text;
        sets.push([text, frame]);
      },
    };
  };
  const engine = await createEngine({ maxEntities: 64 });
  try {
    if (has.viewports) await engine.use(RenderHostPlugin());
    const Main = defineScene("hud-main", hudPage({ useHudText }));
    const Cover = has.cover && defineScene("hud-cover", has.cover, { overlay: "modal" });
    await startScenes(
      engine,
      (registry) => {
        registry.register(Main);
        if (Cover) registry.register(Cover);
      },
      Main.sceneName,
    );
    const show = globalThis.__gwenHud;
    expect(show, "the page takes steps").toBeDefined();
    if (!show) throw new Error("__gwenHud");
    await body({
      show,
      sets,
      shown: () => [...callers].map(({ text }) => text),
      stayed: () =>
        Object.fromEntries([...stayed].map(([name, { scope, text }]) => [name, [scope, text]])),
      views: () =>
        [...(engine.tryInject("viewportManager")?.getAll() ?? [])].map(([id, { region }]) => [
          id,
          region,
        ]),
      stack: () => engine.inject("scenes").stack,
      refuse: () => {
        refused = true;
      },
    });
  } finally {
    await engine.stop();
    vi.unstubAllGlobals();
  }
}

it(
  "hud page keeps each value two frames",
  () =>
    onHudPage(async ({ show, sets }) => {
      // No step has three values yet: one is given three for this test.
      const kept = STEPS.emptied;
      STEPS.emptied = [{ corner: "top-left", sets: ["a", "b", "c"] }];
      try {
        expect(await show("emptied")).toBe(true);
      } finally {
        STEPS.emptied = kept;
      }
      expect(sets).toEqual([
        ["a", 0],
        ["b", 2],
        ["c", 4],
      ]);
    }),
  SLOW_TEST_MS,
);

it(
  "hud steps run one after the other",
  () =>
    onHudPage(async ({ show, shown, refuse }) => {
      const answers: unknown[] = [];
      const ask = (step: string) =>
        show(step).then((known) => answers.push([step, known, shown()]));
      await Promise.all([ask("emptied"), ask("set-again")]);
      // Each answers while its own step is shown, its own later `set` calls made.
      expect(answers).toEqual([
        ["emptied", true, ["", "HHHH"]],
        ["set-again", true, ["HHHH"]],
      ]);
      // A step that fails does not hold the next one.
      refuse();
      const failed = show("left");
      const next = show("right");
      await expect(failed).rejects.toThrow("no HUD");
      expect(await next).toBe(true);
      expect(shown()).toEqual(["HHHH"]);
    }),
  SLOW_TEST_MS,
);

async function suite() {
  const { checkHud } = await src<typeof import("../src/hud.js")>("hud");
  expect(checkHud, "checkHud is exported").toBeDefined();
  if (!checkHud) throw new Error("checkHud");
  return checkHud;
}

const [WIDTH, HEIGHT] = [800, 1120];

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}

type Pixel = readonly [x: number, y: number, value: number];

/** A white PNG, grey of `value` at each pixel given. */
function png(pixels: readonly Pixel[] = [], width = WIDTH, height = HEIGHT): Buffer {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(height * stride, 255);
  for (let y = 0; y < height; y++) raw[y * stride] = 0;
  for (const [x, y, value] of pixels) {
    const at = y * stride + 1 + x * 4;
    raw.fill(value, at, at + 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6], 8);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw))];
  return Buffer.concat([signature, ...chunks, chunk("IEND", Buffer.alloc(0))]);
}

interface Fake {
  /** `undefined`: the page runs no `hudPage`. */
  readonly show?: ((step: string) => Promise<boolean | string>) | undefined;
  /** What `__gwenHudUnder` answers while `step` is on the screen. */
  readonly under?: (x: number, y: number, step: string) => Promise<boolean>;
  readonly width?: number;
  readonly height?: number;
  readonly density?: number;
  readonly shot?: (step: string) => Uint8Array;
}

const blank = png();

/** A page that runs the script of `checkHud`, its timers fired at once. */
function fake(options: Fake = {}) {
  const { width = WIDTH, height = HEIGHT, density = 1, shot = () => blank } = options;
  const show = "show" in options ? options.show : () => Promise.resolve(true);
  const under = options.under ?? (() => Promise.resolve(true));
  let step = "";
  const waits: number[] = [];
  const evaluate = (script: string): Promise<unknown> =>
    Promise.resolve(
      runInNewContext(script, {
        innerWidth: width,
        innerHeight: height,
        devicePixelRatio: density,
        __gwenHud:
          show &&
          ((name: string) => {
            step = name;
            return show(name);
          }),
        __gwenHudUnder: (x: number, y: number) => under(x, y, step),
        requestAnimationFrame: (next: () => void) => setImmediate(next),
        setTimeout: (next: () => void, ms: number) => {
          waits.push(ms);
          setImmediate(next);
        },
      }),
    );
  return { waits, evaluate, screenshot: () => Promise.resolve(shot(step)) };
}

const NO_INK = [
  'case "corner": no text in top-left',
  'case "same-name": no text shown',
  'case "stack": no text in top-left',
  'case "empty": no text shown',
  'case "set-again": no text shown',
  'case "escaped": no text shown',
  'case "spaces": no text shown',
  'case "newline": no text shown',
  'case "no-wrap": no text shown',
  'case "owners": the text of an actor does not show',
  'case "leaves": no text shown',
  'case "sleeps": no text shown',
  'case "pool": no text shown',
  'case "modal": no text shown',
  'case "viewports": no text shown',
  'case "click": no text shown',
];

/** The messages of `checkHud`: each finding is a drawing one, with a hint. */
async function messages(page: ReturnType<typeof fake>, density = 1): Promise<string[]> {
  const checkHud = await suite();
  const findings = await checkHud(page, { density });
  for (const finding of findings) {
    expect(finding.code).toBe("CONFORMANCE:DRAWING");
    expect(finding.hint).toMatch(/\.$/);
  }
  return findings.map((finding) => finding.message);
}

it(
  "checkHud messages",
  async () => {
    for (const density of [0, 1.5, 3]) {
      expect(await messages(fake({ density }), density)).toEqual([
        `density ${density} is not 1 or 2`,
      ]);
    }
    const mute = { ...fake(), evaluate: () => Promise.resolve(null) };
    expect(await messages(mute)).toEqual(["the page gave no state"]);
    expect(await messages(fake({ show: undefined }))).toEqual(["the page does not run hudPage"]);
    const unknown = fake({ show: () => Promise.resolve(false) });
    expect(await messages(unknown)).toEqual(['the page does not know the step "none"']);
    const stuck = fake({ show: () => new Promise<boolean>(() => {}) });
    expect(await messages(stuck)).toEqual(['the step "none" is never ready']);
    expect(stuck.waits).toEqual([5000]);
    expect(await messages(fake({ density: 2 }))).toEqual(["the page is at density 2, not 1"]);
    expect(await messages(fake({ width: 400, height: 300 }))).toEqual(["the page is 400x300"]);
    expect(await messages(fake({ shot: () => Buffer.from("not a PNG") }))).toEqual([
      "the screenshot is not a PNG that can be read",
    ]);
    expect(await messages(fake({ shot: () => png([], 2, 2) }))).toEqual(["the screenshot is 2x2"]);
    expect(await messages(fake())).toEqual(NO_INK);
  },
  SLOW_TEST_MS,
);

/** The finding of case `corner` with one pixel in each corner step. */
async function corner(density: number, left: Pixel, right: Pixel): Promise<string[]> {
  const shot = (pixels: readonly Pixel[]): Buffer => png(pixels, WIDTH * density, HEIGHT * density);
  const shots: Record<string, Buffer> = { left: shot([left]), right: shot([right]) };
  const none = shot([]);
  const page = fake({ density, shot: (step) => shots[step] ?? none });
  const found = await messages(page, density);
  return found.filter((message) => message.startsWith('case "corner"'));
}

it(
  "checkHud ink and corner limits",
  async () => {
    const left = ['case "corner": the text of top-left is not in its corner'];
    const right = ['case "corner": the text of top-right is not in its corner'];
    for (const density of [1, 2]) {
      // The first column and the first row that are not in the top left quarter.
      const [x, y] = [400 * density, 560 * density];
      const inside: Pixel = [x, y - 1, 0];
      expect(await corner(density, [x - 1, y - 1, 0], inside)).toEqual([]);
      expect(await corner(density, [x, 0, 0], inside)).toEqual(left);
      expect(await corner(density, [0, y, 0], inside)).toEqual(left);
      expect(await corner(density, [0, 0, 0], [x - 1, 0, 0])).toEqual(right);
      expect(await corner(density, [0, 0, 0], [x, y, 0])).toEqual(right);
    }
    // Ink differs by more than 24 from the empty step.
    const there: Pixel = [400, 0, 0];
    expect(await corner(1, [0, 0, 231], there)).toEqual(['case "corner": no text in top-left']);
    expect(await corner(1, [0, 0, 230], there)).toEqual([]);
  },
  SLOW_TEST_MS,
);

it("checkHud is exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./hud"], {
    types: "./dist/hud.d.ts",
    import: "./dist/hud.js",
  });
  expect(read("vite.config.ts")).toContain("src/hud.ts");
  expect(snapshot).toHaveProperty(["./hud", "values"], ["DRAWING_VIEWPORT", "checkHud"]);
  expect(snapshot).toHaveProperty(["./hud", "types"], ["CheckHudOptions", "HudTarget"]);
  expect(read("README.md")).toContain("`@gwenjs/plugin-conformance/hud`");
  expect(read("README.md")).toContain("### `./hud`");
  const hud = await src<typeof import("../src/hud.js")>("hud");
  const drawing = await src<typeof import("../src/drawing.js")>("drawing");
  // One viewport and one PNG reader for the two suites.
  expect(hud.DRAWING_VIEWPORT).toBe(drawing.DRAWING_VIEWPORT);
  expect(importSpecifiers(read("src/hud.ts"))).toContain("./drawing/png.js");
});

it(
  "checkHud is imported by tests only",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { checkHud } from "@gwenjs/plugin-conformance/hud";',
      "export { checkHud };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/hud.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

const BROWSER_GLOBALS =
  /^(window|document|navigator|location|globalThis|requestAnimationFrame|devicePixelRatio|inner(Width|Height)|performance|Image|HTMLCanvasElement|OffscreenCanvas)$/;

/** The browser globals that `file` names in its code, strings and comments excepted. */
function browserGlobals(file: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && BROWSER_GLOBALS.test(node.text)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true));
  return found;
}

it("checkHud reads no browser global", () => {
  const files = [...reached("hud.ts")];
  expect(files.flatMap(browserGlobals)).toEqual([]);
  for (const file of files.filter((each) => each.startsWith("src/hud"))) {
    expect(read(file), file).not.toMatch(RENDERER_OR_ELEMENT);
  }
});

it("checkHud error texts", () => {
  const drawing = texts("DRAWING");
  expect(drawing).toHaveLength(2);
  for (const text of drawing) {
    expect(text).toContain("`checkHud`");
    expect(text).toContain("`#gwen/hud`");
  }
  const imports = texts("IMPORT_FOREIGN_PLUGIN");
  expect(imports).toHaveLength(2);
  for (const text of imports) expect(text).toContain("`@gwenjs/plugin-conformance/hud`");
});

/** A screenshot of each step of a page that shows the texts as the rules say, at `density`. */
function good(density = 1, wrong: Readonly<Record<string, Uint8Array>> = {}) {
  const shot = (...at: (readonly [x: number, y: number])[]): Buffer => {
    const ink = at.map(([x, y]): Pixel => [x * density, y * density, 0]);
    return png(ink, WIDTH * density, HEIGHT * density);
  };
  const one = [[10, 10] as const, [13, 13] as const];
  const none = shot();
  const left = shot(...one);
  const two = shot(...one, [10, 30]);
  const turned = shot(...one, [10, 30], [10, 32]);
  const shots: Record<string, Uint8Array> = {
    none,
    right: shot([700, 10]),
    "left-two": two,
    "right-two": shot([700, 10], [700, 30]),
    "same-name": two,
    turned,
    woken: turned,
    reused: turned,
    // The written texts: wider than twice `x`, wider than `a b`, a line under `H`.
    tags: shot(...one, [18, 13]),
    spaces: shot(...one, [14, 13]),
    lines: shot(...one, [10, 16]),
    ...wrong,
  };
  /** A picture with a line more. */
  const extra = shot(...one, [10, 50]);
  return { none, extra, shot: (step: string): Uint8Array => shots[step] ?? left };
}

const SHOWS = 'case "owners": the text of';
const LEAVES = 'case "leaves": the text of an owner that left is there, or takes a place';
const ASLEEP = 'case "sleeps": a sleeping owner has its text, or takes a place';
const WOKEN = 'case "sleeps": a woken owner does not have its text again';
const RELEASED = 'case "pool": a released owner has its text, or takes a place';
const REUSED = 'case "pool": an owner acquired again does not have its text once';
const COVERED = 'case "modal": a text is not the same under a modal scene';
const SPLIT = 'case "viewports": with two viewports the text is not the same';
const GONE = 'case "viewports": when a viewport goes away the text is not the same';

it(
  "checkHud compares lives",
  async () => {
    const { none, extra, shot } = good();
    expect(await messages(fake({ shot }))).toEqual([]);
    const found = (step: string, wrong: Uint8Array) =>
      messages(fake({ shot: good(1, { [step]: wrong }).shot }));
    expect(await found("left", none)).toContain(`${SHOWS} an actor does not show`);
    expect(await found("system", none)).toEqual([`${SHOWS} a system does not show`]);
    expect(await found("scene", none)).toEqual([`${SHOWS} a scene does not show`]);
    expect(await found("left-gone", extra)).toEqual([LEAVES]);
    expect(await found("asleep", extra)).toEqual([ASLEEP]);
    expect(await found("woken", extra)).toEqual([WOKEN]);
    expect(await found("turned", extra)).toEqual([WOKEN, REUSED]);
    expect(await found("released", extra)).toEqual([RELEASED]);
    expect(await found("reused", extra)).toEqual([REUSED]);
    expect(await found("covered", extra)).toEqual([COVERED]);
    expect(await found("split", extra)).toEqual([SPLIT]);
    expect(await found("split-gone", extra)).toEqual([GONE]);
  },
  SLOW_TEST_MS,
);

const ESCAPED = 'case "escaped": <b>x</b> is not shown as written';
const SPACES = 'case "spaces": the spaces are not kept';
const NEWLINE = 'case "newline": \\n does not make a line';
const WRAPS = 'case "no-wrap": a long text wraps';

it(
  "checkHud compares written texts",
  async () => {
    const { none, extra, shot } = good();
    expect(await messages(fake({ shot }))).toEqual([]);
    const found = (wrong: Readonly<Record<string, Uint8Array>>) =>
      messages(fake({ shot: good(1, wrong).shot }));
    // The ink of `left`, 4 wide and 4 high from 10 to 13, and one pixel more.
    const and = (x: number, y: number): Uint8Array =>
      png([
        [10, 10, 0],
        [13, 13, 0],
        [x, y, 0],
      ]);
    const left = shot("left");
    // Twice as wide as `x` is not enough: one pixel more is, as in the page that passes.
    expect(await found({ tags: and(17, 13) })).toEqual([ESCAPED]);
    // As wide as `a b`.
    expect(await found({ spaces: left })).toEqual([SPACES]);
    // Half the height of `H` lower is not a line: one pixel more is.
    expect(await found({ lines: and(10, 15) })).toEqual([NEWLINE]);
    expect(await found({ words: and(10, 15) })).toEqual([]);
    expect(await found({ words: and(10, 16) })).toEqual([WRAPS]);
    // One step of the two with no ink.
    for (const [name, steps] of [
      ["escaped", ["letter", "tags"]],
      ["spaces", ["space", "spaces"]],
      ["newline", ["line", "lines"]],
      ["no-wrap", ["word", "words"]],
    ] as const) {
      for (const step of steps) {
        expect(await found({ [step]: none })).toEqual([`case "${name}": no text shown`]);
      }
    }
    const all = { "set-again": extra, tags: left, spaces: left, lines: left, words: and(10, 16) };
    const again = 'case "set-again": set again does not give the last text alone';
    expect(await found(all)).toEqual([again, ESCAPED, SPACES, NEWLINE, WRAPS]);
  },
  SLOW_TEST_MS,
);

it(
  "checkHud lives with no ink",
  async () => {
    const lives = /^case "(owners|leaves|sleeps|pool|modal|viewports|click)"/;
    const asked: number[] = [];
    const page = fake({
      under: (x) => {
        asked.push(x);
        return Promise.resolve(true);
      },
    });
    const found = (await messages(page)).filter((message) => lives.test(message));
    expect(found).toEqual(NO_INK.filter((message) => lives.test(message)));
    expect(found).toHaveLength(7);
    // With no ink there is no point to ask about.
    expect(asked).toEqual([]);
  },
  SLOW_TEST_MS,
);

it(
  "checkHud asks what is under a text",
  async () => {
    // The centre of the ink of the step `left`, in CSS pixels.
    for (const [density, centre] of [
      [1, 12],
      [2, 11.75],
    ] as const) {
      const taken: string[] = [];
      const asked: unknown[] = [];
      const { shot } = good(density);
      const page = fake({
        density,
        shot: (step) => {
          taken.push(step);
          return shot(step);
        },
        under: (x, y, step) => {
          asked.push([x, y, step, taken.at(-1)]);
          return Promise.resolve(true);
        },
      });
      expect(await messages(page, density)).toEqual([]);
      expect(asked).toEqual([[centre, centre, "left", "left"]]);
    }
    const { shot } = good();
    const other = fake({ shot, under: () => Promise.resolve(false) });
    expect(await messages(other)).toEqual([
      'case "click": a click on a text does not reach what is under it',
    ]);
    const mute = fake({ shot, under: () => new Promise<boolean>(() => {}) });
    expect(await messages(mute)).toEqual([
      'case "click": the page does not say what is under the text',
    ]);
    // One wait for each step, then one for the point.
    expect(mute.waits).toEqual(Array(Object.keys(STEPS).length + 1).fill(5000));
  },
  SLOW_TEST_MS,
);

it(
  "checkHud with no cover",
  async () => {
    const show = (step: string) => Promise.resolve(step === "covered" ? "no-cover" : true);
    expect(await messages(fake({ show }))).toEqual(['the game has no scene "hud-cover"']);
  },
  SLOW_TEST_MS,
);

it(
  "hud page gives the viewports back",
  async () => {
    const half = (x: number) => ({ x, y: 0, width: 0.5, height: 1 });
    const full = [["main", { x: 0, y: 0, width: 1, height: 1 }]];
    await onHudPage(
      async ({ show, views }) => {
        for (const _ of [1, 2]) {
          expect(await show("split")).toBe(true);
          expect(views()).toEqual([
            ["main", half(0)],
            ["hud-split", half(0.5)],
          ]);
          expect(await show("left")).toBe(true);
          expect(views()).toEqual(full);
          expect(await show("split-gone")).toBe(true);
          expect(views()).toEqual([["hud-split", half(0.5)]]);
          expect(await show("left")).toBe(true);
          expect(views()).toEqual(full);
        }
      },
      { viewports: true },
    );
    await onHudPage(async ({ show }) => {
      await expect(show("split")).rejects.toThrow("viewportManager");
      await expect(show("split-gone")).rejects.toThrow("viewportManager");
      expect(await show("left")).toBe(true);
    });
  },
  SLOW_TEST_MS,
);

it(
  "hud page with no cover",
  async () => {
    await onHudPage(async ({ show }) => {
      expect(await show("covered")).toBe("no-cover");
      expect(await show("left")).toBe(true);
    });
    await onHudPage(
      async ({ show, stack, shown }) => {
        expect(await show("covered")).toBe(true);
        expect(stack()).toEqual(["hud-main", "hud-cover"]);
        expect(shown()).toEqual(["HHHH"]);
        expect(await show("left")).toBe(true);
        expect(stack()).toEqual(["hud-main"]);
      },
      { cover: () => {} },
    );
    // A cover that fails is not a cover that is not there.
    await onHudPage(
      async ({ show }) => {
        await expect(show("covered")).rejects.toThrow("broken cover");
      },
      {
        cover: () => {
          throw new Error("broken cover");
        },
      },
    );
  },
  SLOW_TEST_MS,
);

it(
  "hud page system and scene",
  () =>
    onHudPage(async ({ show, stayed, shown }) => {
      const texts = (system: string, scene: string) => ({
        "in-system": ["system", system],
        "in-scene": ["scene", scene],
      });
      expect(stayed()).toEqual(texts("", ""));
      expect(await show("system")).toBe(true);
      expect(stayed()).toEqual(texts("HHHH", ""));
      expect(shown()).toEqual([]);
      expect(await show("scene")).toBe(true);
      expect(stayed()).toEqual(texts("", "HHHH"));
      expect(await show("left")).toBe(true);
      expect(stayed()).toEqual(texts("", ""));
      expect(shown()).toEqual(["HHHH"]);
    }),
  SLOW_TEST_MS,
);
