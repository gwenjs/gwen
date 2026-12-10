import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { symlinkSync } from "node:fs";
import { createServer as listenOn } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { gwen } from "@gwenjs/vite";

const PLUGIN = "gwen-engine-entry-plugin";
/** A quoted `#gwen/<x>` specifier: the plugin's own comment may name `#gwen/` without importing it. */
const ENGINE_SPECIFIER = /["'`]#gwen\/\w/;
const RUNS = fileURLToPath(new URL("../../.hmr-run", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/engine-entry/", import.meta.url));
const CORE = fileURLToPath(new URL("../../../core", import.meta.url));

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = listenOn();
    probe.on("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (typeof address !== "object" || address === null) {
        probe.close(() => fail(new Error("free port probe returned no address")));
        return;
      }
      const port = address.port;
      probe.close(() => done(port));
    });
  });
}

interface Run {
  readonly url: string;
  readonly cacheDir: string;
  readonly server: ViteDevServer;
  close(): Promise<void>;
}

/**
 * A copy of the fixture under `packages/vite/.hmr-run` (inside the workspace, so `fs.allow` holds):
 * the plugin package is a plain copy in `node_modules`, `@gwenjs/core` is a link to the workspace.
 */
async function open(optimize: "include" | "exclude"): Promise<Run> {
  mkdirSync(RUNS, { recursive: true });
  const root = mkdtempSync(join(RUNS, "engine-entry-"));
  let server: ViteDevServer | undefined;
  try {
    cpSync(join(FIXTURE, "project"), root, { recursive: true });
    cpSync(join(FIXTURE, "plugin"), join(root, "node_modules", PLUGIN), { recursive: true });
    mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
    symlinkSync(CORE, join(root, "node_modules", "@gwenjs", "core"), "dir");
    const port = await freePort();
    const cacheDir = join(root, "node_modules", ".vite");
    server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      clearScreen: false,
      cacheDir,
      plugins: gwen(),
      optimizeDeps: { [optimize]: [PLUGIN] },
      server: { host: "127.0.0.1", port, strictPort: true, forwardConsole: false },
    });
    await server.listen();
    const started = server;
    return {
      url: `http://127.0.0.1:${port}/`,
      cacheDir,
      server: started,
      async close() {
        try {
          await started.close();
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    try {
      await server?.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    throw error;
  }
}

let run: Run | undefined;

test.afterEach(async () => {
  await run?.close();
  run = undefined;
});

/** Files of the optimizer output of the client environment. */
function depFiles(cacheDir: string): string[] {
  const dir = join(cacheDir, "deps");
  return existsSync(dir) ? readdirSync(dir) : [];
}

/** The text the dev server serves for `path`, read from the page. */
async function sourceOf(page: Page, path: string | undefined): Promise<string> {
  if (path === undefined) throw new Error("the page never requested the plugin file");
  return page.evaluate(async (url) => (await fetch(url)).text(), path);
}

test("client dev server runs the plugin system pre-bundled", async ({ page }) => {
  run = await open("include");
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await page.goto(run.url);
  await page.waitForFunction(() => Reflect.get(globalThis, "__engineEntry") !== undefined);
  expect(await page.evaluate(() => Reflect.get(globalThis, "__engineEntry"))).toEqual({
    counter: 3,
    same: true,
  });
  // The plugin is a chunk of the optimizer. The file keeps `#gwen/<x>` as an import: the dev server
  // rewrites it to the project's core chunk when it serves the chunk, so the page never sees it.
  const pluginChunks = depFiles(run.cacheDir).filter(
    (file) => file.startsWith(`${PLUGIN}.`) && file.endsWith(".js"),
  );
  expect(pluginChunks).toHaveLength(1);
  const served = requests.filter((path) =>
    path.startsWith(`/node_modules/.vite/deps/${PLUGIN}.js`),
  );
  expect(served).toHaveLength(1);
  const source = await sourceOf(page, served[0]);
  expect(ENGINE_SPECIFIER.test(source)).toBe(false);
  expect(source).toMatch(/\/deps\/@gwenjs_core_system\.js/);
  expect(requests.some((path) => path.startsWith(`/node_modules/${PLUGIN}/`))).toBe(false);
});

test("client dev server runs the plugin system excluded from pre-bundling", async ({ page }) => {
  run = await open("exclude");
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await page.goto(run.url);
  await page.waitForFunction(() => Reflect.get(globalThis, "__engineEntry") !== undefined);
  expect(await page.evaluate(() => Reflect.get(globalThis, "__engineEntry"))).toEqual({
    counter: 3,
    same: true,
  });
  expect(depFiles(run.cacheDir).some((file) => file.startsWith(PLUGIN))).toBe(false);
  const served = requests.filter((path) => path.startsWith(`/node_modules/${PLUGIN}/`));
  expect(served).toEqual([`/node_modules/${PLUGIN}/index.js`]);
  // The import is rewritten to the optimizer's core chunk, not left as `#gwen/system`.
  const source = await sourceOf(page, served[0]);
  expect(ENGINE_SPECIFIER.test(source)).toBe(false);
  expect(source).toMatch(/\/deps\/@gwenjs_core_system\.js/);
});
