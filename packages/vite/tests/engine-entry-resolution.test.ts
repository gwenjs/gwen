/**
 * `#gwen/system` and `#gwen/core` in a plugin package of `node_modules` (no `imports` field, no
 * dependency on core), resolved by the build plugin: dev server pre-bundled and excluded, client
 * build, SSR build. The fixture source is committed under `fixtures/engine-entry/`. Each test
 * COPIES it into a temp project and removes the project in `finally`.
 *
 * The dev cases run in the `ssr` environment (Node). The client optimizer is not covered here.
 */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build, createServer } from "./isolated-server.js";

const PLUGIN = "gwen-engine-entry-plugin";
const fixture = fileURLToPath(new URL("./fixtures/engine-entry/", import.meta.url));
const coreDir = fileURLToPath(new URL("../../core", import.meta.url));

/** A temp project holding a COPY of the fixture, with `@gwenjs/core` linked. Never a symlink to the fixture. */
function openProject(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-engine-entry-")));
  cpSync(join(fixture, "project"), root, { recursive: true });
  cpSync(join(fixture, "plugin"), join(root, "node_modules", PLUGIN), { recursive: true });
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  symlinkSync(coreDir, join(root, "node_modules", "@gwenjs", "core"), "dir");
  return root;
}

interface Ran {
  counter: number;
  engine: unknown;
  engines: unknown[];
}

function isRan(value: unknown): value is Ran {
  return typeof value === "object" && value !== null && "counter" in value && "engines" in value;
}

async function devRun(
  optimize: "include" | "exclude",
  handNoExternal = true,
): Promise<{ ran: Ran; deps: string[] }> {
  const root = openProject();
  const cacheDir = join(root, "node_modules", ".vite");
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    cacheDir,
    appType: "custom",
    plugins: [gwen()],
    server: { middlewareMode: true, hmr: false, watch: null },
    // The test config makes the plugin non-external in the dev `ssr` environment: Node would
    // load an external plugin natively and fail on `#gwen/system`. Core is not external here, the
    // server transforms it: with `ssr.external: ["@gwenjs/core"]` two copies of core are loaded.
    ssr: {
      ...(handNoExternal ? { noExternal: [PLUGIN] } : {}),
      optimizeDeps: { [optimize]: [PLUGIN] },
    },
  });
  try {
    const mod = await server.ssrLoadModule("/src/main.ts");
    const ran: unknown = await mod.run();
    if (!isRan(ran)) throw new Error("main.run returned an unexpected value");
    await server.environments.ssr.depsOptimizer?.scanProcessing;
    const depsDir = join(cacheDir, "deps_ssr");
    return { ran, deps: existsSync(depsDir) ? readdirSync(depsDir) : [] };
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

describe("engine entry resolution", () => {
  it("dev server runs the plugin system through #gwen/system, pre-bundled", async () => {
    const included = await devRun("include");
    expect(included.ran.counter).toBe(3);
    expect(included.ran.engines).toHaveLength(3);
    for (const seen of included.ran.engines) expect(seen).toBe(included.ran.engine);
    expect(included.deps.some((file) => file.startsWith(PLUGIN))).toBe(true);
  });

  it("dev server runs the plugin system through #gwen/system, excluded", async () => {
    const excluded = await devRun("exclude");
    expect(excluded.ran.counter).toBe(3);
    expect(excluded.ran.engines).toHaveLength(3);
    for (const seen of excluded.ran.engines) expect(seen).toBe(excluded.ran.engine);
    expect(excluded.deps.some((file) => file.startsWith(PLUGIN))).toBe(false);
  });

  it("client build and SSR build resolve #gwen/system and run the system", async () => {
    const root = openProject();
    try {
      const external = ["@gwenjs/core"];
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [gwen()],
        build: {
          outDir: join(root, "dist/client"),
          emptyOutDir: true,
          minify: false,
          lib: { entry: "src/main.ts", formats: ["es"], fileName: () => "main.js" },
          rollupOptions: { external: [/^@gwenjs\/core(\/|$)/] },
        },
      });
      const clientFile = join(root, "dist/client/main.js");
      const clientCode = readFileSync(clientFile, "utf8");
      expect(clientCode.includes("#gwen/")).toBe(false);
      expect(clientCode.split('"@gwenjs/core/system"')).toHaveLength(2);

      const out = join(root, "dist/ssr");
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [gwen()],
        mode: "production",
        ssr: { noExternal: [PLUGIN], external },
        build: { ssr: "src/server.ts", outDir: out, emptyOutDir: true },
      });
      const run = spawnSync(process.execPath, [join(out, "server.js")], {
        encoding: "utf8",
        timeout: 60_000,
      });
      // Core prints its own load line first: the project line is the last one.
      const lines = run.stdout.trim().split("\n");
      expect([run.status, lines[lines.length - 1], run.stderr]).toEqual([
        0,
        "counter:3 sameEngine:true",
        "",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("dev server runs the plugin system through #gwen/system with no ssr.noExternal in the project config, pre-bundled", async () => {
    const { ran } = await devRun("include", false);
    expect(["include", ran.counter, ran.engines.length]).toEqual(["include", 3, 3]);
    for (const seen of ran.engines) expect(seen).toBe(ran.engine);
  });

  it("dev server runs the plugin system through #gwen/system with no ssr.noExternal in the project config, excluded", async () => {
    const { ran } = await devRun("exclude", false);
    expect(["exclude", ran.counter, ran.engines.length]).toEqual(["exclude", 3, 3]);
    for (const seen of ran.engines) expect(seen).toBe(ran.engine);
  });

  it("SSR build runs the plugin system through #gwen/system with no ssr.noExternal in the project config", async () => {
    const root = openProject();
    try {
      const out = join(root, "dist/ssr");
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [gwen()],
        mode: "production",
        // Stand-in of an installed core: Vite bundles the workspace link of this test project.
        ssr: { external: ["@gwenjs/core"] },
        build: { ssr: "src/server.ts", outDir: out, emptyOutDir: true },
      });
      const run = spawnSync(process.execPath, [join(out, "server.js")], {
        encoding: "utf8",
        timeout: 60_000,
      });
      const lines = run.stdout.trim().split("\n");
      expect([run.status, lines[lines.length - 1], run.stderr]).toEqual([
        0,
        "counter:3 sameEngine:true",
        "",
      ]);
      expect(readFileSync(join(out, "server.js"), "utf8")).toMatch(/from ["']@gwenjs\/core/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
