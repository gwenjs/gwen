/** A temporary game of fixture packages, a real dev server or build, and what the page does. */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer as listenOn } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { build, createLogger, createServer, preview } from "vite";
import { gwen } from "@gwenjs/vite";

const RUNS = fileURLToPath(new URL("../../.hmr-run", import.meta.url));
const FIXTURES = fileURLToPath(new URL("../fixtures", import.meta.url));
const WORKSPACE = fileURLToPath(new URL("../../..", import.meta.url));

export interface GamePackage {
  /** `tests/fixtures/provider-dev-<fixture>`, the package `fixture-provider-dev-<fixture>`. */
  readonly fixture:
    | "camera"
    | "linked"
    | "reader"
    | "renderer"
    | "sharer"
    | "state"
    | "visual"
    | "writer";
  /** The copy sits beside `node_modules` and a link names it, as a workspace package does. */
  readonly linked?: boolean;
  /** Its scripts move to `dist`, which its `exports` name. The repository ignores `dist`. */
  readonly built?: boolean;
  /** Workspace packages linked in its own `node_modules`, as pnpm nests a dependency. */
  readonly nested?: readonly string[];
}

export interface GameOptions {
  /** Installed in the game, their modules listed by its config in this order. */
  readonly packages: readonly GamePackage[];
  /** Workspace packages the game lists, beside `app`, `core` and `kit`. */
  readonly links?: readonly string[];
  /** Written last, by path from the root of the game. */
  readonly files?: Readonly<Record<string, string>>;
}

export interface Game {
  readonly root: string;
  remove(): void;
}

export interface Served {
  readonly url: string;
  /** Lines the server printed (the terminal). */
  readonly terminal: readonly string[];
  close(): Promise<void>;
}

/** Links the workspace packages `names` under `<folder>/node_modules/@gwenjs`. */
export function linkWorkspace(folder: string, names: readonly string[]): void {
  const scope = join(folder, "node_modules", "@gwenjs");
  mkdirSync(scope, { recursive: true });
  for (const name of names) symlinkSync(join(WORKSPACE, name), join(scope, name));
}

/** Moves the scripts of the package in `folder` to its `dist`, as its build would write them. */
export function buildPackage(folder: string): void {
  const scripts = readdirSync(folder).filter((file) => file.endsWith(".js"));
  mkdirSync(join(folder, "dist"));
  for (const file of scripts) renameSync(join(folder, file), join(folder, "dist", file));
}

function install(root: string, { fixture, linked, built, nested }: GamePackage): void {
  const name = `fixture-provider-dev-${fixture}`;
  const installed = join(root, "node_modules", name);
  const folder = linked === true ? join(root, "linked", name) : installed;
  cpSync(join(FIXTURES, `provider-dev-${fixture}`), folder, { recursive: true });
  if (linked === true) symlinkSync(folder, installed);
  if (built === true) buildPackage(folder);
  if (nested !== undefined) linkWorkspace(folder, nested);
}

/** A game under `packages/vite/.hmr-run`, inside the workspace so `fs.allow` holds. */
export function createGame({ packages, links = [], files = {} }: GameOptions): Game {
  mkdirSync(RUNS, { recursive: true });
  const root = mkdtempSync(join(RUNS, "provider-"));
  const remove = (): void => rmSync(root, { recursive: true, force: true });
  try {
    cpSync(join(FIXTURES, "provider-dev-app"), root, { recursive: true });
    const listed = ["app", "core", "kit", ...links];
    linkWorkspace(root, listed);
    for (const each of packages) install(root, each);
    const names = packages.map((each) => `fixture-provider-dev-${each.fixture}`);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        name: "provider-dev-game",
        private: true,
        type: "module",
        dependencies: Object.fromEntries(
          [...listed.map((name) => `@gwenjs/${name}`), ...names].map((name) => [name, "*"]),
        ),
      }),
    );
    writeFileSync(
      join(root, "gwen.config.ts"),
      [
        'import { defineConfig } from "@gwenjs/app";',
        ...names.map((name, index) => `import module${index} from "${name}/module";`),
        `export default defineConfig({ mainScene: "main", modules: [${names.map((_, index) => `module${index}`).join(", ")}] });`,
        "",
      ].join("\n"),
    );
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    return { root, remove };
  } catch (error) {
    remove();
    throw error;
  }
}

/**
 * One copy of the plain dependency `name` in `node_modules/.pnpm`, linked in the own `node_modules`
 * of each of `dependents` and nowhere else, as pnpm lays it out: the game cannot resolve it.
 */
export function storeDependency(root: string, name: string, dependents: readonly string[]): void {
  const stored = join(root, "node_modules", ".pnpm", `${name}@1.0.0`, "node_modules", name);
  mkdirSync(stored, { recursive: true });
  writeFileSync(
    join(stored, "package.json"),
    JSON.stringify({ name, version: "1.0.0", type: "module", exports: "./index.js" }),
  );
  writeFileSync(join(stored, "index.js"), "export const value = 1;\n");
  for (const dependent of dependents) {
    const folder = join(realpathSync(join(root, "node_modules", dependent)), "node_modules");
    mkdirSync(folder, { recursive: true });
    symlinkSync(stored, join(folder, name));
  }
}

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

/** A new folder under `packages/vite/.hmr-run`. */
export function createFolder(prefix: string): Game {
  mkdirSync(RUNS, { recursive: true });
  const root = mkdtempSync(join(RUNS, prefix));
  return { root, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/** A folder beside the games, as the cache of a monorepo sits outside the game. */
export const createCache = (): Game => createFolder("provider-cache-");

/**
 * The dev server of `root`, its cache in the game (a second call is warm) unless `cacheDir`.
 * `watching` is for a test that edits a file of the game.
 */
export async function serveDev(
  root: string,
  cacheDir = join(root, "node_modules", ".vite"),
  watching = false,
): Promise<Served> {
  const port = await freePort();
  const terminal: string[] = [];
  const customLogger = createLogger("info");
  for (const level of ["info", "warn", "error"] as const) {
    customLogger[level] = (message) => {
      terminal.push(message);
    };
  }
  const server = await createServer({
    root,
    configFile: false,
    customLogger,
    clearScreen: false,
    plugins: gwen(),
    cacheDir,
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      forwardConsole: false,
      // A watcher can report `gwen.config.ts` or a local module, written just before, and restart
      // the server while the page loads: no watcher for a test that edits nothing.
      watch: watching ? { ignored: ["**/gwen.config.ts", "**/src/modules/**"] } : null,
    },
  });
  try {
    await server.listen();
  } catch (error) {
    await server.close();
    throw error;
  }
  return { url: `http://127.0.0.1:${port}/`, terminal, close: () => server.close() };
}

/** A production build of `root`, served. `pages` are built beside its main one. */
export async function serveBuild(root: string, pages: readonly string[] = []): Promise<Served> {
  // A build needs a page. It is removed after it, so the dev server serves its own.
  const page = join(root, "index.html");
  writeFileSync(
    page,
    '<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>',
  );
  // Vite sets NODE_ENV for a build and for a preview: the next dev server of this process must not
  // inherit it.
  const mode = process.env["NODE_ENV"];
  const input = ["index.html", ...pages].map((name) => join(root, name));
  try {
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: gwen(),
      build: { rolldownOptions: { input } },
    });
    const port = await freePort();
    const server = await preview({
      root,
      configFile: false,
      logLevel: "silent",
      preview: { host: "127.0.0.1", port, strictPort: true },
    });
    return { url: `http://127.0.0.1:${port}/`, terminal: [], close: () => server.close() };
  } finally {
    rmSync(page);
    if (mode === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = mode;
  }
}

/** The path of every file the page asks for from now on, without its query. */
export function requestedPaths(page: Page): Set<string> {
  const paths = new Set<string>();
  page.on("request", (request) => paths.add(new URL(request.url()).pathname));
  return paths;
}

/** Every error the page reports from now on: in its console, or thrown. */
export function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" || text.includes("[GWEN] Fatal")) errors.push(text);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/** The ids the optimizer of the dev server has pre-bundled. */
export function prebundled(root: string): string[] {
  const file = join(root, "node_modules", ".vite", "deps", "_metadata.json");
  const metadata: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof metadata !== "object" || metadata === null || !("optimized" in metadata)) {
    throw new Error("no optimized list in _metadata.json");
  }
  return Object.keys(Object(metadata.optimized));
}

/** What a cold load must show. */
export interface ColdLoad {
  /** Ids the first optimizer run holds, alone or after `>`. */
  readonly ids: readonly string[];
  /** Run in the page: what its files wrote. */
  readonly read: () => unknown;
  readonly value: unknown;
}

/**
 * The page opens after the first optimizer run of `served`, the server of `root`: it loads once,
 * with no error and no refused request, and `ids` are in that run.
 */
export async function expectOneColdLoad(
  page: Page,
  root: string,
  served: Served,
  { ids, read, value }: ColdLoad,
): Promise<void> {
  const metadata = join(root, "node_modules", ".vite", "deps", "_metadata.json");
  await expect.poll(() => existsSync(metadata)).toBe(true);
  const first = prebundled(root);
  for (const id of ids) {
    expect
      .soft(
        first.filter((each) => each === id || each.endsWith(`> ${id}`)),
        `${id} is in the first run`,
      )
      .not.toEqual([]);
  }
  const errors = pageErrors(page);
  const refused: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) refused.push(`${response.status()} ${response.url()}`);
  });
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await page.goto(served.url);
  await expect.poll(() => page.evaluate(read)).toEqual(value);
  // A late run of the optimizer reloads the page after the plugin first ran.
  await page.waitForTimeout(3000);

  expect.soft(errors).toEqual([]);
  expect.soft(refused).toEqual([]);
  expect.soft(loads).toBe(1);
  expect(
    served.terminal.filter((line) =>
      /optimized dependencies changed|Failed to resolve dependency/.test(line),
    ),
  ).toEqual([]);
}
