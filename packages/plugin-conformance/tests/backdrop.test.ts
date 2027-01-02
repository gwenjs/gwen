import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { TilesLook } from "@gwenjs/schema";
import { readPng } from "../src/drawing/png.js";
import { onBackdropPage, shown, type Answer, type Game } from "./backdrop-harness.js";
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
const ENTRY = "@gwenjs/plugin-conformance/backdrop-page";

it(
  "backdrop page entry",
  async () => {
    expect(JSON.parse(read("package.json"))).toHaveProperty(["exports", "./backdrop-page"], {
      types: "./dist/backdrop-page.d.ts",
      import: "./dist/backdrop-page.js",
    });
    expect(read("vite.config.ts")).toContain("src/backdrop-page.ts");
    expect(JSON.parse(read("public-api.snap.json"))).toHaveProperty(
      ["./backdrop-page", "values"],
      ["backdropPage"],
    );
    expect(read("README.md")).toContain(`\`${ENTRY}\``);
    expect(read("README.md")).toContain("### `./backdrop-page`");

    // The entry is for tests: `src` may not import it.
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = `import { backdropPage } from "${ENTRY}";\nexport { backdropPage };\n`;
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/backdrop.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

it("backdrop page error texts", () => {
  const texts =
    read("errors.table.json")
      .split('"name": "IMPORT_FOREIGN_PLUGIN",')[1]
      ?.split("\n")
      .slice(1, 3) ?? [];
  expect(texts).toHaveLength(2);
  for (const text of texts) expect(text).toContain(`\`${ENTRY}\``);
});

it("backdrop page imports", () => {
  const seen = new Set<string>();
  const outside: string[] = [];
  const reach = (file: string): void => {
    expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
    if (seen.has(file)) return;
    seen.add(file);
    for (const specifier of importSpecifiers(read(file))) {
      if (specifier.startsWith(".")) {
        reach(path.join(path.dirname(file), specifier.replace(/\.js$/, ".ts")));
      } else if (!/^(@gwenjs\/(kit|schema)|#gwen\/.+)$/.test(specifier)) {
        outside.push(`${file}: ${specifier}`);
      }
    }
  };
  reach("src/backdrop-page.ts");
  expect(outside).toEqual([]);
});

it("backdrop page map steps", () =>
  onBackdropPage(async (game) => {
    for (const [step, zoom, x, y] of [
      ["map-0.75", 0.75, 0, 0],
      ["map-1", 1, 16, -8],
      ["map-1.5", 1.5, -35, 27],
      ["map-2", 2, 101, -53],
    ] as const) {
      expect(await shown(game, step), step).toBe(true);
      expect(game.live(), step).toEqual([
        {
          grid: {
            tiles: expect.any(Array),
            mapWidthTiles: 40,
            mapHeightTiles: 30,
            tileSizePx: 16,
          },
          image: {
            kind: "image",
            key: "backdrop-tiles",
            url: expect.stringMatching(/^data:image\/png;base64,/),
          },
          at: [-320, -240],
          pixelated: true,
        },
      ]);
      const camera = { x, y, zoom, turn: 0 };
      expect(game.camera(), step).toEqual(camera);
      // The camera is written at each step of the game, not once.
      game.move();
      await game.step();
      expect(game.camera(), step).toEqual(camera);
    }
  }));

it("backdrop page gap and turn steps", () =>
  onBackdropPage(async (game) => {
    for (const [step, zoom, x, y, degrees] of [
      ["gap-1.5", 1.5, 0.4, -0.3, 0],
      ["gap-3.7", 3.7, 0.35, 0.45, 0],
      ["gap-0.9", 0.9, 0.3, -0.4, 0],
      // Far from the origin: a turn around it, and not around the camera, then shows.
      ["turn-1", 1, 37.3, -21.3, 30],
      ["turn-1.5", 1.5, 37.4, -21.4, 50],
    ] as const) {
      expect(await shown(game, step), step).toBe(true);
      const [look] = game.live();
      expect(look?.grid.tiles, step).toHaveLength(40 * 30);
      expect(look?.grid.tiles, step).not.toContain(0);
      const camera = { x, y, zoom, turn: (degrees * Math.PI) / 180 };
      expect(game.camera(), step).toEqual(camera);
      // Off whole device pixels, at density 1 and 2.
      for (const device of [x * zoom, y * zoom, x * zoom * 2, y * zoom * 2]) {
        expect(Math.abs(device - Math.round(device)), step).toBeGreaterThan(0.05);
      }
      game.move();
      await game.step();
      expect(game.camera(), step).toEqual(camera);
    }
  }));

/** The camera of the step, written again at each step of the game. */
async function stays(game: Game, camera: object, step: string): Promise<void> {
  expect(game.camera(), step).toEqual(camera);
  game.move();
  await game.step();
  expect(game.camera(), step).toEqual(camera);
}

const SHEET_LOOK = {
  kind: "image",
  key: "backdrop-tiles",
  url: expect.stringMatching(/^data:image\/png;base64,/),
};

it("backdrop page parallax steps", () =>
  onBackdropPage(async (game) => {
    const centred = [-320, -240];
    for (const [step, zoom, x, y, at, parallax] of [
      ["parallax-1", 1, 100, -60, centred, [0.5, 0]],
      ["parallax-2", 2, 100, -60, centred, [0.5, 0]],
      ["parallax-world-1", 1, 100, -60, centred, [1, 0.5]],
      ["parallax-world-2", 2, 100, -60, centred, [1, 0.5]],
      // `at` is what puts it at the centre of the view with that camera.
      ["parallax-aligned", 1, 600, -400, [-20, -440], [0.5, 0.5]],
    ] as const) {
      expect(await shown(game, step), step).toBe(true);
      expect(game.live(), step).toEqual([
        {
          grid: {
            tiles: expect.any(Array),
            mapWidthTiles: 40,
            mapHeightTiles: 30,
            tileSizePx: 16,
          },
          image: SHEET_LOOK,
          at,
          parallax,
          pixelated: true,
        },
      ]);
      expect(game.live()[0]?.grid.tiles, step).not.toContain(0);
      expect(game.sceneries(), step).toEqual([]);
      await stays(game, { x, y, zoom, turn: 0 }, step);
    }
  }));

it("backdrop page scenery steps", () =>
  onBackdropPage(async (game) => {
    for (const [step, repeat, x, y] of [
      ["scenery-one", undefined, 0, 0],
      ["scenery-x-before", "x", -10_000, 0],
      ["scenery-x-after", "x", 10_000, 0],
      ["scenery-y-before", "y", 0, -10_000],
      ["scenery-y-after", "y", 0, 10_000],
      ["scenery-both-before", "both", -10_000, -10_000],
      ["scenery-both-after", "both", 10_000, 10_000],
    ] as const) {
      expect(await shown(game, step), step).toBe(true);
      const look = { image: SHEET_LOOK, pixelated: true };
      expect(game.sceneries(), step).toStrictEqual([repeat ? { ...look, repeat } : look]);
      expect(game.live(), step).toEqual([]);
      await stays(game, { x, y, zoom: 1.3, turn: 0 }, step);
    }
  }));

it("backdrop page big map steps", () =>
  onBackdropPage(async (game) => {
    for (const [step, x, y] of [
      ["big-first", -1600, -400],
      ["big-last", 1600, 400],
    ] as const) {
      expect(await shown(game, step), step).toBe(true);
      expect(game.live(), step).toEqual([
        {
          grid: {
            tiles: expect.any(Array),
            mapWidthTiles: 200,
            mapHeightTiles: 50,
            tileSizePx: 16,
          },
          image: SHEET_LOOK,
          at: [-1600, -400],
          pixelated: true,
        },
      ]);
      const tiles = game.live()[0]?.grid.tiles;
      expect(tiles, step).toHaveLength(200 * 50);
      expect(tiles, step).not.toContain(0);
      await stays(game, { x, y, zoom: 1, turn: 0 }, step);
    }
  }));

it("backdrop page waits two steps", () =>
  onBackdropPage(async (game) => {
    // Asked again, the same step waits again.
    for (const step of ["map-2", "map-2"]) {
      let answer: Answer | undefined;
      const asked = game.show(step).then((known) => (answer = known));
      await game.draw();
      expect(answer).toBeUndefined();
      await game.step();
      await game.draw();
      expect(answer).toBeUndefined();
      await game.step();
      expect(answer).toBeUndefined();
      await game.draw();
      expect(answer).toBe(true);
      await asked;
    }
  }));

it("backdrop page changes step", () =>
  onBackdropPage(async (game) => {
    for (const step of ["map-1", "map-2", "map-2"]) {
      expect(await shown(game, step)).toBe(true);
      expect(game.live()).toEqual([game.asked.at(-1)]);
    }
    expect(game.asked).toHaveLength(3);
    const before = [game.live(), game.camera()];
    // `toString` is a key of every object, not a step.
    for (const unknown of ["nothing", "toString", ""]) {
      expect(await shown(game, unknown), unknown).toBe(false);
      expect([game.live(), game.camera()], unknown).toEqual(before);
    }
    // Two asked at once run one after the other.
    const both = [game.show("map-1"), game.show("map-2")];
    for (let each = 0; each < 4; each++) {
      await game.step();
      await game.draw();
    }
    expect(await Promise.all(both)).toEqual([true, true]);
    expect(game.live()).toEqual([game.asked.at(-1)]);
    expect(game.camera()).toMatchObject({ zoom: 2 });
  }));

it("backdrop page leaves its scene", () =>
  onBackdropPage(async (game) => {
    const answers: unknown[] = [];
    const ask = (step: string) => void game.show(step).then((known) => answers.push([step, known]));
    ask("map-1");
    // Asked behind it: it does not wait for ever either.
    ask("map-2");
    await setImmediate();
    await game.leave();
    await game.draw();
    expect(answers).toEqual([
      ["map-1", false],
      ["map-2", false],
    ]);
    ask("map-1.5");
    await game.draw();
    expect(answers.at(-1)).toEqual(["map-1.5", false]);
    expect(game.live()).toEqual([]);
  }));

it("backdrop page refuses a phase it does not have", () =>
  onBackdropPage(async (game) => {
    const there = () => [game.live().length, game.sceneries().length];
    expect(await shown(game, "owner-left")).toBe(true);
    // The map and the scenery of the owner, and the map of the page.
    expect(there()).toEqual([2, 1]);
    // Above the last act, not whole, below 0, then a step that is not on the screen.
    for (const [step, phase] of [
      ["owner-left", 2],
      ["owner-left", 0.5],
      ["owner-left", -1],
      ["owner-asleep", 1],
    ] as const) {
      expect(await shown(game, step, phase), `${step} ${phase}`).toBe(false);
      expect(there(), `${step} ${phase}`).toEqual([2, 1]);
    }
    // The last act that exists.
    expect(await shown(game, "owner-left", 1)).toBe(true);
    expect(there()).toEqual([1, 0]);
    expect(await shown(game, "owner-asleep", 0)).toBe(true);
    expect(await shown(game, "owner-asleep", 1)).toBe(true);
    expect(await shown(game, "owner-asleep", 2)).toBe(true);
    // A step that has no act.
    expect(await shown(game, "map-1")).toBe(true);
    expect(await shown(game, "map-1", 1)).toBe(false);
  }));

it("split puts viewports back", () =>
  onBackdropPage(async (game) => {
    // Not the full screen: a page that gives it back is seen.
    game.resize({ x: 0, y: 0, width: 1, height: 0.75 });
    const before = game.views();
    const halves = [0, 0.5].map((x) => ({ x, y: 0, width: 0.5, height: 1 }));
    const regions = () => game.views().map(([, region]) => region);
    expect(await shown(game, "split-early")).toBe(true);
    expect(regions()).toEqual(halves);
    expect(await shown(game, "map-1")).toBe(true);
    expect(game.views()).toEqual(before);
    // The late one splits once its backdrop was on the screen, also when asked twice.
    expect(await shown(game, "split-late")).toBe(true);
    expect(game.views()).toEqual(before);
    for (const time of ["first", "second"]) {
      expect(await shown(game, "split-late", 1), time).toBe(true);
      expect(regions(), time).toEqual(halves);
    }
    expect(await shown(game, "map-1")).toBe(true);
    expect(game.views()).toEqual(before);
    // A step that fails once the viewports are halved.
    let seen: unknown;
    game.onBox(() => {
      seen = regions();
      throw new Error("no box");
    });
    await expect(game.show("split-early")).rejects.toThrow("no box");
    expect(seen).toEqual(halves);
    game.onBox(() => {});
    expect(await shown(game, "map-1")).toBe(true);
    expect(game.views()).toEqual(before);
    // A game whose first viewport is not "main": it is halved, and has the camera of the step.
    game.rename("game");
    const renamed = game.views();
    expect(await shown(game, "split-early")).toBe(true);
    expect(game.views().map(([id]) => id)).toEqual(["game", "backdrop-split"]);
    expect([game.camera("game"), game.camera("backdrop-split")]).toMatchObject([
      { x: 0, y: 0 },
      { x: 0, y: -200 },
    ]);
    // The scene leaves while they are halved.
    await game.leave();
    expect(game.views()).toEqual(renamed);
  }));

/** What a side of a map, or its size of a tile, is. */
const sideOf = (value: number): string => {
  if (!Number.isInteger(value)) return "fraction";
  return value > 0 ? "right" : value === 0 ? "zero" : "negative";
};

/** The faults of a map, in the words of the table of `#gwen/backdrop`, or "right". */
function faultsOf({ grid, image }: TilesLook): string {
  const { tiles, mapWidthTiles: width, mapHeightTiles: height, tileSizePx: size = 16 } = grid;
  const sides = Object.entries({ width, height, tile: size }).flatMap(([name, value]) =>
    sideOf(value) === "right" ? [] : [`${name} ${sideOf(value)}`],
  );
  if (sides.length) return sides.join(" ");
  const picture = readPng(Buffer.from(image.url?.split(",")[1] ?? "", "base64"));
  if (!picture) return "no picture";
  const count = Math.floor(picture.width / size) * Math.floor(picture.height / size);
  const numbers = Array.from(tiles);
  const faults = [
    picture.width % size && "wide",
    picture.height % size && "high",
    tiles.length < width * height && "short",
    tiles.length > width * height && "long",
    numbers.some((tile) => tile < 0) && "negative",
    numbers.some((tile) => !Number.isInteger(tile)) && "fraction",
    // The last tile of the picture beside the first number above it.
    numbers.includes(count) && numbers.includes(count + 1) && "above",
    numbers.some((tile) => tile > count + 1) && "far above",
  ].filter((fault) => typeof fault === "string");
  return faults.join(" ") || "right";
}

// `checkBackdrop` reads "" as no error.
it("backdrop page error with no message", () =>
  onBackdropPage(async (game) => {
    // Thrown at the call: `order-style` makes a box with its backdrops.
    game.onBox(() => {
      throw new Error();
    });
    await shown(game, "order-style").catch(() => false);
    expect(game.error()).toEqual(["order-style Error"]);
    // The next step: what the renderer throws later, then an event that says nothing.
    await shown(game, "big-first");
    game.tell("", new TypeError());
    game.tell("");
    expect(game.error()).toEqual(["big-first TypeError", "big-first an error with no message"]);
  }));

it("backdrop page error of the step before", () =>
  onBackdropPage(async (game) => {
    await shown(game, "big-first");
    game.error();
    // After the read of the step, and before the next one is asked.
    game.tell("late");
    game.onLeave(() => {
      throw new Error("cleanup");
    });
    // The step that leaves has the error, and the next one is still made.
    expect(await shown(game, "big-last").catch(() => "rejected")).toBe(true);
    game.tell("own");
    expect(game.error()).toEqual(["big-first late", "big-first cleanup", "big-last own"]);
    expect(game.live()).toHaveLength(1);
    // After the last step, nobody asks for another one.
    expect(game.error(true)).toEqual(["big-last cleanup"]);
    expect(game.live()).toEqual([]);
  }));

it("backdrop page wrong maps", () =>
  onBackdropPage(async (game) => {
    for (const [step, faults] of [
      [
        "wrong-side",
        [
          // The fraction is on the height: a height below 1 gives no row, with no check of it too.
          "height fraction",
          "tile fraction",
          "tile negative",
          "tile zero",
          "width negative",
          "width zero",
        ],
      ],
      ["wrong-length", ["long", "short"]],
      ["wrong-number", ["fraction", "negative"]],
      ["wrong-above", ["above"]],
      // The number above is what would draw the part of a tile.
      ["wrong-picture", ["high above", "wide above"]],
    ] as const) {
      const answer = await shown(game, step);
      // The page of development says so, and makes no map.
      if (__GWEN_DEV__) {
        expect(answer, step).toBe("development");
        expect(game.asked, step).toEqual([]);
        continue;
      }
      expect(answer, step).toBe(true);
      const looks = game.live();
      // A right map beside the wrong ones.
      expect(looks.map(faultsOf).sort(), step).toEqual([...faults, "right"].sort());
      expect(
        looks.every(({ pixelated }) => pixelated),
        step,
      ).toBe(true);
      expect(game.camera(), step).toEqual({ x: 0, y: 0, zoom: 1, turn: 0 });
    }
  }));

/** A page written with its two arguments, then with one, then with a part of the second. */
const PAGE = [
  'import type { BackdropEntry, VisualEntry } from "@gwenjs/schema";',
  'import { backdropPage } from "../src/backdrop-page.js";',
  "declare const backdrop: BackdropEntry;",
  "declare const visual: VisualEntry;",
  'declare const part: Omit<VisualEntry, "preloadImage">;',
  "export const page: () => void = backdropPage(backdrop, visual);",
  "export const one: () => void = backdropPage(backdrop);",
  "export const two: () => void = backdropPage(backdrop, part);",
];

it(
  "page type asks for visual",
  () => {
    const probePath = path.join(root, "tests", "__backdrop-type-probe.ts");
    const config = ts.readConfigFile(path.join(root, "tsconfig.test.json"), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
    const options: ts.CompilerOptions = { ...parsed.options, noEmit: true };
    const host = ts.createCompilerHost(options);
    const realGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, languageVersion, ...rest) =>
      path.resolve(fileName) === probePath
        ? ts.createSourceFile(fileName, PAGE.join("\n"), languageVersion, true)
        : realGetSourceFile(fileName, languageVersion, ...rest);
    const realFileExists = host.fileExists.bind(host);
    host.fileExists = (fileName) =>
      path.resolve(fileName) === probePath || realFileExists(fileName);
    const program = ts.createProgram([probePath], options, host);
    const found = ts
      .getPreEmitDiagnostics(program, program.getSourceFile(probePath))
      .map((each) => ({
        line: each.file?.getLineAndCharacterOfPosition(each.start ?? 0).line,
        message: ts.flattenDiagnosticMessageText(each.messageText, "\n"),
      }));
    // The last two lines alone are wrong.
    expect(found).toEqual([
      { line: PAGE.length - 2, message: expect.stringContaining("Expected 2 arguments") },
      { line: PAGE.length - 1, message: expect.stringContaining("preloadImage") },
    ]);
  },
  SLOW_TEST_MS,
);

// A page in plain JavaScript can give no `visual`: nothing hides it.
it("backdrop page with no visual gives the step its error", () =>
  onBackdropPage(
    async (game) => {
      for (const step of ["order-front", "order-style", "split-early", "split-late"]) {
        await shown(game, step).catch(() => false);
        expect(game.error(), step).toEqual([
          `${step} Cannot read properties of undefined (reading 'useBox')`,
        ]);
      }
    },
    { noVisual: true },
  ));
