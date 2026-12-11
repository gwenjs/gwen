/**
 * A plugin package linked from a workspace sits outside `node_modules`, next to a `tsconfig.json`
 * that maps `#gwen/<x>` to the core source (the monorepo layout). The client optimizer must keep
 * `#gwen/<x>` as an import of the plugin chunk: the dev server rewrites it to the project's core
 * chunk. Resolved through the tsconfig paths, it bundles a second copy of the core source.
 * The fixture is committed under `fixtures/engine-entry/`. The test COPIES it into a temp dir.
 */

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
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer } from "./isolated-server.js";

const PLUGIN = "gwen-engine-entry-plugin";
const fixture = fileURLToPath(new URL("./fixtures/engine-entry/", import.meta.url));
const coreDir = fileURLToPath(new URL("../../core", import.meta.url));

async function until(done: () => boolean, label: string): Promise<void> {
  const end = Date.now() + 20_000;
  while (!done()) {
    if (Date.now() > end) throw new Error(`timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

it("the client optimizer keeps #gwen entries of a linked plugin as imports", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-linked-plugin-")));
  const root = join(base, "project");
  const linked = join(base, "workspace", PLUGIN);
  const cacheDir = join(root, "node_modules", ".vite");
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    cpSync(join(fixture, "project"), root, { recursive: true });
    cpSync(join(fixture, "plugin"), linked, { recursive: true });
    writeFileSync(
      join(base, "workspace", "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          module: "ESNext",
          moduleResolution: "bundler",
          baseUrl: ".",
          paths: {
            "#gwen/core": [join(coreDir, "src/index.ts")],
            "#gwen/system": [join(coreDir, "src/system/index.ts")],
          },
        },
      }),
    );
    mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
    symlinkSync(coreDir, join(root, "node_modules", "@gwenjs", "core"), "dir");
    symlinkSync(linked, join(root, "node_modules", PLUGIN), "dir");
    server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      clearScreen: false,
      cacheDir,
      plugins: gwen(),
      optimizeDeps: { include: [PLUGIN] },
      server: { middlewareMode: true, hmr: false, watch: null },
    });
    const chunk = join(cacheDir, "deps", `${PLUGIN}.js`);
    await until(() => existsSync(chunk), "the plugin chunk");
    const text = readFileSync(chunk, "utf8");
    expect(text).toMatch(/from\s*["']#gwen\/system["']/);
    expect(text).not.toContain("__GWEN_DEV__");
  } finally {
    await server?.close();
    rmSync(base, { recursive: true, force: true });
  }
}, 60_000);
