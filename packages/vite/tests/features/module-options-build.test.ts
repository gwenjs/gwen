// gwen:features — real Vite builds on the features of a real GwenApp. A module whose `features` is
// a function of its options declares a rule on `use()` when the option allows it: the flag is false
// without a `use()` in the game, true with one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import type { GwenModule } from "@gwenjs/kit/module";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "../isolated-server.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

/** A build that never ends is a failure: every test here gets this long. */
const TIMEOUT = 15_000;
const FLAG = "__GWEN_OPT_FEATURE__";

let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-module-options-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  // Stands for the runtime of the module: reads its flag.
  write(
    "engine/flags.js",
    [
      `const OPT = typeof ${FLAG} !== "undefined" ? ${FLAG} : true;`,
      `export const report = () => ({ OPT });`,
    ].join("\n"),
  );
  write("node_modules/@acme/opt/package.json", `{ "name": "@acme/opt", "type": "module" }`);
  write("node_modules/@acme/opt/index.js", `export const use = () => 1;\n`);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** The module: its rule on `use()` exists only while the option `o` is not `false`. */
const OPT_MODULE: GwenModule = {
  meta: { name: "@acme/opt", configKey: "opt" },
  defaults: { o: true },
  features(options) {
    if (options["o"] === false) return [];
    return [{ name: "optFeature", flag: FLAG, uses: [{ import: "use", from: "@acme/opt" }] }];
  },
  setup() {},
};

/** Sets up a `GwenApp` with the module, builds `main.js`, gives the flag the runtime reads. */
async function flagOf(section: string): Promise<boolean> {
  run += 1;
  write(
    "gwen.config.ts",
    `export default { modules: ["@acme/opt"], localModulesDir: false, ${section} };\n`,
  );
  const app = new GwenApp();
  const config = await resolveGwenConfig(root);
  const failure: unknown = await app
    .setupModules(config, async () => OPT_MODULE, { root })
    .then(
      () => undefined,
      (error: unknown) => error,
    );
  expect(failure).toBeUndefined();
  const outDir = path.join(root, `dist-${run}`);
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [
      gwenFeaturesPlugin(
        () => ({}),
        undefined,
        () => app.features.list(),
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
  const report: { OPT: boolean } = loaded.report();
  return report.OPT;
}

const MAIN = `export { report } from "./engine/flags.js";\n`;

describe("gwen:features — module options in a build", { timeout: TIMEOUT }, () => {
  it("rule on option sets flag only with a use", async () => {
    write("main.js", MAIN);
    expect(await flagOf("opt: { o: true }")).toBe(false);
    write("main.js", `${MAIN}export { use } from "@acme/opt";\n`);
    expect(await flagOf("opt: { o: true }")).toBe(true);
    // The option is false: the module declares no rule, the use turns nothing on.
    expect(await flagOf("opt: { o: false }")).toBe(false);
  });
});
