import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { startScenes } from "@gwenjs/core/testing";
import { getCurrentScope } from "@gwenjs/kit";
import { defineScene } from "#gwen/scene";
import { onUpdate } from "#gwen/system";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import { readPng, rgbAt } from "../src/drawing/png.js";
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

it("clock entry exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./clock-page"], {
    types: "./dist/clock-page.d.ts",
    import: "./dist/clock-page.js",
  });
  expect(read("vite.config.ts")).toContain("src/clock-page.ts");
  expect(read("README.md")).toContain("`@gwenjs/plugin-conformance/clock-page`");
  expect(read("README.md")).toContain("### `./clock-page`");
  expect(snapshot).toHaveProperty(["./clock-page", "values"], ["clockPage"]);
  expect(snapshot).toHaveProperty(["./clock-page", "types"], ["ClockSheet"]);
  const page = await src<typeof import("../src/clock-page.js")>("clock-page");
  expect(Object.keys(page)).toEqual(["clockPage"]);
});

/** The signature of `useSprite` of an animated sprite package, over the sheet it takes. */
const SPRITE = [
  'import type { AssetRef, VisualStyle } from "@gwenjs/schema";',
  'import { clockPage } from "../src/clock-page.js";',
  "interface SpriteClip {",
  "  readonly frames: readonly number[];",
  "  readonly fps?: number;",
  "  readonly once?: boolean;",
  "}",
  'interface SpriteSheet<Clip extends string = string> extends Omit<VisualStyle, "visible"> {',
  '  readonly image: AssetRef<"image">;',
  "  readonly frame: readonly [w: number, h: number];",
  "  readonly columns: number;",
  "  readonly pixelated?: boolean;",
  "  readonly clips: Readonly<Record<Clip, SpriteClip>>;",
  "}",
  "declare function useSprite<Clip extends string>(",
  "  sheet: SpriteSheet<Clip>,",
  "  first: NoInfer<Clip>,",
  "): { play(clip: Clip): void };",
  "declare function useOther(sheet: { readonly image: string }, clip: string): void;",
  "export const page: () => void = clockPage(useSprite);",
  "export const wrong: () => void = clockPage(useOther);",
];

it(
  "clock play takes useSprite",
  () => {
    const probePath = path.join(root, "tests", "__clock-type-probe.ts");
    const config = ts.readConfigFile(path.join(root, "tsconfig.test.json"), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
    const options: ts.CompilerOptions = { ...parsed.options, noEmit: true };
    const host = ts.createCompilerHost(options);
    const realGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, languageVersion, ...rest) =>
      path.resolve(fileName) === probePath
        ? ts.createSourceFile(fileName, SPRITE.join("\n"), languageVersion, true)
        : realGetSourceFile(fileName, languageVersion, ...rest);
    const realFileExists = host.fileExists.bind(host);
    host.fileExists = (fileName) =>
      path.resolve(fileName) === probePath || realFileExists(fileName);
    const program = ts.createProgram([probePath], options, host);
    const probe = program.getSourceFile(probePath);
    const found = ts.getPreEmitDiagnostics(program, probe).map((each) => ({
      line: each.file?.getLineAndCharacterOfPosition(each.start ?? 0).line,
      message: ts.flattenDiagnosticMessageText(each.messageText, "\n"),
    }));
    // The last line alone is wrong: a `play` that takes another sheet.
    expect(found).toEqual([{ line: SPRITE.length - 1, message: expect.any(String) }]);
    expect(found[0]?.message).toContain("not assignable");
  },
  SLOW_TEST_MS,
);

type ClockSheet = Parameters<Parameters<typeof import("../src/clock-page.js").clockPage>[0]>[0];

/** One actor that `play` was called in. */
interface Born {
  readonly sheet: ClockSheet;
  readonly clip: string;
  /** `engine.time.timeScale` at its birth. */
  readonly speed: number;
  /** The `dt` it got, summed, and how many steps. */
  sum: number;
  steps: number;
  gone: boolean;
}

declare global {
  var __gwenClock: ((name: string) => Promise<unknown>) | undefined;
}

interface Game {
  /** Asks the page for `name` and runs display frames until it answers. */
  readonly ask: (name: string) => Promise<unknown>;
  readonly born: readonly Born[];
  readonly speed: () => number;
}

/** Runs `body` on `clockPage` in a real engine, each display frame `display` seconds long. */
async function onClockPage(display: number, body: (game: Game) => Promise<void>): Promise<void> {
  const { clockPage } = await src<typeof import("../src/clock-page.js")>("clock-page");
  expect(clockPage, "clockPage is exported").toBeDefined();
  if (!clockPage) throw new Error("clockPage");
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => setImmediate(next));
  vi.stubGlobal("__gwenClock", undefined);
  // The fixed step of a game: a display of 0.05 s runs three steps.
  const engine = await createEngine({ maxEntities: 64, physicsHz: 60, maxCatchupSteps: 4 });
  try {
    const born: Born[] = [];
    const play = (sheet: ClockSheet, clip: "run"): void => {
      const speed = engine.time.timeScale;
      const actor: Born = { sheet, clip, speed, sum: 0, steps: 0, gone: false };
      born.push(actor);
      onUpdate((dt) => {
        actor.sum += dt;
        actor.steps++;
      });
      getCurrentScope()?.onCleanup(() => (actor.gone = true));
    };
    await engine.startExternal();
    const Main = defineScene("clock-main", clockPage(play));
    await startScenes(engine, (registry) => registry.register(Main), Main.sceneName);
    const show = globalThis.__gwenClock;
    expect(show, "the page takes cases").toBeDefined();
    if (!show) throw new Error("__gwenClock");
    const ask = async (name: string): Promise<unknown> => {
      let answer: { readonly value: unknown } | undefined;
      void show(name).then((value) => (answer = { value }));
      for (let frame = 0; !answer && frame < 1000; frame++) {
        await engine.advance(display);
        await new Promise((done) => setImmediate(done));
      }
      expect(answer, `the page answers ${name}`).toBeDefined();
      return answer?.value;
    };
    await body({ ask, born, speed: () => engine.time.timeScale });
  } finally {
    await engine.stop();
    vi.unstubAllGlobals();
  }
}

/** The sheet the page gives to `play`. */
async function sheetOfPage(): Promise<ClockSheet> {
  let sheet: ClockSheet | undefined;
  await onClockPage(1 / 60, async ({ ask, born }) => {
    await ask("speed-0");
    sheet = born[0]?.sheet;
  });
  expect(sheet, "play gets a sheet").toBeDefined();
  if (!sheet) throw new Error("sheet");
  return sheet;
}

/** The cell of the clip "run" of `sheet`, `seconds` of game time after its start. */
function cellAt({ clips }: ClockSheet, seconds: number): number | undefined {
  const { frames, fps } = clips.run;
  return frames[Math.floor(seconds * fps + 1e-6) % frames.length];
}

/** The colour of cell `cell` of `sheet`, and whether each of its pixels has it. */
function cellColour(sheet: ClockSheet, cell: number) {
  const picture = readPng(Buffer.from(sheet.image.url.split(",")[1] ?? "", "base64"));
  expect(picture, "the sheet is a PNG").toBeDefined();
  if (!picture) throw new Error("sheet");
  const [w, h] = sheet.frame;
  const [left, top] = [(cell % sheet.columns) * w, Math.floor(cell / sheet.columns) * h];
  const colour = rgbAt(picture, left, top);
  let plain = top + h <= picture.height && left + w <= picture.width;
  for (let y = top; y < top + h; y++) {
    for (let x = left; x < left + w; x++) plain &&= `${rgbAt(picture, x, y)}` === `${colour}`;
  }
  return { colour, plain };
}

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

it(
  "clock page and its sheet",
  async () => {
    const nodeImports = [...reached("clock-page.ts")]
      .flatMap((file) => importSpecifiers(read(file)))
      .filter((each) => each.startsWith("node:") || builtinModules.includes(each));
    expect(nodeImports).toEqual([]);
    const sheet = await sheetOfPage();
    expect(sheet.image.url).toMatch(/^data:image\/png;base64,/);
    const cells = [...new Set(sheet.clips.run.frames)].map((cell) => cellColour(sheet, cell));
    expect(cells.every(({ plain }) => plain)).toBe(true);
    const colours = [...cells.map(({ colour }) => colour), [255, 255, 255], [0, 0, 0]];
    const close = colours.flatMap((one, at) =>
      colours
        .slice(at + 1)
        .filter((two) => one.every((channel, i) => Math.abs(channel - (two[i] ?? 0)) <= 48))
        .map((two) => `${one} ${two}`),
    );
    expect(close).toEqual([]);
  },
  SLOW_TEST_MS,
);

/** Each case: its speed, and the game time the page runs it for. */
const RUNS = [
  ["speed-1", 1, 1.825],
  ["speed-half", 0.5, 0.825],
  ["speed-0", 0, 0],
] as const;

it(
  "clock page counts its steps",
  async () => {
    // One step in a display, then three: the steps after the stop of the time still count.
    for (const display of [1 / 60, 0.05]) {
      await onClockPage(display, async ({ ask, born, speed }) => {
        for (const [name, at, target] of [...RUNS, ...RUNS]) {
          const before = born.length;
          const answer = await ask(name);
          expect(born.slice(before).map((each) => [each.clip, each.speed])).toEqual([["run", at]]);
          expect(born.map((each) => each.gone)).toEqual([...born.slice(1).map(() => true), false]);
          expect(speed()).toBe(0);
          const actor = born.at(-1);
          // The answer is all the game time that the clip got.
          expect(answer).toBe(actor?.sum);
          expect(answer).toBeGreaterThanOrEqual(target);
          expect(answer).toBeLessThanOrEqual(at === 0 ? 0 : target + 0.1);
          expect(actor?.steps).toBeGreaterThanOrEqual(60);
          // Asked again: the same.
          const first = born.find((each) => each.speed === at);
          expect(actor?.sum).toBe(first?.sum);
        }
        const before = born.length;
        expect(await ask("none")).toBe(0);
        expect(born).toHaveLength(before);
        expect(born.every((each) => each.gone)).toBe(true);
        for (const unknown of ["nothing", "toString", ""]) {
          expect(await ask(unknown), unknown).toBe(false);
        }
      });
    }
  },
  SLOW_TEST_MS,
);

it(
  "clock cases tell the speeds apart",
  async () => {
    // The cases of the source: a target moved there is judged here.
    const { CASES } = await src<typeof import("../src/clock/sheet.js")>("clock/sheet");
    expect(CASES, "the sheet gives the cases").toBeDefined();
    if (!CASES) throw new Error("CASES");
    const sheet = await sheetOfPage();
    const { frames, fps } = sheet.clips.run;
    const loops: string[] = [];
    for (const { name, speed, target } of CASES) {
      if (speed === 0) continue;
      // From a step before the target to a step after the last time the page can answer.
      const [from, to] = [target - 1 / 60, target + 0.1 + 1 / 60];
      const cells = new Set<number | undefined>();
      const alike: number[] = [];
      for (let t = from; t <= to; t += 0.001) {
        const cell = cellAt(sheet, t);
        cells.add(cell);
        const others = [cellAt(sheet, 0), cellAt(sheet, t / 2), cellAt(sheet, 2 * t)];
        if (others.includes(cell)) alike.push(t);
      }
      expect([...cells], name).toEqual([cellAt(sheet, target)]);
      expect(alike, name).toEqual([]);
      if (target * fps >= frames.length) loops.push(name);
    }
    expect(loops).not.toEqual([]);
    expect(cellAt(sheet, 0)).not.toBe(cellAt(sheet, 1));
  },
  SLOW_TEST_MS,
);

it(
  "clock entry imported",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { clockPage } from "@gwenjs/plugin-conformance/clock-page";',
      "export { clockPage };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/clock.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    // The entry is for tests: `src` may not import it.
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

it("clock error texts", () => {
  const table = read("errors.table.json");
  // The `en` and `fr` lines of the code, in the table that generates the errors pages.
  const texts = table.split(`"name": "IMPORT_FOREIGN_PLUGIN",`)[1]?.split("\n").slice(1, 3);
  expect(texts).toHaveLength(2);
  for (const text of texts ?? []) {
    expect(text).toContain("`@gwenjs/plugin-conformance/clock-page`");
  }
});
