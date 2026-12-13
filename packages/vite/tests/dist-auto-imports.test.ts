/**
 * `gwen:auto-imports` injects into the project's own files only. A package linked from a workspace
 * resolves to a real path outside the root, and its built `dist` is not source to rewrite.
 * Each test serves real files over HTTP from a real dev server and reads what the browser gets.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

const coreDir = fileURLToPath(new URL("../../core", import.meta.url));

/** The source every probe file holds: a bare `defineSystem`, an auto-import of the core module. */
const BARE = "export const used = [defineSystem];\n";

/** True when the served text imports `defineSystem`: the auto-import was injected. */
function injected(body: string): boolean {
  return /import\s*\{[^}]*\bdefineSystem\b[^}]*\}\s*from/.test(body);
}

interface Served {
  readonly status: number;
  readonly body: string;
}

/** A temp tree: `base/<rootName>` is the project, the rest is created by the test. */
function openTree(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-dist-ai-")));
}

function write(file: string, source: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
}

/** A project that resolves `@gwenjs/core` and loads the default modules. */
function writeProject(root: string): void {
  write(join(root, "package.json"), '{ "name": "dist-ai-project", "type": "module" }\n');
  write(join(root, "gwen.config.ts"), "export default { modules: [] };\n");
  write(join(root, "index.html"), "<!doctype html><html><body></body></html>\n");
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  symlinkSync(coreDir, join(root, "node_modules", "@gwenjs", "core"), "dir");
}

/** Serve `root` with `gwen()` and hand `get` to the test; the server and the tree are released. */
async function serving(
  base: string,
  root: string,
  run: (get: (url: string) => Promise<Served>) => Promise<void>,
): Promise<void> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    clearScreen: false,
    plugins: [...gwen(), withoutPrebundle()],
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null, fs: { allow: [base] } },
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (typeof address !== "object" || address === null) throw new Error("no address");
    const origin = `http://127.0.0.1:${address.port}`;
    await run(async (url) => {
      const response = await fetch(origin + url);
      return { status: response.status, body: await response.text() };
    });
  } finally {
    await server.close();
    rmSync(base, { recursive: true, force: true });
  }
}

/** The URL Vite serves a file outside the root under. */
function fsUrl(file: string): string {
  return `/@fs${file}`;
}

describe("gwen:auto-imports leaves files outside the project alone", () => {
  it("a dev server serves a linked package dist file outside the root with 200 and no injected import", async () => {
    const base = openTree();
    const root = join(base, "game");
    writeProject(root);
    write(join(root, "src", "inside.ts"), BARE);
    const pkg = join(base, "linked", "pkg");
    write(join(pkg, "package.json"), '{ "name": "linked-pkg", "type": "module" }\n');
    write(join(pkg, "dist", "index.js"), BARE);
    symlinkSync(pkg, join(root, "node_modules", "linked-pkg"), "dir");
    await serving(base, root, async (get) => {
      const inside = await get("/src/inside.ts");
      expect(inside.status).toBe(200);
      expect(injected(inside.body)).toBe(true);
      const dist = await get(fsUrl(join(pkg, "dist", "index.js")));
      expect(dist.status).toBe(200);
      expect(injected(dist.body)).toBe(false);
    });
  }, 60_000);

  it("a linked non-dist file and a sibling folder sharing the root name prefix get no auto-import", async () => {
    const base = openTree();
    const root = join(base, "game");
    writeProject(root);
    write(join(root, "src", "inside.ts"), BARE);
    const pkg = join(base, "linked", "pkg");
    write(join(pkg, "package.json"), '{ "name": "linked-pkg", "type": "module" }\n');
    write(join(pkg, "src", "index.js"), BARE);
    write(join(base, "game-2", "src", "sibling.ts"), BARE);
    await serving(base, root, async (get) => {
      const inside = await get("/src/inside.ts");
      expect(injected(inside.body)).toBe(true);
      const linked = await get(fsUrl(join(pkg, "src", "index.js")));
      expect(linked.status).toBe(200);
      expect(injected(linked.body)).toBe(false);
      const sibling = await get(fsUrl(join(base, "game-2", "src", "sibling.ts")));
      expect(sibling.status).toBe(200);
      expect(injected(sibling.body)).toBe(false);
    });
  }, 60_000);

  it("a package dist under the root gets no auto-import while src/dist keeps them", async () => {
    const base = openTree();
    const root = join(base, "game");
    writeProject(root);
    write(join(root, "src", "dist", "x.ts"), BARE);
    write(join(root, "dist", "own.js"), BARE);
    const inner = join(root, "vendor", "inner");
    write(join(inner, "package.json"), '{ "name": "inner", "type": "module" }\n');
    write(join(inner, "dist", "index.js"), BARE);
    await serving(base, root, async (get) => {
      const nested = await get("/vendor/inner/dist/index.js");
      expect(nested.status).toBe(200);
      expect(injected(nested.body)).toBe(false);
      const source = await get("/src/dist/x.ts");
      expect(source.status).toBe(200);
      expect(injected(source.body)).toBe(true);
      // A `dist` directly under the root itself is the project's own folder: it keeps them.
      const own = await get("/dist/own.js");
      expect(own.status).toBe(200);
      expect(injected(own.body)).toBe(true);
    });
  }, 60_000);

  it("a root reached through a symlink keeps auto-imports under it and drops them outside", async () => {
    const base = openTree();
    const real = join(base, "real-game");
    writeProject(real);
    write(join(real, "src", "inside.ts"), BARE);
    const pkg = join(base, "linked", "pkg");
    write(join(pkg, "package.json"), '{ "name": "linked-pkg", "type": "module" }\n');
    write(join(pkg, "src", "index.js"), BARE);
    const link = join(base, "link-game");
    symlinkSync(real, link, "dir");
    await serving(base, link, async (get) => {
      const inside = await get("/src/inside.ts");
      expect(inside.status).toBe(200);
      expect(injected(inside.body)).toBe(true);
      const outside = await get(fsUrl(join(pkg, "src", "index.js")));
      expect(outside.status).toBe(200);
      expect(injected(outside.body)).toBe(false);
    });
  }, 60_000);
});
