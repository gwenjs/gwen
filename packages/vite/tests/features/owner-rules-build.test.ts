// gwen:features — real Vite builds. A package that declares rules for a feature does not turn that
// feature on through its own runtime code: only the game's uses count. Its other features still do.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { gwen } from "../../src/index.js";
import { build, createServer } from "../isolated-server.js";
import { KIT_MODULE_IMPORT } from "../kit-module-url.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

const CODE = "VITE:FEATURE_OFF";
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

/** The runtime of an assets package: it preloads, it navigates, and it exports `useAsset`. */
const DIST = [
  `import { onPreload, useScenes } from "@gwenjs/core/scene";`,
  `export const preload = () => onPreload(async () => {});`,
  `export const go = () => useScenes().push("Shop");`,
  `export const useAsset = (name) => name;`,
  ``,
].join("\n");
/** The same preload, with no navigation. */
const PRELOAD_ONLY = [
  `import { onPreload } from "@gwenjs/core/scene";`,
  `export const preload = () => onPreload(async () => {});`,
  ``,
].join("\n");

/** What `GwenApp.features.list()` gives for a module of the package `scene-assets`. */
const moduleFor = (feature: string, packages: readonly string[] = []): ModuleFeatureInput => ({
  name: feature,
  module: "scene-assets",
  required: false,
  uses: [{ import: "useAsset", from: "scene-assets", what: "`useAsset()`" }],
  with: [],
  packages,
});

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-owner-rules-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  // Stands for the engine: reads the flags the way the core dist does.
  write(
    "engine/flags.js",
    [
      `const PRELOAD = typeof __GWEN_SCENE_PRELOAD__ !== "undefined" ? __GWEN_SCENE_PRELOAD__ : true;`,
      `const HISTORY = typeof __GWEN_SCENE_HISTORY__ !== "undefined" ? __GWEN_SCENE_HISTORY__ : true;`,
      `export const report = () => ({ PRELOAD, HISTORY });`,
    ].join("\n"),
  );
  writePackage("@gwenjs/core", {
    "scene.js": [
      `export const onPreload = (load) => load;`,
      `export const useScenes = () => ({ push: () => 1, back: () => 1 });`,
      ``,
    ].join("\n"),
  });
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface Report {
  PRELOAD: boolean;
  HISTORY: boolean;
}

/** Builds `main.js` with the plugin and the module entries. */
async function buildMain(
  modules: readonly ModuleFeatureInput[],
  features: FeaturesOption = {},
): Promise<string> {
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
  return path.join(outDir, "out.js");
}

/** What the engine stand-in of the bundle reads. */
async function flagsOf(
  modules: readonly ModuleFeatureInput[],
  features: FeaturesOption = {},
): Promise<Report> {
  const loaded: unknown = await import(pathToFileURL(await buildMain(modules, features)).href);
  if (typeof loaded !== "object" || loaded === null || !("report" in loaded))
    throw new Error("no report");
  if (typeof loaded.report !== "function") throw new Error("report is not a function");
  const report: Report = loaded.report();
  return report;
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

const MAIN = `export { report } from "./engine/flags.js";\n`;
/** The game calls `useAsset` at line 3. */
const GAME_USES_ASSET = `${MAIN}import { useAsset } from "scene-assets";\nexport const hero = () => useAsset("hero.png");\n`;

describe(
  "gwen:features — a package does not turn on a feature it declares rules for",
  {
    timeout: TIMEOUT,
  },
  () => {
    it("a module with a rule for scenePreload leaves scenePreload off when only its own package calls onPreload", async () => {
      writePackage("scene-assets", { "index.js": DIST });
      write("main.js", `${MAIN}export { preload } from "scene-assets";\n`);
      expect((await flagsOf([moduleFor("scenePreload")])).PRELOAD).toBe(false);
    });

    it("a game useAsset turns scenePreload on and the one failure names the game file and line", async () => {
      writePackage("scene-assets", { "index.js": DIST });
      write("main.js", `${MAIN}export { preload } from "scene-assets";\n`);
      // No use by the game: off. The base reads the `onPreload()` of the package and says on.
      expect((await flagsOf([moduleFor("scenePreload")])).PRELOAD).toBe(false);
      write("main.js", `${GAME_USES_ASSET}export { preload } from "scene-assets";\n`);
      expect((await flagsOf([moduleFor("scenePreload")])).PRELOAD).toBe(true);
      const errors = await errorsOf(
        buildMain([moduleFor("scenePreload")], { scenePreload: false }),
      );
      expect(errors).toHaveLength(1);
      expect(codeOf(errors[0])).toBe(CODE);
      expect(messageOf(errors[0])).toMatch(/(^|\s)main\.js:\d+ /);
      expect(messageOf(errors[0])).not.toContain("node_modules");
    });

    it("the same package keeps its onPreload use under a module with a rule for sceneHistory only", async () => {
      writePackage("scene-assets", { "index.js": DIST });
      write("main.js", `${MAIN}export { preload } from "scene-assets";\n`);
      // The drop is per feature: the rule for scenePreload drops it, the one for sceneHistory does not.
      expect((await flagsOf([moduleFor("scenePreload")])).PRELOAD).toBe(false);
      expect((await flagsOf([moduleFor("sceneHistory")])).PRELOAD).toBe(true);
    });

    it("a rule for scenePreload drops its onPreload but keeps the sceneHistory use of the same package", async () => {
      writePackage("scene-assets", { "index.js": DIST });
      write("main.js", `${MAIN}export { preload, go } from "scene-assets";\n`);
      expect(await flagsOf([moduleFor("scenePreload")])).toEqual({ PRELOAD: false, HISTORY: true });
    });

    it("a package listed in packages is dropped and one that only starts with its name is not", async () => {
      const modules = [moduleFor("scenePreload", ["scene-assets-core"])];
      writePackage("scene-assets", { "index.js": `export const useAsset = (name) => name;\n` });
      writePackage("scene-assets-core", { "index.js": PRELOAD_ONLY });
      write("main.js", `${MAIN}export { preload } from "scene-assets-core";\n`);
      expect((await flagsOf(modules)).PRELOAD).toBe(false);
      writePackage("scene-assets-core-extra", { "index.js": PRELOAD_ONLY });
      write("main.js", `${MAIN}export { preload } from "scene-assets-core-extra";\n`);
      expect((await flagsOf(modules)).PRELOAD).toBe(true);
    });
  },
);

/** Pre-bundles the assets package for the dev server; the engine stays outside the chunk. */
function prebundleAssets(): Plugin {
  return {
    name: "test:prebundle-assets",
    configResolved(config) {
      config.optimizeDeps.include = ["scene-assets"];
      config.optimizeDeps.exclude = ["@gwenjs/core"];
      for (const environment of Object.values(config.environments)) {
        environment.optimizeDeps.include = ["scene-assets"];
        environment.optimizeDeps.exclude = ["@gwenjs/core"];
      }
    },
  };
}

describe("gwen() — the pre-bundled package of a module on the dev server", () => {
  it("a rule for scenePreload leaves the onPreload of the pre-bundled package out, as in a build", async () => {
    write(
      "gwen.config.ts",
      `import assets from "scene-assets/module";\nexport default { modules: [assets], features: { scenePreload: false } };\n`,
    );
    write(
      "node_modules/scene-assets/package.json",
      JSON.stringify({
        name: "scene-assets",
        version: "1.0.0",
        type: "module",
        exports: { ".": "./index.js", "./module": "./module.mjs" },
      }),
    );
    write("node_modules/scene-assets/index.js", DIST);
    write(
      "node_modules/scene-assets/module.mjs",
      `${KIT_MODULE_IMPORT}export default defineGwenModule({ meta: { name: "scene-assets" }, setup() {}, features: [{ name: "scenePreload", uses: [{ import: "useAsset", from: "scene-assets", what: "\`useAsset()\`" }] }] });\n`,
    );
    write(
      "node_modules/@gwenjs/core/package.json",
      JSON.stringify({
        name: "@gwenjs/core",
        version: "1.0.0",
        type: "module",
        exports: { "./scene": "./scene.js" },
      }),
    );
    write(
      "main.js",
      `import { preload } from "scene-assets";\nexport const run = () => preload();\n`,
    );
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen(), prebundleAssets()],
      server: { host: "127.0.0.1", port: 0 },
    });
    try {
      await server.listen();
      const page = await server.transformRequest("/main.js");
      const dependency = /from "([^"]*\/deps\/[^"]*)"/.exec(page?.code ?? "")?.[1];
      expect(dependency).toBeDefined();
      // The chunk of the package calls onPreload(): not a use of the feature its module has a rule for.
      await expect(server.transformRequest(dependency ?? "")).resolves.toMatchObject({
        code: expect.stringContaining("onPreload"),
      });
    } finally {
      await server.close();
    }
  }, 60_000);
});
