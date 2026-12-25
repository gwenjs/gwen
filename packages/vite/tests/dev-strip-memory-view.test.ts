/**
 * `rereadsArray` and the detached-view warning are dev only. A production build of a game that
 * reaches every marked view holds neither the field nor a message. Core and physics2d are built
 * from source, so a stale `dist` cannot pass it.
 */
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gwenSourceAliases } from "../../../vitest.aliases.ts";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { build } from "./isolated-server.js";

declare const __GWEN_DEV__: boolean;

/** One view name per marked site: each proves that the fixture reaches it. */
const SITES = [
  "physics2d:collision-events",
  "core:transform3d-world",
  "core:transform-history-0",
  "core:transform-history-1-flags",
  "core:transform3d-history-0",
  "core:transform3d-history-1-flags",
  "core:component-staging",
  "core:module-transforms",
];

const OLD_TEXT = "re-read .array after any WASM call";
const DEV_ONLY = ["WASM memory grew", "rereadsArray"];

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Builds the fixture as a game does, minified, and returns every JS file joined. */
async function buildGame(mode: "production" | "development"): Promise<string> {
  // macOS tmpdir is /var → /private/var. Vite ids use the real path.
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "gwen-strip-view-"));
  dirs.push(dir);
  writeFileSync(
    join(dir, "main.ts"),
    `import { createEngine } from "@gwenjs/core";
import { useTransform3D } from "@gwenjs/core/actor";
import { Physics2DPlugin } from "@gwenjs/physics2d";
console.log(createEngine, useTransform3D, Physics2DPlugin);
`,
  );
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = mode;
  try {
    await build({
      configFile: false,
      root: dir,
      mode,
      logLevel: "silent",
      resolve: { alias: gwenSourceAliases() },
      plugins: [gwenVitePlugin({ layout: {} })],
      build: {
        outDir: "dist",
        emptyOutDir: true,
        minify: true,
        rollupOptions: { input: join(dir, "main.ts") },
      },
    });
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  const out = join(dir, "dist");
  return readdirSync(out, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(join(out, file), "utf8"))
    .join("\n");
}

describe("dev strip of the memory view mark", () => {
  it.runIf(__GWEN_DEV__)(
    "only dev holds the view mark and warning",
    async () => {
      const prod = await buildGame("production");
      for (const site of SITES) expect(prod, `prod reaches ${site}`).toContain(site);
      for (const text of [OLD_TEXT, ...DEV_ONLY]) {
        expect(prod, `prod holds ${text}`).not.toContain(text);
      }
      const dev = await buildGame("development");
      for (const text of DEV_ONLY) expect(dev, `dev misses ${text}`).toContain(text);
    },
    240_000,
  );
});
