/**
 * @file The `first-kit` fixture on disk, outside of the workspace: the kit built by its own script,
 * a game that lists it, and a stand-in for the renderer package of its optional slot. A game is
 * built by a production `vite build` and played on the real WASM.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { gwen } from "@gwenjs/vite";
import { createServer, createServerModuleRunner } from "vite";

export const FIXTURE = fileURLToPath(new URL("./fixtures/first-kit", import.meta.url));
export const MODULES = fileURLToPath(new URL("../node_modules", import.meta.url));

export function write(dir: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

const roots: string[] = [];

/** A new folder outside of the workspace, removed by `removeFolders`. */
export function folder(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-first-kit-")));
  roots.push(root);
  return root;
}

export function removeFolders(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

/** Link each `@gwenjs/<name>` of this package into the `node_modules` of `dir`. */
function link(dir: string, names: readonly string[]): void {
  mkdirSync(path.join(dir, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of names) {
    const target = realpathSync(path.join(MODULES, "@gwenjs", name));
    symlinkSync(target, path.join(dir, "node_modules", "@gwenjs", name), "dir");
  }
}

/** The package of the optional slot: no renderer package lives in this repository. */
export function writeRenderer(dir: string): void {
  const manifest = {
    name: "@gwenjs/renderer-html",
    version: "1.0.0",
    type: "module",
    exports: {
      "./module": { types: "./module.d.ts", import: "./module.js" },
      "./visual": "./visual.js",
      "./hud": "./hud.js",
    },
    peerDependencies: { "@gwenjs/kit": "^1.0.0-alpha.0" },
  };
  write(dir, "package.json", JSON.stringify(manifest));
  write(
    dir,
    "module.js",
    `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({
  meta: { name: "@gwenjs/renderer-html" },
  implements: { visual: "@gwenjs/renderer-html/visual", hud: "@gwenjs/renderer-html/hud" },
  setup() {},
});
`,
  );
  write(
    dir,
    "module.d.ts",
    `declare const renderer: import("@gwenjs/kit/module").GwenModuleFactory;
export default renderer;
`,
  );
  write(
    dir,
    "visual.js",
    `export const drawn = [];
export const useBox = (look) => (drawn.push(look), { set() {} });
export const useImage = useBox;
export const preloadImage = async () => {};
`,
  );
  write(
    dir,
    "hud.js",
    `export const texts = [];
export const useHudText = () => ({ set: (text) => texts.push(text) });
`,
  );
}

/**
 * A copy of the kit of the fixture, built by its own `build` script. With `barrel`, its root entry
 * is the one file of the fixture that exports everything.
 */
export function builtKit(barrel = false): string {
  const dir = path.join(folder(), "coins-kit");
  cpSync(path.join(FIXTURE, "kit"), dir, {
    recursive: true,
    filter: (file) => !["node_modules", "dist"].includes(path.basename(file)),
  });
  if (barrel) {
    cpSync(path.join(FIXTURE, "barrel", "all.ts"), path.join(dir, "src", "all.ts"));
    const manifest = readFileSync(path.join(dir, "package.json"), "utf8");
    write(dir, "package.json", manifest.replaceAll("./dist/index.", "./dist/all."));
  }
  link(dir, ["camera-core", "core", "kit", "physics2d", "schema"]);
  writeRenderer(path.join(dir, "node_modules", "@gwenjs", "renderer-html"));
  const env = { ...process.env, PATH: `${path.join(MODULES, ".bin")}:${process.env.PATH}` };
  execFileSync("pnpm", ["run", "build"], { cwd: dir, env, stdio: "pipe" });
  return dir;
}

/**
 * A copy of the game of the fixture that lists the built kit. With the renderer, the game and the kit
 * load one copy of it. Without, neither has it: a `load` of the slot would fail.
 */
export function linkedGame(kit: string, renderer: boolean): string {
  const dir = path.join(folder(), "game");
  cpSync(path.join(FIXTURE, "game"), dir, { recursive: true });
  link(dir, ["app", "core", "kit", "physics2d", "schema"]);
  symlinkSync(kit, path.join(dir, "node_modules", "coins-kit"), "dir");
  const slot = path.join("node_modules", "@gwenjs", "renderer-html");
  if (renderer) symlinkSync(path.join(kit, slot), path.join(dir, slot), "dir");
  else rmSync(path.join(kit, slot), { recursive: true, force: true });
  return dir;
}

export function hasFixture(file: string): boolean {
  return existsSync(path.join(FIXTURE, file));
}

/** Copy a folder of `fixtures/first-kit` over the game in `root`, or its `gwen.config.ts`. */
export function overlay(root: string, from: string): void {
  const to = from.endsWith(".ts") ? path.join(root, path.basename(from)) : root;
  cpSync(path.join(FIXTURE, from), to, { recursive: true });
}

/** The script a game runs to build for production. */
export const BUILD = `import { gwen } from "@gwenjs/vite";
import { build } from "vite";
const root = process.cwd();
await build({
  root,
  configFile: false,
  logLevel: "warn",
  mode: "production",
  plugins: gwen({ root }),
  build: { outDir: "dist", rollupOptions: { input: { index: \`\${root}/.gwen/index.html\` } } },
});
`;

export const PAGE = `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`;

/** A production `vite build` of the game in `root`, in its own Node process. */
export function buildGame(root: string): { status: number | null; output: string } {
  link(root, ["vite"]);
  symlinkSync(
    realpathSync(path.join(MODULES, "vite")),
    path.join(root, "node_modules/vite"),
    "dir",
  );
  write(root, "build.mjs", BUILD);
  write(root, ".gwen/index.html", PAGE);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_ENV"));
  const built = spawnSync(process.execPath, ["build.mjs"], { cwd: root, env, encoding: "utf8" });
  return { status: built.status, output: `${built.stdout}${built.stderr}` };
}

/** What a test drives, loaded as the game loads it: one copy of each package. */
const RUN = `export { useActor } from "@gwenjs/core/actor";
export { startScenes } from "@gwenjs/core/bootstrap";
export { createRealEngine } from "@gwenjs/core/testing";
export { drawn } from "#gwen/visual";
export { texts } from "#gwen/hud";
export { level } from "./scenes/level";
`;

/**
 * The game in `root` in its first frame: its modules, its plugins, the real WASM and its scene.
 * `exports` adds what the test reads. `closers` releases it all, last first.
 */
export async function playGame(root: string, exports: string, closers: (() => Promise<unknown>)[]) {
  write(root, "src/run.ts", RUN + exports);
  const app = new GwenApp();
  await app.setupModules(await resolveGwenConfig(root), { root });
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    plugins: gwen({ root }),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  closers.push(() => server.close());
  const runner = createServerModuleRunner(server.environments.ssr);
  closers.push(() => runner.close());
  const run = await runner.import("/src/run.ts");
  const handle = await run.createRealEngine({ variant: "physics2d", maxEntities: 64 });
  closers.push(() => handle.dispose());
  // The plugins the build declares for the game, installed in its order.
  for (const declared of app.pluginDeclarations) {
    if (declared.src !== "@gwenjs/physics2d" && declared.src !== "coins-kit") continue;
    const loaded = await runner.import(declared.src);
    await handle.engine.use(loaded[declared.export ?? "default"](declared.options));
  }
  await handle.advance(0, 1 / 60);
  await run.startScenes(
    handle.engine,
    (registry: { register(scene: unknown): void }) => registry.register(run.level),
    "level",
  );
  return { run, handle };
}
