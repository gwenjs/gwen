// gwen:features — real Vite builds. The flags follow the module graph, node_modules included.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { build } from "../isolated-server.js";
import { gwenAutoImportsPlugin } from "../../src/plugins/auto-imports.js";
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
    "scene.js": [
      `export const defineScene = (name, setup) => ({ name, setup });`,
      `export const useScenes = () => ({ push: () => 1, back: () => 1 });`,
      ``,
    ].join("\n"),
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
  options: {
    readonly external?: string[];
    readonly others?: Plugin[];
    /** Receives the message of every log the build emits. */
    readonly logs?: string[];
  } = {},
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
      rollupOptions: {
        external: options.external ?? [],
        onLog(_level, log) {
          options.logs?.push(log.message);
        },
      },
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

  it("defineScene of any source or scope turns scenes on", async () => {
    // Names are followed by name, not by scope: a wrong guess can only turn a flag on.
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
    // A value never called is no use.
    expect(scenes).toEqual({
      local: true,
      otherPackage: true,
      importedNotCalled: false,
      shadowed: true,
    });
  });

  it("a module the scan cannot parse fails the build and clears the answer", async () => {
    const plugin = gwenFeaturesPlugin();
    write("lazy.js", USE);
    write("main.js", `${MAIN}export const load = () => import("./lazy.js");\n`);
    // A first build that works leaves an answer in the plugin: SCENES is true.
    expect((await flagsOf({}, plugin)).SCENES).toBe(true);
    expect(plugin.api?.flags().get("scenes")).toBe(true);
    // The second build reaches a module the scan cannot parse, while the engine module waits.
    write("main.js", `${MAIN}import "./broken.js";\n`);
    write(
      "broken.js",
      `import { defineScene } from "@gwenjs/core/scene";\nexport const Menu = defineScene(;\n`,
    );
    await expect(flagsOf({}, plugin)).rejects.toThrow("broken.js");
    expect(plugin.api?.flags().size).toBe(0);
  });

  it("a defineScene call with no import, filled in by the auto-import table, turns scenes on", async () => {
    write("scene.js", `export const Menu = defineScene("Menu", () => {});\n`);
    write("main.js", `${MAIN}export { Menu } from "./scene.js";\n`);
    const autoImports = [{ name: "defineScene", from: "@gwenjs/core/scene" }];
    const others = [gwenAutoImportsPlugin({ autoImports, dts: false })];
    const flags = await flagsOf({}, undefined, { others });
    expect([flags.SCENES, flags.STACK]).toEqual([true, false]);
  });

  it("a use behind the module that reads a flag turns its flag on", async () => {
    write("menu.js", USE);
    const cases: Readonly<Record<string, readonly [string, string]>> = {
      // main -> engine (reads the flags) -> menu
      behindEngine: [
        MAIN,
        `${fs.readFileSync(path.join(root, "engine/flags.js"), "utf8")}\nexport { Menu } from "../menu.js";\n`,
      ],
      // the entry reads a flag and imports menu itself
      entryReads: [
        `${MAIN}export const own = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;\nexport { Menu } from "./menu.js";\n`,
        fs.readFileSync(path.join(root, "engine/flags.js"), "utf8"),
      ],
    };
    const scenes: Record<string, boolean> = {};
    for (const [name, [main, engine]] of Object.entries(cases)) {
      write("main.js", main);
      write("engine/flags.js", engine);
      scenes[name] = (await flagsOf()).SCENES;
    }
    expect(scenes).toEqual({ behindEngine: true, entryReads: true });
  });

  it("a second entry that loads late is read before the first entry gets its flags", async () => {
    write("menu.js", USE);
    write("helper.js", `export const helper = 1;\n`);
    write(
      "a.js",
      `import "./helper.js";\nexport const scenes = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;\n`,
    );
    write("b.js", `export { Menu } from "./menu.js";\n`);
    // b.js is not loaded until helper.js, the only module a.js imports, is parsed.
    let parsedHelper = (): void => undefined;
    const helperParsed = new Promise<void>((resolve) => (parsedHelper = resolve));
    const late: Plugin = {
      name: "test:late-entry",
      moduleParsed(info) {
        if (info.id.endsWith("helper.js")) parsedHelper();
      },
      async load(id) {
        if (id.endsWith("b.js")) await helperParsed;
        return null;
      },
    };
    const outDir = path.join(root, "dist-late");
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [late, gwenFeaturesPlugin()],
      build: {
        outDir,
        minify: false,
        rollupOptions: {
          input: { a: path.join(root, "a.js"), b: path.join(root, "b.js") },
          preserveEntrySignatures: "strict",
          output: { entryFileNames: "[name].js" },
        },
      },
    });
    const loaded: unknown = await import(pathToFileURL(path.join(outDir, "a.js")).href);
    expect(loaded).toMatchObject({ scenes: true });
  });
});

const NAV = `import { useScenes } from "@gwenjs/core/scene";\n`;
/** A module the scan cannot read: the navigator leaves it in an array. */
const DOUBTFUL = `${NAV}export const all = () => [useScenes()];\n`;
/** A module with a sure `push`. */
const SURE = `${NAV}export const go = () => useScenes().push("Shop");\n`;

describe("gwen:features — doubts of the build", { timeout: TIMEOUT }, () => {
  it("G12 a returned navigator keeps sceneHistory and is listed by doubts()", async () => {
    write("nav.js", DOUBTFUL);
    write("main.js", `${MAIN}export { all } from "./nav.js";\n`);
    const plugin = gwenFeaturesPlugin();
    expect((await flagsOf({}, plugin)).HISTORY).toBe(true);
    expect(plugin.api?.doubts().map((use) => [use.feature, use.file, use.line])).toEqual([
      ["sceneHistory", "nav.js", 2],
    ]);
    // A second module with a sure `push`: the flag has a proof, it is no doubt.
    write("sure.js", SURE);
    write("main.js", `${MAIN}export { all } from "./nav.js";\nexport { go } from "./sure.js";\n`);
    expect((await flagsOf({}, plugin)).HISTORY).toBe(true);
    expect(plugin.api?.doubts()).toEqual([]);
  });

  it("G12b two doubting modules give one doubts() entry", async () => {
    write("a-nav.js", DOUBTFUL);
    write("b-nav.js", DOUBTFUL);
    write(
      "main.js",
      `${MAIN}export { all } from "./a-nav.js";\nexport { all as other } from "./b-nav.js";\n`,
    );
    const plugin = gwenFeaturesPlugin();
    expect((await flagsOf({}, plugin)).HISTORY).toBe(true);
    const doubts = plugin.api?.doubts() ?? [];
    expect(doubts.map((use) => [use.feature, use.line])).toEqual([["sceneHistory", 2]]);
    expect(["a-nav.js", "b-nav.js"]).toContain(doubts[0]?.file);
  });

  it("N1 one note per doubted flag at buildEnd", async () => {
    write("a-nav.js", DOUBTFUL);
    write("b-nav.js", DOUBTFUL);
    write(
      "main.js",
      `${MAIN}export { all } from "./a-nav.js";\nexport { all as other } from "./b-nav.js";\n`,
    );
    const logs: string[] = [];
    expect((await flagsOf({}, undefined, { logs })).HISTORY).toBe(true);
    const notes = logs.filter((message) => message.startsWith("[gwen:features]"));
    expect(notes).toHaveLength(1);
    const note = notes[0] ?? "";
    expect(note.startsWith(`[gwen:features] "sceneHistory" is in the build to stay safe: `)).toBe(
      true,
    );
    expect(note).toContain("-nav.js:2 may have ");
    expect(note.endsWith(". Set features.sceneHistory in gwen.config.ts to decide.")).toBe(true);
    // A flag with a sure use gets no note.
    write("sure.js", SURE);
    write("main.js", `${MAIN}export { go } from "./sure.js";\n`);
    const quiet: string[] = [];
    expect((await flagsOf({}, undefined, { logs: quiet })).HISTORY).toBe(true);
    expect(quiet.filter((message) => message.startsWith("[gwen:features]"))).toEqual([]);
  });
});
