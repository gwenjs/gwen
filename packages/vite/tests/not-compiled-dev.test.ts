/**
 * The dev server says, once per start and per package, that an installed package is not compiled.
 * The optimizer pre-bundles those packages on a cold start, and reads none on a warm one.
 */

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer } from "./isolated-server.js";
import { removeTemps } from "./library-support.js";
import {
  capture,
  game,
  imports,
  installed,
  MANY,
  quietPackages,
  RAW,
  type Files,
  type Log,
} from "./not-compiled-support.js";

const SERVES = { timeout: 120_000 };

let server: ViteDevServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
  removeTemps();
});

/** A game whose main scene imports `names`, and a server module that imports them too. */
function devGame(names: readonly string[], files: Files, links: Files = {}): string {
  const scene = `import { defineScene } from "@gwenjs/core/scene";
${imports(names)}
export const main = defineScene("main", () => {});
`;
  return game({ "src/scenes/main.ts": scene, "src/server.ts": imports(names), ...files }, links);
}

/** `raw-kit` holds 300 systems. `child-kit` is raw, and only `parent-kit` uses it. */
const KITS: Files = {
  ...installed("raw-kit", MANY),
  ...installed("parent-kit", { "index.js": `export * from "child-kit";\n` }),
  ...installed("child-kit", RAW, "node_modules/parent-kit/node_modules/child-kit"),
};

const metadataOf = (root: string): string => join(root, "node_modules/.vite/deps/_metadata.json");

async function start(root: string, log: Log): Promise<ViteDevServer> {
  server = await createServer({
    root,
    configFile: false,
    customLogger: log.customLogger,
    clearScreen: false,
    cacheDir: join(root, "node_modules", ".vite"),
    plugins: [gwen()],
    ssr: { noExternal: ["raw-kit", "linked-kit"] },
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  return server;
}

/** The page, once the optimizer has committed its first run, then the server side. */
async function load(running: ViteDevServer, root: string): Promise<void> {
  await running.environments.client.depsOptimizer?.scanProcessing;
  await expect.poll(() => existsSync(metadataOf(root)), { timeout: 60_000 }).toBe(true);
  await running.transformRequest("/@gwenjs/gwen-entry");
  await running.transformRequest("/src/scenes/main.ts");
  await running.ssrLoadModule("/src/server.ts");
}

const optimized = (running: ViteDevServer): string[] =>
  Object.keys(running.environments.client.depsOptimizer?.metadata.optimized ?? {});

describe("a package that is not compiled, in dev", () => {
  it("a cold start says one line per raw kit", SERVES, async () => {
    const root = devGame(["raw-kit", "parent-kit"], KITS);
    const log = capture();

    const running = await start(root, log);
    await load(running, root);

    expect(optimized(running)).toEqual(expect.arrayContaining(["raw-kit", "parent-kit"]));
    expect(log.packages()).toEqual(["child-kit", "raw-kit"]);
  });

  it("a cold start names only the raw control", SERVES, async () => {
    const quiet = await quietPackages();
    const root = devGame(
      [...quiet.names, "raw-control"],
      { ...quiet.files, ...installed("raw-control", RAW) },
      quiet.links,
    );
    const log = capture();

    const running = await start(root, log);
    await load(running, root);
    // A linked package is not pre-bundled: the page asks for its own file.
    const linked = join(root, "linked/linked-kit/index.js");
    expect(await running.transformRequest(`/@fs${linked}`)).not.toBeNull();

    const bundled = quiet.names.filter((name) => name !== "linked-kit");
    expect(optimized(running)).toEqual(expect.arrayContaining([...bundled, "raw-control"]));
    expect(log.packages()).toEqual(["raw-control"]);
  });

  it("a warm start says the line again", SERVES, async () => {
    const quiet = await quietPackages();
    const root = devGame(
      ["raw-kit", "parent-kit", ...quiet.names],
      { ...KITS, ...quiet.files },
      quiet.links,
    );
    const cold = capture();
    let running = await start(root, cold);
    await load(running, root);
    await running.close();
    expect(cold.packages()).toEqual(["child-kit", "raw-kit"]);
    const first = statSync(metadataOf(root)).mtimeMs;

    const warm = capture();
    running = await start(root, warm);
    await load(running, root);
    expect(warm.packages()).toEqual(["child-kit", "raw-kit"]);

    await running.restart();
    await load(running, root);
    expect(warm.packages()).toEqual(["child-kit", "child-kit", "raw-kit", "raw-kit"]);
    expect(statSync(metadataOf(root)).mtimeMs).toBe(first);
  });
});
