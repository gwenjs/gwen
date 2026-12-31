/**
 * The builds of the `gwenLibrary()` tests: a fixture kit in lib mode, and a game that installs it.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, PluginOption, Rolldown } from "vite";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
/** A URL, not a specifier: a missing plugin is a failed assertion, not a failed import. */
const LIBRARY_URL = new URL("../src/library.ts", import.meta.url).href;

export const KIT = fileURLToPath(new URL("./fixtures/library-kit/", import.meta.url));
export const AGAIN = fileURLToPath(new URL("./fixtures/library-again/", import.meta.url));
export const BUILT = fileURLToPath(new URL("./fixtures/built-code/", import.meta.url));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPlugins(value: unknown): value is Plugin[] {
  return Array.isArray(value) && value.every(isRecord);
}

/** What `gwenLibrary()` returns. Empty while there is none: the kit is then built bare. */
export async function libraryPlugins(): Promise<Plugin[]> {
  const loaded: unknown = await import(/* @vite-ignore */ LIBRARY_URL).catch(() => undefined);
  const factory = isRecord(loaded) ? loaded["gwenLibrary"] : undefined;
  if (typeof factory !== "function") return [];
  const plugins: unknown = factory();
  return isPlugins(plugins) ? plugins : [];
}

export interface Chunk {
  readonly code: string;
  readonly map: Rolldown.SourceMap | null;
}

/** The one chunk of a build. */
function chunkOf(result: Awaited<ReturnType<typeof build>>): Chunk {
  const chunks: Chunk[] = [];
  for (const group of Array.isArray(result) ? result : [result]) {
    if (!("output" in group)) continue;
    for (const item of group.output) {
      if (item.type === "chunk") chunks.push({ code: item.code, map: item.map });
    }
  }
  const [first, ...rest] = chunks;
  if (first === undefined || rest.length > 0) throw new Error(`${chunks.length} chunks`);
  return first;
}

/** Vite reads `NODE_ENV` of the process: vitest sets `test`, a publish or a game build does not. */
async function withNodeEnv<T>(value: string, run: () => Promise<T>): Promise<T> {
  const before = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = value;
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = before;
  }
}

export interface KitOptions {
  readonly root?: string;
  readonly entry?: string;
  readonly mode?: "development" | "production";
  /** Absent: the default of Vite, what an author who writes only `gwenLibrary()` gets. */
  readonly minify?: boolean;
  readonly sourcemap?: boolean;
}

/** `vite build` in lib mode of a fixture kit, with `gwenLibrary()` as its only plugin. */
export async function buildKit(options: KitOptions = {}): Promise<Chunk> {
  const {
    root = KIT,
    entry = "src/index.ts",
    mode = "production",
    minify,
    sourcemap = false,
  } = options;
  const plugins: PluginOption = await libraryPlugins();
  return withNodeEnv(mode, async () =>
    chunkOf(
      await build({
        configFile: false,
        root,
        mode,
        logLevel: "silent",
        plugins: [plugins],
        build: {
          write: false,
          sourcemap,
          ...(minify === undefined ? {} : { minify }),
          lib: { entry, formats: ["es"], fileName: "index" },
          rollupOptions: { external: /^@gwenjs\// },
        },
      }),
    ),
  );
}

/** A folder under this package, so `@gwenjs/*` resolves from it. Removed by {@link removeTemps}. */
const temps: string[] = [];

export function writeTemp(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(PACKAGE, ".library-"));
  temps.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

export function removeTemps(): void {
  for (const root of temps.splice(0)) rmSync(root, { recursive: true, force: true });
}

/** A build of a game through `gwen()`, the kit of `kit` installed in its `node_modules`. */
export async function buildGame(
  kit: string,
  main: string,
  mode: "development" | "production",
  /** Absent: the default of Vite. */
  minify?: boolean,
): Promise<string> {
  const root = writeTemp({
    "package.json": JSON.stringify({ name: "demo-game", private: true, type: "module" }),
    "gwen.config.ts": "export default {};\n",
    "src/main.ts": main,
    "node_modules/demo-kit/package.json": JSON.stringify({
      name: "demo-kit",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/demo-kit/index.js": kit,
  });
  return withNodeEnv(mode, async () => {
    const result = await build({
      configFile: false,
      root,
      mode,
      logLevel: "silent",
      plugins: [gwen()],
      build: {
        write: false,
        ...(minify === undefined ? {} : { minify }),
        rollupOptions: { input: join(root, "src/main.ts") },
      },
    });
    const parts: string[] = [];
    for (const group of Array.isArray(result) ? result : [result]) {
      if (!("output" in group)) continue;
      for (const item of group.output) if (item.type === "chunk") parts.push(item.code);
    }
    return parts.join("\n");
  });
}
