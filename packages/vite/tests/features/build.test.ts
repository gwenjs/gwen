// gwen:features — real Vite builds. The flags follow the module graph, node_modules included.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Plugin } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "../isolated-server.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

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

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-features-build-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  // Stands for the engine: a module that reads the flags the way the core dist does.
  write(
    "engine/flags.js",
    [
      `const SCENES = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;`,
      `const STACK = typeof __GWEN_SCENE_STACK__ !== "undefined" ? __GWEN_SCENE_STACK__ : true;`,
      `const HISTORY = typeof __GWEN_SCENE_HISTORY__ !== "undefined" ? __GWEN_SCENE_HISTORY__ : true;`,
      `const HOLD = typeof __GWEN_SIM_HOLD__ !== "undefined" ? __GWEN_SIM_HOLD__ : true;`,
      `const HIDDEN = typeof __GWEN_HIDDEN_HOLD__ !== "undefined" ? __GWEN_HIDDEN_HOLD__ : true;`,
      `export const report = () => ({ SCENES, STACK, HISTORY, HOLD, HIDDEN, text: "__GWEN_SCENE_STACK__" });`,
    ].join("\n"),
  );
  // Stands for the scene entry of the engine: the module a game imports `defineScene` from.
  writePackage("@gwenjs/core", {
    "scene.js": `export const defineScene = (name, setup) => ({ name, setup });\n`,
  });
  // Another package that also exports a `defineScene`.
  writePackage("other-scenes", {
    "index.js": `export const defineScene = (name, setup) => ({ name, setup });\n`,
  });
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface Report {
  SCENES: boolean;
  STACK: boolean;
  HISTORY: boolean;
  HOLD: boolean;
  HIDDEN: boolean;
  text: string;
}

/** Builds `main.js` with the plugin, loads the bundle, and gives what the engine stand-in reads. */
async function flagsOf(
  features: FeaturesOption = {},
  plugin = gwenFeaturesPlugin(() => features),
  options: { readonly external?: string[]; readonly others?: Plugin[] } = {},
): Promise<Report> {
  run += 1;
  const outDir = path.join(root, `dist-${run}`);
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [plugin, ...(options.others ?? [])],
    build: {
      outDir,
      minify: false,
      lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
      rollupOptions: { external: options.external ?? [] },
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
const USE = `import { defineScene } from "@gwenjs/core/scene";\nexport const Menu = defineScene("Menu", () => {});\n`;

describe("gwen:features — the build follows the module graph", { timeout: TIMEOUT }, () => {
  it("G1 no use anywhere: the scanned flags are off, the defaults are on, a string is left alone", async () => {
    write("main.js", MAIN);
    expect(await flagsOf()).toEqual({
      SCENES: false,
      STACK: false,
      HISTORY: false,
      HOLD: true,
      HIDDEN: true,
      text: "__GWEN_SCENE_STACK__",
    });
  });

  it("G2 a use in a node_modules package turns its flag on, and only that one", async () => {
    writePackage("menus", { "index.js": USE });
    write("main.js", `${MAIN}export { Menu } from "menus";\n`);
    const flags = await flagsOf();
    expect([flags.SCENES, flags.STACK]).toEqual([true, false]);
  });

  it("an aliased defineScene import, called, turns scenes on", async () => {
    write(
      "scene.js",
      `import { defineScene as ds } from "@gwenjs/core/scene";\nexport const Menu = ds("Menu", () => {});\n`,
    );
    write("main.js", `${MAIN}export { Menu } from "./scene.js";\n`);
    const flags = await flagsOf();
    expect([flags.SCENES, flags.STACK]).toEqual([true, false]);
  });

  it("G3 a use reached only through a dynamic import turns its flag on", async () => {
    write("lazy.js", USE);
    write("main.js", `${MAIN}export const load = () => import("./lazy.js");\n`);
    const flags = await flagsOf();
    expect([flags.SCENES, flags.STACK]).toEqual([true, false]);
  });

  it("G4 a file under src/ that the build does not bundle turns nothing on", async () => {
    write("src/unused.js", USE);
    write("main.js", MAIN);
    expect((await flagsOf()).SCENES).toBe(false);
  });

  it("G9 config values win over the scan: true with no use, and the hidden-tab hold off", async () => {
    write("main.js", MAIN);
    const flags = await flagsOf({ sceneHistory: true, hiddenHold: false });
    expect([flags.HISTORY, flags.HIDDEN]).toEqual([true, false]);
  });

  it("G11 the same plugin builds twice: the second build has its own answer", async () => {
    const plugin = gwenFeaturesPlugin();
    write("lazy.js", USE);
    write("main.js", `${MAIN}export const load = () => import("./lazy.js");\n`);
    expect((await flagsOf({}, plugin)).SCENES).toBe(true);
    expect(plugin.api?.flags().get("scenes")).toBe(true);
    write("main.js", MAIN);
    expect((await flagsOf({}, plugin)).SCENES).toBe(false);
    expect(plugin.api?.flags().get("scenes")).toBe(false);
  });

  it("R41 an external import is not waited for: the build ends and flags() is filled", async () => {
    writePackage("ext-lib", { "index.js": `export const value = 1;\n` });
    write("main.js", `${MAIN}import "ext-lib";\n`);
    const plugin = gwenFeaturesPlugin();
    expect((await flagsOf({}, plugin, { external: ["ext-lib"] })).SCENES).toBe(false);
    expect(plugin.api?.flags().get("scenes")).toBe(false);
  });

  it("a defineScene not imported from @gwenjs/core/scene turns nothing on", async () => {
    const cases: Readonly<Record<string, string>> = {
      local: `const defineScene = (name) => name;\nexport const Menu = defineScene("Menu");\n`,
      otherPackage: `import { defineScene } from "other-scenes";\nexport const Menu = defineScene("Menu", () => {});\n`,
      importedNotCalled: `import { defineScene } from "@gwenjs/core/scene";\nexport const Menu = { defineScene };\n`,
      shadowed: `import { defineScene } from "@gwenjs/core/scene";\nexport const Menu = ((defineScene) => defineScene("Menu"))((name) => name);\n`,
    };
    const scenes: Record<string, boolean> = {};
    for (const [name, code] of Object.entries(cases)) {
      write("scene.js", code);
      write("main.js", `${MAIN}export { Menu } from "./scene.js";\n`);
      scenes[name] = (await flagsOf()).SCENES;
    }
    expect(scenes).toEqual({
      local: false,
      otherPackage: false,
      importedNotCalled: false,
      shadowed: false,
    });
  });

  it("a build that fails in another plugin lets the waiting modules go", async () => {
    const plugin = gwenFeaturesPlugin();
    write("lazy.js", USE);
    write("main.js", `${MAIN}export const load = () => import("./lazy.js");\n`);
    // A first build that works leaves an answer in the plugin: SCENES is true.
    expect((await flagsOf({}, plugin)).SCENES).toBe(true);
    expect(plugin.api?.flags().get("scenes")).toBe(true);
    // The second build fails in another plugin while the engine module waits for the scan.
    write("main.js", `${MAIN}import "./mid.js";\n`);
    write("mid.js", `import "./boom.js";\n`);
    write("boom.js", `export const boom = 1;\n`);
    const boom: Plugin = {
      name: "test:boom",
      transform(_code, id) {
        if (id.endsWith("boom.js")) throw new Error("boom in another plugin");
        return null;
      },
    };
    await expect(flagsOf({}, plugin, { others: [boom] })).rejects.toThrow("boom in another plugin");
    expect(plugin.api?.flags().size).toBe(0);
  });
});
