// gwen:features — a real build on the features of a real GwenApp. A module whose `features` is a
// function declares a rule on `use()` when its option allows it: the flag is false without a
// `use()` in the game, true with one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "../isolated-server.js";
import { KIT_MODULE_IMPORT } from "../kit-module-url.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

const FLAG = "__GWEN_OPT_FEATURE__";
const REPORT = `export const report = () => typeof ${FLAG} !== "undefined" ? ${FLAG} : true;\n`;
let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-module-options-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "gwen.config.ts",
    `import opt from "@acme/opt/module";\nexport default { modules: [opt], localModulesDir: false };\n`,
  );
  write(
    "node_modules/@acme/opt/package.json",
    `{ "name": "@acme/opt", "type": "module", "exports": { ".": "./index.js", "./module": "./module.mjs" } }`,
  );
  write("node_modules/@acme/opt/index.js", `export const use = () => 1;\n`);
  write("node_modules/@acme/opt/module.mjs", OPT_MODULE_SOURCE);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** The module file: the rule on `use()` exists while the option `o` is not `false`. */
const OPT_MODULE_SOURCE = `${KIT_MODULE_IMPORT}export default defineGwenModule({
  meta: { name: "@acme/opt", configKey: "opt" },
  defaults: { o: true },
  features(options) {
    if (options["o"] === false) return [];
    return [{ name: "optFeature", flag: ${JSON.stringify(FLAG)}, uses: [{ import: "use", from: "@acme/opt" }] }];
  },
  setup() {},
});
`;

/** Builds `main.js` on the features of a `GwenApp` set up with the module. Gives the flag read. */
async function flagOf(main: string): Promise<unknown> {
  write("main.js", main);
  const app = new GwenApp();
  const config = await resolveGwenConfig(root);
  const failure: unknown = await app.setupModules(config, undefined, { root }).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(failure).toBeUndefined();
  const outDir = path.join(root, `dist-${(run += 1)}`);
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
  if (typeof loaded !== "object" || loaded === null || !("report" in loaded)) return undefined;
  return typeof loaded.report === "function" ? loaded.report() : undefined;
}

describe("gwen:features — module options in a build", { timeout: 15_000 }, () => {
  it("rule on option sets flag only with a use", async () => {
    expect(await flagOf(REPORT)).toBe(false);
    expect(await flagOf(`export { use } from "@acme/opt";\n${REPORT}`)).toBe(true);
  });
});
