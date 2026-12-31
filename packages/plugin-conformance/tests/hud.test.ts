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
  for (const file of files) expect(read(file), file).not.toMatch(RENDERER_OR_ELEMENT);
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
  /** The renderer throws for the next caller. */
  readonly refuse: () => void;
}

/** Runs `body` on `hudPage` in a real engine, over a renderer that records. */
async function onHudPage(body: (game: Game) => Promise<void>): Promise<void> {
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
  let refused = false;
  const useHudText = () => {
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
    const Main = defineScene("hud-main", hudPage({ useHudText }));
    await startScenes(engine, (registry) => registry.register(Main), Main.sceneName);
    const show = globalThis.__gwenHud;
    expect(show, "the page takes steps").toBeDefined();
    if (!show) throw new Error("__gwenHud");
    await body({
      show,
      sets,
      shown: () => [...callers].map(({ text }) => text),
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
  readonly show?: ((step: string) => Promise<boolean>) | undefined;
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
