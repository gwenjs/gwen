/**
 * @file A save that FSEvents tells twice is heard once (#2318): a real dev server, the public
 * `gwen()`, real saves. Needs `pnpm build:ts`. The events are played on the real watcher, in the
 * order of chokidar (`change`, then `all`): the disk tells a save twice too rarely to wait for it.
 */
import { createHook } from "node:async_hooks";
import { chmodSync, rmSync, utimesSync } from "node:fs";
import path from "node:path";
import { gwen } from "@gwenjs/vite";
import { createServer, type Plugin, type ServerOptions, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { game, pause, roots, version, write } from "./early-save-game.js";

/** The disk the watcher of vite reads: loaded before vite. */
const disk = await vi.hoisted(() => import("./first-scan-disk.js"));

const NODE_FS = { useFsEvents: false, usePolling: false };
const [FILE, OTHER, LOCKED] = ["src/control.ts", "src/other.ts", "src/locked/x.ts"];
const [LEVEL, DATA] = ["src/level.ts", "src/data.json"];
const UPDATE = `update ${FILE}`;

type Emit = ViteDevServer["watcher"]["emit"];

const servers: ViteDevServer[] = [];
const restores: Array<() => void> = [];
afterEach(async () => {
  for (const restore of restores.splice(0).reverse()) restore();
  for (const server of servers.splice(0)) await server.close();
  disk.release();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Before `gwen()`: the watcher says it runs FSEvents. `then` sees it before GWEN does. */
function fsEvents(then: (server: ViteDevServer) => void = () => {}): Plugin {
  return {
    name: "test:fsevents",
    configureServer(server) {
      server.watcher.options = { ...server.watcher.options, useFsEvents: true };
      then(server);
    },
  };
}

interface Setup {
  readonly first?: Plugin;
  readonly watch?: ServerOptions["watch"];
}

/**
 * A server of `root`. By default its watcher never sees the saves of the test files: only what the
 * test plays is told. `updates` gets each `hotUpdate` of the client in `src`, as `<type> <file>`.
 */
async function serve(
  root: string,
  updates: string[] = [],
  { first = fsEvents(), watch }: Setup = {},
): Promise<ViteDevServer> {
  const ignored = [FILE, OTHER, LOCKED, LEVEL, DATA].map((file) => path.join(root, file));
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    cacheDir: path.join(root, ".vite"),
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      ws: false,
      watch: watch === undefined ? { ...NODE_FS, ignored } : watch,
    },
    plugins: [
      first,
      gwen({ root }),
      {
        name: "test:updates",
        hotUpdate({ type, file }) {
          if (this.environment.name !== "client") return;
          const shown = path.relative(root, file).split(path.sep).join("/");
          // Not `.gwen/types`, which the server writes itself.
          if (shown.startsWith("src/")) updates.push(`${type} ${shown}`);
        },
      },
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

const full = (server: ViteDevServer, file: string): string => path.join(server.config.root, file);

/** The two emits of chokidar for one `change` of a file. */
function tell(server: ViteDevServer, file: string): void {
  server.watcher.emit("change", full(server, file));
  server.watcher.emit("all", "change", full(server, file));
}

/** The code the server answers for `file`. */
async function served(server: ViteDevServer, file: string): Promise<string> {
  return (await server.environments.client.transformRequest(`/${file}`))?.code ?? "";
}

/** `updates` holds these soon, in any order, and still these 300 ms later. */
async function heard(updates: readonly string[], ...expected: readonly string[]): Promise<void> {
  const sorted = [...expected].sort();
  await vi.waitFor(() => expect([...updates].sort()).toEqual(sorted), {
    timeout: 3_000,
    interval: 20,
  });
  await pause(300);
  expect([...updates].sort()).toEqual(sorted);
}

/** An `emit` put before GWEN's: `reached` gets each `change` of `FILE` that gets down to it. */
function reaching(reached: string[]): { first: Plugin; emit: () => Emit | undefined } {
  let emit: Emit | undefined;
  const first = fsEvents((server) => {
    const real = server.watcher.emit;
    emit = (event: string | symbol, ...args: unknown[]): boolean => {
      if (event === "change" && args[0] === full(server, FILE)) reached.push("change");
      return real.call(server.watcher, event, ...args);
    };
    server.watcher.emit = emit;
  });
  return { first, emit: () => emit };
}

/** The timers `hmr/repeated-save.ts` makes from now, seen as Node makes and drops them. */
function noteTimers(): { made: () => number; pending: () => Promise<number> } {
  const live = new Set<number>();
  let made = 0;
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 30;
  const hook = createHook({
    init(id, type) {
      if (type !== "Timeout" || new Error().stack?.includes("hmr/repeated-save.ts") !== true)
        return;
      made += 1;
      live.add(id);
    },
    destroy(id) {
      live.delete(id);
    },
  }).enable();
  restores.push(() => {
    hook.disable();
    Error.stackTraceLimit = limit;
  });
  return {
    made: () => made,
    // Node reports a dropped timer on the next turn.
    async pending() {
      await new Promise<void>((resolve) => setImmediate(resolve));
      return live.size;
    },
  };
}

describe("a save told twice is heard once", { timeout: 30_000 }, () => {
  it("one save told twice gives one update", async () => {
    const root = game([FILE]);
    const updates: string[] = [];
    const server = await serve(root, updates);
    await served(server, FILE);

    write(root, FILE, version("v2"));
    tell(server, FILE);
    await pause(60);
    tell(server, FILE);

    await heard(updates, UPDATE);
    expect(await served(server, FILE)).toContain('"v2"');
  });

  it("a plugin change of a file just saved is told", async () => {
    const root = game([LEVEL]);
    write(root, DATA, "{}");
    const updates: string[] = [];
    const server = await serve(root, updates);
    // "Save all": a plugin tells the level when its data is saved.
    server.watcher.on("change", (file: string) => {
      if (file === full(server, DATA)) server.watcher.emit("change", full(server, LEVEL));
    });

    write(root, LEVEL, version("v2"));
    write(root, DATA, '{ "a": 1 }');
    tell(server, LEVEL);
    tell(server, DATA);
    tell(server, DATA);

    await heard(updates, `update ${LEVEL}`, `update ${DATA}`, `update ${LEVEL}`);
  });

  it("same text saved twice and a touch are told", async () => {
    const root = game([FILE]);
    const updates: string[] = [];
    const server = await serve(root, updates);

    write(root, FILE, version("v2"));
    tell(server, FILE);
    // Less than 300 ms in all, more than the step of the file times.
    await pause(60);
    write(root, FILE, version("v2"));
    tell(server, FILE);
    await pause(60);
    utimesSync(full(server, FILE), new Date(), new Date());
    tell(server, FILE);
    tell(server, FILE);

    await heard(updates, UPDATE, UPDATE, UPDATE);
  });

  it("an empty file told first does not hide the text", async () => {
    const root = game([FILE]);
    const updates: string[] = [];
    const server = await serve(root, updates);
    await served(server, FILE);

    write(root, FILE, "");
    tell(server, FILE);
    write(root, FILE, version("v2"));
    tell(server, FILE);
    tell(server, FILE);

    await heard(updates, UPDATE, UPDATE);
    expect(await served(server, FILE)).toContain('"v2"');
  });

  it("a change after unlink and add is told", async () => {
    const root = game([FILE]);
    const updates: string[] = [];
    const server = await serve(root, updates);

    write(root, FILE, version("v2"));
    tell(server, FILE);
    tell(server, FILE);
    // No write from here: the file has the state the first `change` noted.
    for (const name of ["unlink", "add"]) {
      server.watcher.emit(name, full(server, FILE));
      server.watcher.emit("all", name, full(server, FILE));
    }
    tell(server, FILE);

    await heard(updates, UPDATE, `delete ${FILE}`, `create ${FILE}`, UPDATE);
  });

  it("one server does not silence another", async () => {
    const root = game([FILE]);
    const [one, two]: [string[], string[]] = [[], []];
    const first = await serve(root, one);
    const second = await serve(root, two);

    write(root, FILE, version("v2"));
    tell(first, FILE);
    tell(second, FILE);
    tell(first, FILE);
    tell(second, FILE);

    await heard(one, UPDATE);
    await heard(two, UPDATE);
  });

  it("a restarted server still drops a repeat", async () => {
    const root = game([FILE]);
    const updates: string[] = [];
    const server = await serve(root, updates);

    await server.restart();
    await served(server, FILE);
    write(root, FILE, version("v2"));
    tell(server, FILE);
    tell(server, FILE);
    await pause(60);
    write(root, FILE, version("v3"));
    tell(server, FILE);

    await heard(updates, UPDATE, UPDATE);
    expect(await served(server, FILE)).toContain('"v3"');
  });

  it("an early save told again gives one update", async () => {
    const root = game([FILE]);
    // The watcher gets no `stat` of `src`: GWEN itself tells the save.
    const src = path.join(root, "src");
    disk.hold((file) => file === root || file === src || file.startsWith(src + path.sep));
    const updates: string[] = [];
    const server = await serve(root, updates, { watch: NODE_FS });
    await served(server, FILE);
    const early = new Promise<void>((resolve) => {
      server.watcher.on("change", (file: string) => {
        if (file === full(server, FILE)) resolve();
      });
    });

    write(root, FILE, version("v2"));
    await early;
    tell(server, FILE);

    await heard(updates, UPDATE);
  });

  it("a repeat after 300 ms is told", async () => {
    const root = game([FILE]);
    const updates: string[] = [];
    const server = await serve(root, updates);

    write(root, FILE, version("v2"));
    tell(server, FILE);
    tell(server, FILE);
    await pause(350);
    tell(server, FILE);

    await heard(updates, UPDATE, UPDATE);
  });

  it("a watcher without FSEvents is not wrapped", async () => {
    let emit: Emit | undefined;
    const seen: Plugin = {
      name: "test:seen",
      configureServer(server) {
        emit = server.watcher.emit;
      },
    };
    // The control: with FSEvents the repeat is dropped.
    const wrapped: string[] = [];
    const control = await serve(game([FILE]), wrapped);
    tell(control, FILE);
    tell(control, FILE);
    await heard(wrapped, UPDATE);

    const updates: string[] = [];
    const server = await serve(game([FILE]), updates, { first: seen });
    expect(server.watcher.emit).toBe(emit);
    tell(server, FILE);
    tell(server, FILE);
    await heard(updates, UPDATE, UPDATE);

    const silent = await serve(game([FILE]), [], { first: seen, watch: null });
    expect(silent.watcher.emit).toBe(emit);
  });

  it("a held change is heard before what follows", async () => {
    const root = game([FILE, OTHER]);
    const server = await serve(root);
    const order: string[] = [];
    server.watcher.on("change", () => order.push("change"));
    server.watcher.on("add", () => order.push("add"));

    write(root, FILE, version("v2"));
    tell(server, FILE);
    tell(server, FILE);
    // As a plugin: no `all` follows.
    server.watcher.emit("change", full(server, FILE));
    server.watcher.emit("add", full(server, OTHER));
    server.watcher.emit("change", full(server, FILE));

    expect(order).toEqual(["change", "change", "add"]);
    await Promise.resolve();
    expect(order).toEqual(["change", "change", "add", "change"]);
  });

  it("an unreadable file is told each time", async () => {
    const root = game([FILE, LOCKED]);
    const server = await serve(root);
    const told: string[] = [];
    server.watcher.on("change", (file: string) => told.push(file));
    const folder = path.dirname(full(server, LOCKED));
    restores.push(() => chmodSync(folder, 0o755));
    chmodSync(folder, 0o000);

    tell(server, LOCKED);
    tell(server, LOCKED);
    tell(server, FILE);
    tell(server, FILE);

    expect(told).toEqual([full(server, LOCKED), full(server, LOCKED), full(server, FILE)]);
  });

  it("close puts emit back and drops a held change", async () => {
    const reached: string[] = [];
    const before = reaching(reached);
    const server = await serve(game([FILE]), [], { first: before.first });
    const { watcher } = server;

    tell(server, FILE);
    tell(server, FILE);
    watcher.emit("change", full(server, FILE));
    await server.close();

    expect(watcher.emit).toBe(before.emit());
    expect(reached).toEqual(["change"]);
  });

  it("a file saved again after its note expired is told and its repeat dropped", async () => {
    const root = game([FILE]);
    const server = await serve(root);
    const told: string[] = [];
    // Not `.gwen/types`, which the server writes itself.
    server.watcher.on("change", (file: string) => {
      if (file === full(server, FILE)) told.push(file);
    });

    write(root, FILE, version("v2"));
    tell(server, FILE);
    await pause(350);
    // The note is gone: the next `change` is not held, even of an untouched file.
    server.watcher.emit("change", full(server, FILE));
    expect(told).toHaveLength(2);
    server.watcher.emit("all", "change", full(server, FILE));
    write(root, FILE, version("v3"));
    tell(server, FILE);
    tell(server, FILE);

    expect(told).toHaveLength(3);
  });

  it("a close leaves no timer of a note", async () => {
    const files = [FILE, OTHER, LEVEL];
    const server = await serve(game(files));
    const timers = noteTimers();
    /** The timers that keep the process alive. */
    const alive = (): number =>
      process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;

    const before = alive();
    for (const file of files) {
      tell(server, file);
      tell(server, file);
    }
    expect(alive()).toBe(before);
    // Two notes a file, and one timer left of them.
    expect(timers.made()).toBe(6);
    expect(await timers.pending()).toBe(3);
    server.watcher.emit("unlink", full(server, OTHER));
    expect(await timers.pending()).toBe(2);
    const closing = server.close();

    expect(await timers.pending()).toBe(0);
    await closing;
  });

  it("a restart leaves no timer of the old watcher", async () => {
    const server = await serve(game([FILE]));
    const timers = noteTimers();
    const old = server.watcher;
    const close = old.close;
    let noted = 0;
    let left: Promise<number> | undefined;
    // A restart lasts more than a note: the note is made as the old watcher closes.
    old.close = () => {
      tell(server, FILE);
      noted = timers.made();
      const closing = close.call(old);
      left = timers.pending();
      return closing;
    };

    await server.restart();
    old.emit("change", full(server, FILE));

    expect(noted).toBe(1);
    expect(await left).toBe(0);
    expect(timers.made()).toBe(1);
  });

  it("close leaves another wrap in place", async () => {
    const reached: string[] = [];
    const server = await serve(game([FILE]), [], { first: reaching(reached).first });
    const { watcher } = server;
    const under = watcher.emit;
    const later: Emit = (event: string | symbol, ...args: unknown[]): boolean =>
      under.call(watcher, event, ...args);
    watcher.emit = later;

    tell(server, FILE);
    tell(server, FILE);
    await server.close();
    // The later wrap still calls ours: it passes all on, at once.
    watcher.emit("change", full(server, FILE));

    expect(watcher.emit).toBe(later);
    expect(reached).toEqual(["change", "change"]);
  });
});
