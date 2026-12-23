// gwen:features — real Vite builds. A doubtful use of a feature fixed `false` gives one warning.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { build } from "../isolated-server.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

/** A build that never ends is a failure: every test here gets this long. */
const TIMEOUT = 15_000;
const OFF: FeaturesOption = { sceneHistory: false };

/** The navigator leaves the module in an array: the scan cannot read it. Line 2. */
const DOUBTFUL = `import { useScenes } from "@gwenjs/core/scene";\nexport const all = () => [useScenes()];\n`;
const MAIN = `export { all } from "./nav.js";\n`;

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
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-off-doubt-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  writePackage("@gwenjs/core", {
    "scene.js": `export const useScenes = () => ({ push: () => 1, back: () => 1 });\n`,
  });
  write("nav.js", DOUBTFUL);
  write("main.js", MAIN);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Builds `main.js`. Gives the warnings of `gwen:features` and the message of a failed build. */
async function buildMain(
  features: FeaturesOption,
  options: {
    readonly modules?: readonly ModuleFeatureInput[];
    readonly others?: Plugin[];
  } = {},
): Promise<{ warnings: string[]; failure: string }> {
  const warnings: string[] = [];
  const failure = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [
      gwenFeaturesPlugin(
        () => features,
        undefined,
        () => options.modules,
      ),
      ...(options.others ?? []),
    ],
    build: {
      outDir: path.join(root, `dist-${(run += 1)}`),
      minify: false,
      lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
      rollupOptions: {
        onLog(level, log) {
          if (level === "warn" && log.message.startsWith("[gwen:features]"))
            warnings.push(log.message);
        },
      },
    },
  }).then(
    () => "",
    (error: unknown) => String(error),
  );
  return { warnings, failure };
}

describe("gwen:features — a doubt under false", { timeout: TIMEOUT }, () => {
  it("warns for a sceneHistory navigator", async () => {
    const { warnings, failure } = await buildMain(OFF);
    expect(failure).toBe("");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`[gwen:features] "sceneHistory" is false`);
    expect(warnings[0]).toContain("At nav.js:2: the scene navigator leaves the code");
    expect(warnings[0]).toContain("The code of the feature is left out of the build.");
    expect(warnings[0]).toContain("set `features.sceneHistory` to true in `gwen.config.ts`.");
  });

  it("names the module", async () => {
    const off: ModuleFeatureInput = {
      name: "sceneHistory",
      module: "no-history",
      required: false,
      off: true,
      uses: [],
      with: [],
      packages: [],
    };
    const { warnings, failure } = await buildMain({}, { modules: [off] });
    expect(failure).toBe("");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(
      `Change the module option that turns "sceneHistory" off in "no-history"`,
    );
    expect(warnings[0]).not.toContain("gwen.config.ts");
  });

  it("names the module for a prefab init", async () => {
    writePackage("@gwenjs/core", {
      "actor.js": `export const definePrefab = (components, options) => [components, options];\n`,
    });
    write(
      "prefab.js",
      `import { definePrefab } from "@gwenjs/core/actor";\nconst options = { init: () => 1 };\nexport const all = definePrefab([], options);\n`,
    );
    write("main.js", `export { all } from "./prefab.js";\n`);
    const off: ModuleFeatureInput = {
      name: "prefabInit",
      module: "no-init",
      required: false,
      off: true,
      uses: [],
      with: [],
      packages: [],
    };
    const { warnings, failure } = await buildMain({}, { modules: [off] });
    expect(failure).toBe("");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("At prefab.js:3: a prefab `init` (engine)");
    // `init` written in the call fails with `VITE:FEATURE_OFF`: it is no way out here.
    expect(warnings[0]).toContain(
      `Change the module option that turns "prefabInit" off in "no-init", or remove this use.`,
    );
  });

  it("skips engine doubts only", async () => {
    writePackage("@gwenjs/kit", { "index.js": DOUBTFUL });
    write("main.js", `export { all } from "@gwenjs/kit";\n`);
    expect(await buildMain(OFF)).toEqual({ warnings: [], failure: "" });
    // The same build with a doubt of the game too: the warning is about the game only.
    write(
      "main.js",
      `export { all } from "@gwenjs/kit";\nexport { all as own } from "./nav.js";\n`,
    );
    const { warnings } = await buildMain(OFF);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("At nav.js:2: ");
  });

  it("silent on a failed build", async () => {
    // Fails once `nav.js` is read, so the doubt is already recorded.
    const failing: Plugin = {
      name: "test:fail-after-nav",
      moduleParsed(info) {
        if (info.id.endsWith("nav.js")) this.error("boom");
      },
    };
    const failed = await buildMain(OFF, { others: [failing] });
    expect(failed.failure).toContain("boom");
    expect(failed.warnings).toEqual([]);
    expect((await buildMain(OFF)).warnings).toHaveLength(1);
  });

  it("no line for a virtual module", async () => {
    const virtual: Plugin = {
      name: "test:virtual-nav",
      resolveId: (id) => (id === "virtual:nav.js" ? "\0virtual:nav.js" : null),
      load: (id) => (id === "\0virtual:nav.js" ? DOUBTFUL : null),
    };
    write("main.js", `export { all } from "virtual:nav.js";\n`);
    const { warnings, failure } = await buildMain(OFF, { others: [virtual] });
    expect(failure).toBe("");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("virtual:nav.js: the scene navigator leaves the code");
    expect(warnings[0]).not.toMatch(/virtual:nav\.js:\d/);
  });
});
