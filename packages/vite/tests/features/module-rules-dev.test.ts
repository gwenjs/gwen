// gwen() — dev server with the dependency pre-bundle on. The pre-bundled code of a module is the
// code of its own package: its rules are not read there, as in a build.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { createServer } from "../isolated-server.js";

let root = "";
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-module-rules-dev-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "gwen.config.ts",
    `export default { modules: ["@acme/audio"], features: { audioTimeScale: false } };\n`,
  );
  write(
    "node_modules/@acme/audio/package.json",
    JSON.stringify({
      name: "@acme/audio",
      version: "1.0.0",
      type: "module",
      exports: { ".": "./index.js", "./module": "./module.mjs" },
    }),
  );
  // The package names its own option: that is not a use of the feature.
  write(
    "node_modules/@acme/audio/index.js",
    [
      `export const playSound = (name, options) => ({ name, options });`,
      `export const hit = () => playSound("hit", { followTimeScale: true });`,
      ``,
    ].join("\n"),
  );
  write(
    "node_modules/@acme/audio/module.mjs",
    `export default { meta: { name: "@acme/audio" }, setup() {}, features: [{ name: "audioTimeScale", flag: "__GWEN_AUDIO_TIMESCALE__", uses: [{ call: "playSound", from: "@acme/audio", argument: 1, option: "followTimeScale" }] }] };\n`,
  );
  write("main.js", `import { hit } from "@acme/audio";\nexport const run = () => hit();\n`);
  write(
    "own.js",
    `import { playSound } from "@acme/audio";\nexport const own = () => playSound("own", { followTimeScale: true });\n`,
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Pre-bundles the module package, and nothing else of the engine. */
function prebundleModule(): Plugin {
  return {
    name: "test:prebundle-module",
    configResolved(config) {
      config.optimizeDeps.include = ["@acme/audio"];
      for (const environment of Object.values(config.environments)) {
        environment.optimizeDeps.include = ["@acme/audio"];
      }
    },
  };
}

const failureOf = (run: Promise<unknown>): Promise<unknown> =>
  run.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("gwen() — module rules on the dev server", () => {
  it("the pre-bundled package of a module is not read for its own rules, src is", async () => {
    const server: ViteDevServer = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen(), prebundleModule()],
      server: { host: "127.0.0.1", port: 0 },
    });
    try {
      await server.listen();
      const page = await server.transformRequest("/main.js");
      const dependency = /from "([^"]*\/deps\/[^"]*)"/.exec(page?.code ?? "")?.[1];
      expect(dependency).toBeDefined();
      // The package of the module, as the optimizer wrote it: its own option is not a use.
      expect(await failureOf(server.transformRequest(dependency ?? ""))).toBeUndefined();
      // The same call in the project is a use of a feature the config turns off.
      const failure = await failureOf(server.transformRequest("/own.js"));
      expect(failure).toMatchObject({ code: "VITE:FEATURE_OFF" });
    } finally {
      await server.close();
    }
  }, 60_000);
});
