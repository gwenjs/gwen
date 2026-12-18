// gwen:features — a feature set to false and still needed fails the build with VITE:FEATURE_OFF.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { build } from "../isolated-server.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

const CODE = "VITE:FEATURE_OFF";
/** The hang guard of every test here: a build that never ends fails by this timeout. */
const TIMEOUT = 15_000;

let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};
const writePackage = (name: string, files: Readonly<Record<string, string>>): void => {
  write(`node_modules/${name}/package.json`, `{ "name": "${name}", "type": "module" }`);
  for (const [file, code] of Object.entries(files)) write(`node_modules/${name}/${file}`, code);
};

const NAV = `import { useScenes } from "@gwenjs/core/scene";\n`;
/** A module with a `push()` on the scene navigator at line 2. */
const PUSH = `${NAV}export const go = () => useScenes().push("Shop");\n`;
const MAIN = `export { report } from "./engine/flags.js";\n`;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-feature-off-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  // Stands for the engine: a module that reads the flags the way the core dist does.
  write(
    "engine/flags.js",
    [
      `const SCENES = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;`,
      `const HISTORY = typeof __GWEN_SCENE_HISTORY__ !== "undefined" ? __GWEN_SCENE_HISTORY__ : true;`,
      `export const report = () => ({ SCENES, HISTORY });`,
    ].join("\n"),
  );
  writePackage("@gwenjs/core", {
    "scene.js": `export const useScenes = () => ({ push: () => 1, back: () => 1 });\n`,
  });
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Builds `main.js` with `gwen:features` and the other plugins. */
async function buildMain(
  features: FeaturesOption,
  others: readonly Plugin[] = [],
): Promise<string> {
  run += 1;
  const outDir = path.join(root, `dist-${run}`);
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [gwenFeaturesPlugin(() => features), ...others],
    build: {
      outDir,
      minify: false,
      lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
    },
  });
  return path.join(outDir, "out.js");
}

/** What the engine stand-in of the bundle reads. */
async function reportOf(features: FeaturesOption): Promise<unknown> {
  const loaded: unknown = await import(pathToFileURL(await buildMain(features)).href);
  if (typeof loaded !== "object" || loaded === null || !("report" in loaded)) return undefined;
  return typeof loaded.report === "function" ? loaded.report() : undefined;
}

/** The errors of a failed build, `[]` when it passed. Vite wraps plugin errors in an aggregate. */
async function errorsOf(attempt: Promise<unknown>): Promise<unknown[]> {
  try {
    await attempt;
    return [];
  } catch (error) {
    if (typeof error === "object" && error !== null && "errors" in error) {
      if (Array.isArray(error.errors)) return error.errors;
    }
    return [error];
  }
}
const codeOf = (error: unknown): unknown => {
  if (typeof error !== "object" || error === null) return undefined;
  if ("pluginCode" in error) return error.pluginCode;
  return "code" in error ? error.code : undefined;
};
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : "");

describe("gwen:features — FEATURE_OFF in a build", { timeout: TIMEOUT }, () => {
  it("node_modules use under false: one FEATURE_OFF", async () => {
    writePackage("menus", { "index.js": PUSH });
    write("main.js", `${MAIN}export { go } from "menus";\n`);
    const errors = await errorsOf(buildMain({ sceneHistory: false }));
    expect(errors).toHaveLength(1);
    expect(codeOf(errors[0])).toBe(CODE);
    expect(messageOf(errors[0])).toContain(
      "node_modules/menus/index.js:2 uses `push()` on the scene navigator",
    );
    expect(messageOf(errors[0])).toContain("features.sceneHistory is false in the config");
  });

  it("GameScene.ts:8 use fails under false, builds with no key", async () => {
    write(
      "src/scenes/GameScene.ts",
      `${NAV}${[2, 3, 4, 5, 6, 7].map((n) => `export const n${n} = ${n};\n`).join("")}export const go = () => useScenes().push("Shop");\n`,
    );
    write("main.js", `${MAIN}export { go } from "./src/scenes/GameScene.ts";\n`);
    const errors = await errorsOf(buildMain({ sceneHistory: false }));
    expect(errors).toHaveLength(1);
    expect(codeOf(errors[0])).toBe(CODE);
    expect(messageOf(errors[0])).toContain("GameScene.ts:8");
    expect(messageOf(errors[0])).toContain("features.sceneHistory is false in the config");
    // No `features` key: the same use builds, and its flag is on.
    expect(await reportOf({})).toEqual({ SCENES: true, HISTORY: true });
  });

  it("a chunk emitted after the scan fails with left out", async () => {
    write("late.js", PUSH);
    write("main.js", MAIN);
    // The module that reads the flags is parsed once the scan is over: its chunk comes too late.
    const emitLate: Plugin = {
      name: "test:emit-late",
      moduleParsed(info) {
        if (info.id === path.join(root, "engine/flags.js")) {
          this.emitFile({ type: "chunk", id: path.join(root, "late.js") });
        }
      },
    };
    const errors = await errorsOf(buildMain({}, [emitLate]));
    expect(errors).toHaveLength(1);
    expect(codeOf(errors[0])).toBe(CODE);
    expect(messageOf(errors[0])).toContain("late.js:2");
    expect(messageOf(errors[0])).toContain('"sceneNavigation" feature was left out');
  });

  it("scenes false with src/scenes fails the build", async () => {
    write("src/scenes/Menu.ts", `export const menu = 1;\n`);
    write("main.js", MAIN);
    const errors = await errorsOf(buildMain({ scenes: false }));
    expect(errors).toHaveLength(1);
    expect(codeOf(errors[0])).toBe(CODE);
    expect(messageOf(errors[0])).toContain('src/scenes needs the feature "scenes"');
    // With no scene directory, the same config builds.
    fs.rmSync(path.join(root, "src"), { recursive: true });
    expect(await reportOf({ scenes: false })).toEqual({ SCENES: false, HISTORY: false });
  });

  it("a failed build does not hang", async () => {
    writePackage("menus", { "index.js": PUSH });
    write("main.js", `${MAIN}export { go } from "menus";\n`);
    // `engine/flags.js` reads flags: it waits for the scan while `menus` fails.
    const errors = await errorsOf(buildMain({ sceneHistory: false }));
    expect(errors.map(codeOf)).toEqual([CODE]);
  });
});
