// gwen:features — real Vite builds. A module declares rules; the build reads them on every module
// of the graph, except the module's own package and the ones it lists in `packages`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "../isolated-server.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { AUDIO_FEATURE, CAMERA_FEATURE, requiredFeature } from "./module-rules-data.js";

/** A build that never ends is a failure: every test here gets this long. */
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

const flagRead = (flag: string): string => `typeof ${flag} !== "undefined" ? ${flag} : true`;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-module-rules-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  // Stands for the runtime: reads the flags of the engine and of the modules.
  write(
    "engine/flags.js",
    [
      `const STACK = ${flagRead("__GWEN_SCENE_STACK__")};`,
      `const FOLLOW = ${flagRead("__GWEN_AUDIO_TIMESCALE__")};`,
      `const REAL = ${flagRead("__GWEN_CAMERA_REAL_CLOCK__")};`,
      `export const report = () => ({ STACK, FOLLOW, REAL });`,
    ].join("\n"),
  );
  writePackage("@gwenjs/core", {
    "scene.js": `export const defineScene = (name, setup, options) => ({ name, setup, options });\n`,
  });
  writePackage("@gwenjs/audio", {
    "index.js": [
      `export const playSound = (name, options) => ({ name, options });`,
      // The module names its own option: its own package is not read.
      `export const hitSound = () => playSound("hit", { followTimeScale: true });`,
      ``,
    ].join("\n"),
  });
  writePackage("@gwenjs/camera2d", {
    "index.js": `export const useCamera = (options) => options;\n`,
  });
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface Report {
  STACK: boolean;
  FOLLOW: boolean;
  REAL: boolean;
}

/** Builds `main.js` with the plugin and the module entries, and gives what the runtime reads. */
async function flagsOf(
  modules: readonly ModuleFeatureInput[],
  features: FeaturesOption = {},
): Promise<Report> {
  run += 1;
  const outDir = path.join(root, `dist-${run}`);
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [
      gwenFeaturesPlugin(
        () => features,
        undefined,
        () => modules,
      ),
    ],
    build: {
      outDir,
      minify: false,
      lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
    },
  });
  const loaded: unknown = await import(pathToFileURL(path.join(outDir, "out.js")).href);
  if (typeof loaded !== "object" || loaded === null || !("report" in loaded))
    throw new Error("no report");
  if (typeof loaded.report !== "function") throw new Error("report is not a function");
  const report: Report = loaded.report();
  return report;
}

const MAIN = `export { report } from "./engine/flags.js";\n`;
const AUDIO = `import { playSound } from "@gwenjs/audio";\n`;
const CAMERA = `import { useCamera } from "@gwenjs/camera2d";\n`;
const OVERLAY = `import { defineScene } from "@gwenjs/core/scene";\nexport const Pause = defineScene("Pause", () => {}, { overlay: "modal" });\n`;

describe("gwen:features — module rules in a build", { timeout: TIMEOUT }, () => {
  it("G7 a module flag follows its rule, own package turns nothing on", async () => {
    // The package of the module names the option itself: nothing turns on.
    write("main.js", `${MAIN}export { hitSound } from "@gwenjs/audio";\n`);
    expect((await flagsOf([AUDIO_FEATURE])).FOLLOW).toBe(false);
    write("main.js", `${MAIN}${AUDIO}export const hit = () => playSound("hit", { bus: "sfx" });\n`);
    expect((await flagsOf([AUDIO_FEATURE])).FOLLOW).toBe(false);
    write(
      "main.js",
      `${MAIN}${AUDIO}export const hit = () => playSound("hit", { followTimeScale: true });\n`,
    );
    expect((await flagsOf([AUDIO_FEATURE])).FOLLOW).toBe(true);
  });

  it("G7b a package in packages is not read, src is", async () => {
    const real = `export const clock = () => useCamera({ clock: "real" });\n`;
    // The camera's own core package: listed in `packages`.
    writePackage("@gwenjs/camera-core", {
      "index.js": `const useCamera = (options) => options;\n${real}`,
    });
    write("main.js", `${MAIN}export { clock } from "@gwenjs/camera-core";\n`);
    expect((await flagsOf([CAMERA_FEATURE])).REAL).toBe(false);
    // A package that only starts with a listed name is another package.
    writePackage("@gwenjs/camera-core-extra", {
      "index.js": `const useCamera = (options) => options;\n${real}`,
    });
    write("main.js", `${MAIN}export { clock } from "@gwenjs/camera-core-extra";\n`);
    expect((await flagsOf([CAMERA_FEATURE])).REAL).toBe(true);
    // The same call under src/.
    write("main.js", `${MAIN}${CAMERA}${real}`);
    expect((await flagsOf([CAMERA_FEATURE])).REAL).toBe(true);
  });

  it("G8 an overlay scene turns sceneStack on and cameraRealClock follows", async () => {
    write("main.js", MAIN);
    expect(await flagsOf([CAMERA_FEATURE])).toMatchObject({ STACK: false, REAL: false });
    write("main.js", `${MAIN}${OVERLAY}`);
    expect(await flagsOf([CAMERA_FEATURE])).toMatchObject({ STACK: true, REAL: true });
  });

  it("G6 a required module keeps sceneStack in a build with no use", async () => {
    write("main.js", MAIN);
    expect((await flagsOf([])).STACK).toBe(false);
    expect((await flagsOf([requiredFeature("sceneStack", "@acme/menus")])).STACK).toBe(true);
  });

  it("a negative number in a level lets the unused part leave the bundle", async () => {
    const levels: ModuleFeatureInput = {
      name: "levelEnemies",
      module: "@acme/levels",
      required: false,
      flag: "__ACME_LEVEL_ENEMIES__",
      uses: [{ call: "defineLevel", from: "@acme/levels", option: "enemies" }],
      with: [],
      packages: [],
    };
    writePackage("@acme/levels", {
      "index.js": [
        `export const defineLevel = (level) => {`,
        `  if (${flagRead("__ACME_LEVEL_ENEMIES__")}) level.brain = "ENEMY_CODE";`,
        `  return level;`,
        `};`,
        ``,
      ].join("\n"),
    });
    const bundleOf = async (level: string): Promise<string> => {
      write(
        "main.js",
        `${MAIN}import { defineLevel } from "@acme/levels";\nexport const cave = defineLevel(${level});\n`,
      );
      await flagsOf([levels]);
      return fs.readFileSync(path.join(root, `dist-${run}`, "out.js"), "utf8");
    };
    const block = `blocks: [{ x: -500, at: [-500, 279], w: 2 * 40 }]`;
    expect(await bundleOf(`{ ${block} }`)).not.toContain("ENEMY_CODE");
    expect(await bundleOf(`{ ${block}, enemies: [{ x: -20 }] }`)).toContain("ENEMY_CODE");
  });

  it("two modules each own their flag", async () => {
    const modules = [AUDIO_FEATURE, CAMERA_FEATURE];
    write(
      "main.js",
      `${MAIN}${AUDIO}export const hit = () => playSound("hit", { followTimeScale: true });\n`,
    );
    expect(await flagsOf(modules)).toMatchObject({ FOLLOW: true, REAL: false });
    write("main.js", `${MAIN}${CAMERA}export const real = () => useCamera({ clock: "real" });\n`);
    expect(await flagsOf(modules)).toMatchObject({ FOLLOW: false, REAL: true });
  });
});
