/** `gwen:auto-imports` injects into the project's own files only: not outside the root, not in a package `dist`. */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

const coreDir = fileURLToPath(new URL("../../core", import.meta.url));

// Every probe file holds a bare `defineSystem`: an auto-import of the core module.
const BARE = "export const used = [defineSystem];\n";
const PKG = '{ "name": "pkg", "type": "module" }\n';

const injected = (body: string): boolean =>
  /import\s*\{[^}]*\bdefineSystem\b[^}]*\}\s*from/.test(body);

type Get = (url: string) => Promise<{ status: number; body: string }>;

/** Serve a temp project (`files` under `rootName`, `..` reaches siblings) by `gwen()` while `run` fetches. */
async function serving(
  files: Record<string, string>,
  rootName: string,
  run: (get: Get, base: string) => Promise<void>,
  link?: { from: string; to: string },
): Promise<void> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-dist-ai-")));
  const root = join(base, rootName);
  const all = {
    "package.json": '{ "name": "dist-ai-project", "type": "module" }\n',
    "gwen.config.ts": "export default { modules: [] };\n",
    "index.html": "<!doctype html><html><body></body></html>\n",
    ...files,
  };
  for (const [file, source] of Object.entries(all)) {
    const full = join(root, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, source);
  }
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  symlinkSync(coreDir, join(root, "node_modules", "@gwenjs", "core"), "dir");
  if (link) symlinkSync(join(base, link.from), join(base, link.to), "dir");
  const server = await createServer({
    root: join(base, link?.to ?? rootName),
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
    await run(async (url) => {
      const response = await fetch(`http://127.0.0.1:${address.port}${url}`);
      return { status: response.status, body: await response.text() };
    }, base);
  } finally {
    await server.close();
    rmSync(base, { recursive: true, force: true });
  }
}

const fsUrl = (file: string): string => `/@fs${file}`;

describe("gwen:auto-imports leaves files outside the project alone", () => {
  it("a dev server serves a linked package dist file outside the root with 200 and no injected import", async () => {
    const files = {
      "src/inside.ts": BARE,
      "../linked/pkg/package.json": PKG,
      "../linked/pkg/dist/index.js": BARE,
    };
    await serving(files, "game", async (get, base) => {
      const inside = await get("/src/inside.ts");
      expect(inside.status).toBe(200);
      expect(injected(inside.body)).toBe(true);
      const dist = await get(fsUrl(join(base, "linked/pkg/dist/index.js")));
      expect(dist.status).toBe(200);
      expect(injected(dist.body)).toBe(false);
    });
  }, 60_000);

  it("a linked non-dist file and a sibling folder sharing the root name prefix get no auto-import", async () => {
    const files = {
      "src/inside.ts": BARE,
      "../linked/pkg/package.json": PKG,
      "../linked/pkg/src/index.js": BARE,
      "../game-2/src/sibling.ts": BARE,
    };
    await serving(files, "game", async (get, base) => {
      expect(injected((await get("/src/inside.ts")).body)).toBe(true);
      for (const file of ["linked/pkg/src/index.js", "game-2/src/sibling.ts"]) {
        const outside = await get(fsUrl(join(base, file)));
        expect(outside.status).toBe(200);
        expect(injected(outside.body)).toBe(false);
      }
    });
  }, 60_000);

  it("a package dist under the root gets no auto-import while src/dist keeps them", async () => {
    const files = {
      "src/dist/x.ts": BARE,
      "dist/own.js": BARE,
      "vendor/inner/package.json": PKG,
      "vendor/inner/dist/index.js": BARE,
    };
    await serving(files, "game", async (get) => {
      const nested = await get("/vendor/inner/dist/index.js");
      expect(nested.status).toBe(200);
      expect(injected(nested.body)).toBe(false);
      // `src/dist` and a `dist` directly under the root itself are the project's own source.
      for (const own of ["/src/dist/x.ts", "/dist/own.js"]) {
        const served = await get(own);
        expect(served.status).toBe(200);
        expect(injected(served.body)).toBe(true);
      }
    });
  }, 60_000);

  it("a root reached through a symlink keeps auto-imports under it and drops them outside", async () => {
    const files = {
      "src/inside.ts": BARE,
      "../linked/pkg/package.json": PKG,
      "../linked/pkg/src/index.js": BARE,
    };
    await serving(
      files,
      "real-game",
      async (get, base) => {
        const inside = await get("/src/inside.ts");
        expect(inside.status).toBe(200);
        expect(injected(inside.body)).toBe(true);
        const outside = await get(fsUrl(join(base, "linked/pkg/src/index.js")));
        expect(outside.status).toBe(200);
        expect(injected(outside.body)).toBe(false);
      },
      { from: "real-game", to: "link-game" },
    );
  }, 60_000);
});
