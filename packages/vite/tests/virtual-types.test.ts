/**
 * Editor types of the six `#gwen/*` entries: `@gwenjs/vite/virtual`, `gwen prepare` and
 * `tsconfig.base.json`. Every list is built from `ENGINE_ENTRIES`. The `tsc` runs read a
 * fixture under `fixtures/virtual-types/` with its own options and no `#gwen` path.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GwenApp } from "@gwenjs/app/resolve";
import { describe, expect, it } from "vitest";
import { ENGINE_ENTRIES } from "../src/pipeline/canonical.js";
import { build } from "./isolated-server.js";
import { fnOf, loadModule } from "./namespace-fn.js";

const testsDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(testsDir, "..");
const repoRoot = join(pkgRoot, "..", "..");
const fixture = join(testsDir, "fixtures", "virtual-types");
const tscBin = createRequire(import.meta.url).resolve("typescript/bin/tsc");

const loadVirtualTypes = (): Promise<unknown> =>
  loadModule(() => import(/* @vite-ignore */ ["..", "src", "virtual-types.js"].join("/")));

function readJson(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null) throw new Error(`${file} is not an object`);
  return Object.fromEntries(Object.entries(parsed));
}

/** A temp folder inside the fixture, so `@gwenjs/core` resolves from the package `node_modules`. */
function openOut(): string {
  return mkdtempSync(join(fixture, "out-"));
}

interface Diagnostic {
  code: string;
  message: string;
}

/** Run `tsc` on `files` with `virtualFile`; the diagnostics it prints, `[]` when it is clean. */
function tsc(out: string, files: string[]): Diagnostic[] {
  writeFileSync(
    join(out, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: [],
        lib: ["ES2022", "DOM"],
      },
      files,
    }),
  );
  const run = spawnSync(
    process.execPath,
    [tscBin, "-p", join(out, "tsconfig.json"), "--pretty", "false"],
    { encoding: "utf8", timeout: 120_000 },
  );
  const found: Diagnostic[] = [];
  for (const line of run.stdout.split("\n")) {
    const match = /error (TS\d+): (.*)$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      found.push({ code: match[1], message: match[2] });
    }
  }
  return found;
}

describe("engine entry editor types", () => {
  it("declares each entry as its core target", async () => {
    const out = openOut();
    try {
      const writeVirtualTypes = fnOf(await loadVirtualTypes(), "writeVirtualTypes");
      writeVirtualTypes(out);
      const diagnostics = tsc(out, [join(out, "virtual.d.ts"), join(fixture, "check.ts")]);
      expect(
        diagnostics.map((item) => [item.code, item.message.match(/'(#gwen\/[^']+)'/)?.[1]]),
      ).toEqual([
        ["TS2307", "#gwen/testing"],
        ["TS2307", "#gwen/node"],
        ["TS2307", "#gwen/wasm/light"],
        ["TS2307", "#gwen/system/module"],
      ]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("exports ./virtual as types and writes it", async () => {
    const manifest = readJson(join(pkgRoot, "package.json"));
    expect(Reflect.get(Object(manifest["exports"]), "./virtual")).toEqual({
      types: "./dist/virtual.d.ts",
    });
    expect(readJson(join(pkgRoot, "public-api.snap.json"))["./virtual"]).toEqual({
      values: [],
      types: [],
    });
    expect(readFileSync(join(pkgRoot, "README.md"), "utf8")).toContain(
      "<!-- readme-exports:start ./virtual ",
    );
    expect(readFileSync(join(pkgRoot, "vite.config.ts"), "utf8")).toContain("gwenVirtualTypes()");

    const mod = await loadVirtualTypes();
    const root = realTmp();
    try {
      const plugin = Reflect.get(Object(mod), "gwenVirtualTypes");
      expect(typeof plugin, "gwenVirtualTypes is exported").toBe("function");
      mkdirSync(join(root, "src"), { recursive: true });
      writeFileSync(join(root, "src", "main.ts"), "export const x = 1;\n");
      // A real build: `emptyOutDir` wipes `dist` first, `closeBundle` writes the file after.
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [Reflect.apply(Object(plugin), undefined, [])],
        build: { lib: { entry: "src/main.ts", formats: ["es"] }, outDir: "dist" },
        server: { host: "127.0.0.1" },
      });
      const written = readFileSync(join(root, "dist", "virtual.d.ts"), "utf8");
      expect(written).toContain(fnOf(mod, "engineEntryDeclarations")());
      expect(written).toContain('declare module "virtual:gwen/env"');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);

  it("gwen prepare writes the declarations", async () => {
    const mod = await loadVirtualTypes();
    const declarations = fnOf(mod, "engineEntryDeclarations")();
    expect(typeof declarations).toBe("string");
    const root = realTmp();
    try {
      await new GwenApp().prepare(root);
      const env = readFileSync(join(root, ".gwen", "types", "env.d.ts"), "utf8");
      expect(env).toContain(String(declarations));
      expect(env.match(/declare module "#gwen\//g)).toHaveLength(ENGINE_ENTRIES.length);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("an internal name fails quoting the id", async () => {
    const out = openOut();
    try {
      const writeVirtualTypes = fnOf(await loadVirtualTypes(), "writeVirtualTypes");
      writeVirtualTypes(out);
      const diagnostics = tsc(out, [join(out, "virtual.d.ts"), join(fixture, "internal.ts")]);
      expect(diagnostics).toHaveLength(2);
      const [named, side] = diagnostics;
      // tsc names the near miss `getWasmModule`, so the code is TS2724 (TS2305 when no name is close).
      expect(named?.code).toBe("TS2724");
      expect(named?.message).toContain("#gwen/core");
      expect(named?.message).toContain("getWasmBridge");
      expect(side?.code).toBe("TS2882");
      expect(side?.message).toContain("#gwen/internal");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("tsconfig.base paths map the ids to core sources", () => {
    const compilerOptions = readJson(join(repoRoot, "tsconfig.base.json"))["compilerOptions"];
    const paths = Object.fromEntries(
      Object.entries(Object(Reflect.get(Object(compilerOptions), "paths"))),
    );
    const source: Record<string, string> = {
      "@gwenjs/core": "./packages/core/src/index.ts",
      "@gwenjs/core/bridge": "./packages/core/src/bridge/index.ts",
      "@gwenjs/core/system": "./packages/core/src/system/index.ts",
      "@gwenjs/core/actor": "./packages/core/src/actor/index.ts",
      "@gwenjs/core/scene": "./packages/core/src/scene/index.ts",
      "@gwenjs/core/tween": "./packages/core/src/tween/index.ts",
    };
    expect(ENGINE_ENTRIES.map((entry) => entry.target).sort()).toEqual(Object.keys(source).sort());
    for (const entry of ENGINE_ENTRIES) {
      expect(paths[entry.id], entry.id).toEqual([source[entry.target]]);
    }
  });
});

/** A fresh empty folder under the system temp dir. */
function realTmp(): string {
  return mkdtempSync(join(tmpdir(), "gwen-virtual-types-"));
}
