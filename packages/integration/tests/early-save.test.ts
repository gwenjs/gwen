/**
 * @file A file the dev server read, saved before its watcher holds it, is told once (#2309): a real
 * dev server, the public `gwen()`, real saves. Needs `pnpm build:ts`. A held `stat` makes the hole.
 */
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gwen } from "@gwenjs/vite";
import { createServer, type Plugin, type ServerOptions, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";

/** The disk the watcher of vite reads: loaded before vite. */
const disk = await vi.hoisted(() => import("./first-scan-disk.js"));

/** The `@gwenjs` packages this suite depends on. */
const LINKED = fileURLToPath(new URL("../node_modules/@gwenjs", import.meta.url));

/** A watcher that reads the disk as on Linux, on every system: no fsevents, no polling. */
const NODE_FS = { useFsEvents: false, usePolling: false };

/** A file that no list of GWEN follows: the control of the tests that expect silence. */
const CONTROL = "src/control.ts";

const roots: string[] = [];
const servers: ViteDevServer[] = [];
const restores: Array<() => void> = [];
afterEach(async () => {
  for (const restore of restores.splice(0).reverse()) restore();
  for (const server of servers.splice(0)) await server.close();
  disk.release();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

const version = (name: string): string => `export const value = "${name}";\n`;

/** A game folder with the `@gwenjs` packages and `files`, each with the text of `v1`. */
function game(files: readonly string[], config = "modules: []"): string {
  const root = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-early-"))), "game");
  roots.push(path.dirname(root));
  write(root, "package.json", JSON.stringify({ name: "early-game", type: "module" }));
  write(root, "gwen.config.ts", `export default { ${config} };\n`);
  for (const name of readdirSync(LINKED)) {
    const at = path.join(root, "node_modules", "@gwenjs", name);
    mkdirSync(path.dirname(at), { recursive: true });
    symlinkSync(realpathSync(path.join(LINKED, name)), at, "dir");
  }
  for (const file of files) write(root, file, version("v1"));
  return root;
}

/** The watcher gets no `stat` of `src` nor of what leads to it, until `disk.release`. */
function holdSource(root: string): void {
  const src = path.join(root, "src");
  disk.hold((file) => file === root || file === src || file.startsWith(src + path.sep));
}

/** The watcher gets no `stat` of these files, until `disk.release`. */
function holdFiles(root: string, ...files: readonly string[]): void {
  const held = new Set(files.map((file) => path.join(root, file)));
  disk.hold((file) => held.has(file));
}

async function serve(
  root: string,
  watch: ServerOptions["watch"] = NODE_FS,
  more: Plugin[] = [],
): Promise<ViteDevServer> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    cacheDir: path.join(root, ".vite"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch },
    plugins: [
      gwen({ root }),
      ...more,
      {
        name: "test:no-prebundle",
        configResolved(config) {
          config.optimizeDeps.include = [];
          for (const environment of Object.values(config.environments)) {
            environment.optimizeDeps.include = [];
          }
        },
      },
    ],
  });
  servers.push(server);
  return server;
}

/** The code the server answers for `file`. */
async function served(server: ViteDevServer, file: string): Promise<string> {
  return (await server.environments.client.transformRequest(`/${file}`))?.code ?? "";
}

/** The page asks for each file: the server reads it. */
async function read(server: ViteDevServer, ...files: readonly string[]): Promise<void> {
  for (const file of files) await served(server, file);
}

/** Every event of a file of `src` from now, as `<name> <file>`, the file from the root. */
function events(server: ViteDevServer): string[] {
  const told: string[] = [];
  const { root } = server.config;
  for (const name of ["change", "unlink"] as const) {
    server.watcher.on(name, (file: string) => {
      const shown = path.relative(root, file).split(path.sep).join("/");
      // Not `.gwen/types`, which the server writes itself.
      if (shown.startsWith("src/")) told.push(`${name} ${shown}`);
    });
  }
  return told;
}

/** `told` holds these events soon, in any order, and still these 500 ms later. */
async function toldOnce(told: readonly string[], ...expected: readonly string[]): Promise<void> {
  const sorted = [...expected].sort();
  await vi.waitFor(() => expect([...told].sort()).toEqual(sorted), {
    timeout: 3_000,
    interval: 20,
  });
  await pause(500);
  expect([...told].sort()).toEqual(sorted);
}

/** The server answers the text of `name` soon. */
async function answers(server: ViteDevServer, file: string, name: string): Promise<void> {
  await vi.waitFor(async () => expect(await served(server, file)).toContain(`"${name}"`), {
    timeout: 3_000,
    interval: 50,
  });
}

/** The sync reads of `file`, or of what is in it, from now. */
function readsOf(file: string): { all: number } {
  const count = { all: 0 };
  restores.push(
    disk.countReads(file, (call) => {
      if (call === "statSync") count.all += 1;
    }),
  );
  return count;
}

/** Waits for the end of the looks: 300 ms without a `stat` of `count`. */
async function ended(count: { all: number }): Promise<void> {
  await vi.waitFor(
    async () => {
      const before = count.all;
      await pause(300);
      expect(count.all).toBe(before);
    },
    { timeout: 6_000 },
  );
}

/** Saves `file` five times a second until the test ends. */
function rewrite(root: string, file: string): void {
  let turn = 0;
  const timer = setInterval(() => write(root, file, version(`r${(turn += 1)}`)), 200);
  restores.push(() => clearInterval(timer));
}

/** Waits, with no timer of its own, until the watcher holds `file`. */
async function holds(server: ViteDevServer, root: string, file: string): Promise<void> {
  const full = path.join(root, file);
  const [folder, name] = [path.dirname(full), path.basename(full)];
  const limit = Date.now() + 5_000;
  while (server.watcher.getWatched()[folder]?.includes(name) !== true) {
    if (Date.now() > limit) throw new Error(`the watcher never held ${file}`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/** Nothing runs for `ms`: the events of the disk wait while a timer of the server comes due. */
function block(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

describe("a file saved before the watcher holds it is told once", { timeout: 30_000 }, () => {
  it("e system, store", async () => {
    const [system, store] = ["src/systems/move.ts", "src/stores/run.ts"];
    const root = game([system, store]);
    holdSource(root);
    const server = await serve(root);
    await read(server, system, store);
    const told = events(server);

    write(root, system, version("v2"));
    write(root, store, version("v2"));

    await toldOnce(told, `change ${system}`, `change ${store}`);
    expect(await served(server, system)).toContain('"v2"');
    expect(await served(server, store)).toContain('"v2"');
  });

  it("e saved twice", async () => {
    const root = game([CONTROL]);
    holdSource(root);
    const server = await serve(root);
    await read(server, CONTROL);

    write(root, CONTROL, version("v2"));
    await pause(150);
    write(root, CONTROL, version("v3"));

    await answers(server, CONTROL, "v3");
  });

  it("e in transform", async () => {
    const root = game([CONTROL]);
    holdSource(root);
    let saved = false;
    const slow: Plugin = {
      name: "test:save-in-transform",
      async transform(_code, id) {
        if (saved || id !== path.join(root, CONTROL)) return;
        saved = true;
        write(root, CONTROL, version("v2"));
        await pause(300);
      },
    };
    const server = await serve(root, NODE_FS, [slow]);

    expect(await served(server, CONTROL)).toContain('"v1"');

    await answers(server, CONTROL, "v2");
  });

  it("e read late", async () => {
    const root = game([CONTROL]);
    holdSource(root);
    const server = await serve(root);
    await pause(1_500);
    await read(server, CONTROL);
    const told = events(server);

    write(root, CONTROL, version("v2"));

    await toldOnce(told, `change ${CONTROL}`);
  });

  it("e never told", async () => {
    const [same, ignored] = ["src/same.ts", "src/ignored.ts"];
    const root = game([CONTROL, same, ignored]);
    holdSource(root);
    const server = await serve(root, { ...NODE_FS, ignored: [path.join(root, ignored)] });
    await read(server, CONTROL, same, ignored);
    const told = events(server);

    write(root, CONTROL, version("v2"));
    write(root, ignored, version("v2"));

    await toldOnce(told, `change ${CONTROL}`);
    disk.release();

    const off = game([CONTROL]);
    const silent = await serve(off, null);
    await read(silent, CONTROL);
    const none = events(silent);
    write(off, CONTROL, version("v2"));
    await pause(500);
    expect(none).toEqual([]);
  });

  it("e both orders", async () => {
    const [first, second] = ["src/first.ts", "src/second.ts"];
    const root = game([CONTROL, first, second]);
    holdSource(root);
    const server = await serve(root);
    await read(server, CONTROL, first, second);
    const told = events(server);
    // The control: saved while nothing holds it, only a look can tell it.
    write(root, CONTROL, version("v2"));
    await toldOnce(told, `change ${CONTROL}`);
    told.length = 0;

    // The watcher first: it tells the save before the next look.
    disk.release();
    await holds(server, root, first);
    write(root, first, version("v2"));
    await toldOnce(told, `change ${first}`);

    // A look first: it sees the save before the watcher gets its event.
    holdFiles(root, second);
    const later = await serve(root);
    await read(later, second);
    const after = events(later);
    await pause(100);
    disk.release();
    await holds(later, root, second);
    write(root, second, version("v3"));
    block(100);
    await toldOnce(after, `change ${second}`);
  });

  it("e plugin in hole", async () => {
    const plugin = "src/plugins/own.ts";
    const root = game([CONTROL, plugin]);
    holdSource(root);
    const server = await serve(root);
    await read(server, plugin, CONTROL);
    const told = events(server);

    write(root, plugin, version("v2"));
    write(root, CONTROL, version("v2"));

    await toldOnce(told, `change ${plugin}`, `change ${CONTROL}`);
  });

  it("e plugin held", async () => {
    const [plugin, unheld] = ["src/plugins/own.ts", "src/plugins/o.ts"];
    const root = game([CONTROL, plugin, unheld]);
    // `o.ts` is never held: the looks of the plugins folder go on for 1 s.
    holdFiles(root, unheld, CONTROL);
    const server = await serve(root);
    await read(server, plugin, CONTROL);
    const told = events(server);
    await holds(server, root, plugin);
    await pause(150);

    write(root, plugin, version("v2"));
    write(root, CONTROL, version("v2"));

    await toldOnce(told, `change ${plugin}`, `change ${CONTROL}`);
  });

  it("e plugin sub", async () => {
    const plugin = "src/plugins/sub/x.ts";
    const root = game([plugin]);
    holdSource(root);
    const server = await serve(root);
    await read(server, plugin);
    const told = events(server);

    write(root, plugin, version("v2"));

    await toldOnce(told, `change ${plugin}`);
  });

  it("e missing", async () => {
    const [back, gone, moved, locked] = [
      "src/back.ts",
      "src/gone.ts",
      "src/moved.ts",
      "src/locked/x.ts",
    ];
    const root = game([back, gone, moved, locked]);
    holdSource(root);
    const server = await serve(root);
    await read(server, back, gone, moved, locked);
    const told = events(server);
    const errors: unknown[] = [];
    const onError = (error: unknown): void => void errors.push(error);
    process.on("uncaughtException", onError);
    restores.push(() => process.off("uncaughtException", onError));
    const folder = path.join(root, "src/locked");
    restores.push(() => chmodSync(folder, 0o755));

    rmSync(path.join(root, back));
    rmSync(path.join(root, gone));
    renameSync(path.join(root, moved), path.join(root, "src/elsewhere.ts"));
    chmodSync(folder, 0o000);
    await pause(300);
    expect(told).toEqual([]);

    write(root, back, version("v2"));
    utimesSync(path.join(root, back), new Date(), new Date(Date.now() + 5_000));
    await toldOnce(told, `change ${back}`);
    await ended(readsOf(path.join(root, gone)));
    expect(errors).toEqual([]);
  });

  it("e ends", async () => {
    const root = game([CONTROL]);
    holdSource(root);
    const server = await serve(root);
    await read(server, CONTROL);
    const told = events(server);
    write(root, CONTROL, version("v2"));
    await toldOnce(told, `change ${CONTROL}`);
    const reads = readsOf(path.join(root, CONTROL));

    disk.release();
    await holds(server, root, CONTROL);
    // One more look after all is held, far less than the 1 s of the stall.
    await pause(300);
    const after = reads.all;
    await pause(700);

    expect(reads.all).toBe(after);
  });

  it("e never held", async () => {
    const root = game([CONTROL]);
    holdSource(root);
    const server = await serve(root);
    await read(server, CONTROL);
    const told = events(server);
    const reads = readsOf(path.join(root, CONTROL));

    // Saved again and again, and never held: the looks still stop.
    rewrite(root, CONTROL);
    await ended(reads);

    expect(told.length).toBeGreaterThan(0);
  });

  it("e close", async () => {
    const root = game([CONTROL]);
    holdSource(root);
    const server = await serve(root);
    await read(server, CONTROL);
    const told = events(server);
    write(root, CONTROL, version("v2"));
    await toldOnce(told, `change ${CONTROL}`);
    // The watcher of a closed server drops its listeners: these come after.
    await server.close();
    const after = events(server);
    const reads = readsOf(path.join(root, CONTROL));

    write(root, CONTROL, version("v3"));
    await pause(500);

    expect(after).toEqual([]);
    expect(reads.all).toBe(0);
  });

  it("e restart", async () => {
    const root = game([CONTROL]);
    holdSource(root);
    const server = await serve(root);
    await read(server, CONTROL);
    const old = server.watcher;

    await server.restart();

    await read(server, CONTROL);
    const told = events(server);
    const before: string[] = [];
    old.on("change", (file: string) => before.push(file));
    write(root, CONTROL, version("v2"));

    await toldOnce(told, `change ${CONTROL}`);
    expect(before).toEqual([]);
  });

  it("e refused", async () => {
    const after = "src/after.ts";
    const root = game([CONTROL, after]);
    holdSource(root);
    const server = await serve(root);
    await read(server, CONTROL);
    const logs: string[] = [];
    server.config.logger.error = (message) => {
      logs.push(message);
    };
    // It loads, then a Vite plugin of the game refuses the new server.
    write(
      root,
      "gwen.config.ts",
      'export default { modules: [], vite: { plugins: [{ name: "x", configureServer() { throw new Error("late"); } }] } };\n',
    );
    await server.restart();
    expect(logs).toContain("server restart failed");
    // Read after the refusal: the kept server still follows what it reads.
    await read(server, after);
    const told = events(server);

    write(root, CONTROL, version("v2"));
    write(root, after, version("v2"));

    await toldOnce(told, `change ${CONTROL}`, `change ${after}`);
  });

  it("e loaded", async () => {
    const unread = "src/other/unread.ts";
    const root = game([CONTROL, unread]);
    holdSource(root);
    const server = await serve(root);
    const reads = readsOf(path.join(root, unread));
    await read(server, CONTROL);
    const told = events(server);

    write(root, unread, version("v2"));
    write(root, CONTROL, version("v2"));

    await toldOnce(told, `change ${CONTROL}`);
    expect(reads.all).toBe(0);
  });
});
