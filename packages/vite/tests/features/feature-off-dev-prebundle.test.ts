// gwen() — real dev server with the dependency optimizer: a pre-bundled chunk is package code.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { build, createServer } from "../isolated-server.js";

const FEATURES = { sceneNavigation: false };
const CODE = "VITE:FEATURE_OFF";
/** A module with a use of the scene navigator at line 2. */
const USE = `import { useScenes } from "@gwenjs/core/scene";\nexport const go = () => useScenes();\n`;

let root = "";
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};
/** A package with one entry, `index.js`, under `dir`. */
const writePackage = (dir: string, name: string, code: string): void => {
  write(
    `${dir}/package.json`,
    JSON.stringify({ name, version: "1.0.0", type: "module", exports: "./index.js" }),
  );
  write(`${dir}/index.js`, code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-feature-off-prebundle-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  write("gwen.config.ts", "export default { modules: [] };\n");
  write(
    "node_modules/@gwenjs/core/package.json",
    JSON.stringify({
      name: "@gwenjs/core",
      version: "1.0.0",
      type: "module",
      exports: { "./scene": "./scene.js" },
    }),
  );
  // Stands for core: its `useScenes` reads the navigator service, as the real one does.
  write(
    "node_modules/@gwenjs/core/scene.js",
    [
      `const context = () => globalThis.__gwenContext;`,
      `export const useScenes = () => context().inject("scenes");`,
      `export const label = "core";`,
      ``,
    ].join("\n"),
  );
  // Imports core and uses no feature: it gives the URL of the chunk.
  write("title.js", `export { label } from "@gwenjs/core/scene";\n`);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Pre-bundles `ids` and nothing else. */
function prebundle(...ids: string[]): Plugin {
  return {
    name: "test:prebundle",
    configResolved(config) {
      config.optimizeDeps.include = ids;
      for (const environment of Object.values(config.environments)) {
        environment.optimizeDeps.include = ids;
      }
    },
  };
}

/** Runs `check` on a dev server that pre-bundles `ids`, then closes it. */
async function withServer(
  ids: readonly string[],
  check: (server: ViteDevServer) => Promise<void>,
): Promise<void> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [...gwen({ features: FEATURES }), prebundle(...ids)],
    server: { host: "127.0.0.1", port: 0 },
  });
  try {
    await server.listen();
    await check(server);
  } finally {
    await server.close();
  }
}

/** The URL of the pre-bundled chunk that the module at `url` imports. */
async function chunkOf(server: ViteDevServer, url: string): Promise<string> {
  const served = await server.transformRequest(url);
  const chunk = /from "([^"]*\/deps\/[^"]*)"/.exec(served?.code ?? "")?.[1];
  expect(chunk).toBeDefined();
  return chunk ?? "";
}

/** The chunk of core is served: the game runs core's own code. */
async function expectCoreServed(server: ViteDevServer): Promise<void> {
  const chunk = await chunkOf(server, "/title.js");
  await expect(server.transformRequest(chunk)).resolves.toMatchObject({
    code: expect.stringContaining('inject("scenes")'),
  });
}

/** The error of a failed build of `main.js`, or `""` when it passed. */
async function buildFailure(): Promise<string> {
  try {
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: gwen({ features: FEATURES }),
      build: {
        outDir: path.join(root, "dist"),
        lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
      },
    });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe("gwen() — FEATURE_OFF with pre-bundled packages on the dev server", () => {
  it("refuses a game file using a false feature and serves the pre-bundled core", async () => {
    write("main.js", USE);
    await withServer(["@gwenjs/core/scene"], async (server) => {
      await expectCoreServed(server);
      await expect(server.transformRequest("/main.js")).rejects.toMatchObject({
        code: CODE,
        message: expect.stringContaining("main.js:2"),
      });
    });
  }, 60_000);

  it("refuses a linked plugin in dev beside the served pre-bundled core", async () => {
    writePackage("linked/fixture-plugin", "fixture-plugin", USE);
    fs.symlinkSync(
      path.join(root, "linked/fixture-plugin"),
      path.join(root, "node_modules/fixture-plugin"),
    );
    writePackage("node_modules/installed-plugin", "installed-plugin", USE);
    write("main.js", `export { go } from "fixture-plugin";\n`);
    await withServer(["@gwenjs/core/scene"], async (server) => {
      await expectCoreServed(server);
      // A linked package is served as source, outside the optimizer's folder.
      await expect(
        server.transformRequest("/linked/fixture-plugin/index.js"),
      ).rejects.toMatchObject({
        code: CODE,
        message: expect.stringContaining("linked/fixture-plugin/index.js:2"),
      });
      // An installed one the optimizer leaves alone, its use in a function: the line stays.
      await expect(
        server.transformRequest("/node_modules/installed-plugin/index.js"),
      ).rejects.toMatchObject({
        code: CODE,
        message: expect.stringContaining("node_modules/installed-plugin/index.js:2"),
      });
    });
  }, 60_000);

  it("serves a pre-bundled plugin in dev and fails its build", async () => {
    writePackage("node_modules/fixture-plugin", "fixture-plugin", USE);
    write("main.js", `export { go } from "fixture-plugin";\n`);
    await withServer(["@gwenjs/core/scene", "fixture-plugin"], async (server) => {
      const chunk = await chunkOf(server, "/main.js");
      await expect(server.transformRequest(chunk)).resolves.toMatchObject({
        code: expect.stringContaining("useScenes()"),
      });
      await expectCoreServed(server);
    });
    const failure = await buildFailure();
    expect(failure).toContain(CODE);
    expect(failure).toContain("node_modules/fixture-plugin/index.js:2");
  }, 60_000);
});
