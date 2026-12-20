import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isDirectory, repoRoot } from "../src/deprecated-walker.js";
import { jsdocHits } from "./helpers/augmentation.js";

const SKIP_DIR = new Set(["node_modules", "dist"]);

function walkSource(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue;
    const full = path.join(dir, name);
    if (isDirectory(full)) walkSource(full, out);
    else if (name.endsWith(".ts")) out.push(full);
  }
}

/** Every packages/*\/src/**\/*.ts file. */
function sourceFiles(): string[] {
  const out: string[] = [];
  const packages = path.join(repoRoot, "packages");
  for (const name of readdirSync(packages)) {
    const src = path.join(packages, name, "src");
    if (isDirectory(src)) walkSource(src, out);
  }
  return out;
}

const BAD_JSDOC = [
  "/**",
  " * Example:",
  " * ```ts",
  " * declare module '@gwenjs/core' {",
  " *   interface GwenProvides { physics2d: number }",
  " * }",
  " * ```",
  " */",
  "export const x = 1;",
].join("\n");
const SCHEMA_JSDOC = BAD_JSDOC.replace("@gwenjs/core", "@gwenjs/schema");
const APP_JSDOC = BAD_JSDOC.replace("@gwenjs/core", "@gwenjs/app");
const WASM_JSDOC = BAD_JSDOC.replace("GwenProvides", "GwenWasmModules");
const WASM_SCHEMA_JSDOC = WASM_JSDOC.replace("@gwenjs/core", "@gwenjs/schema");

describe("source JSDoc augments @gwenjs/schema", () => {
  it("the JSDoc guard flags a GwenWasmModules augmentation of @gwenjs/core", () => {
    expect(jsdocHits(WASM_JSDOC, "wasm.ts")).toEqual(["wasm.ts:4"]);
  });

  it("no JSDoc in source augments @gwenjs/core or @gwenjs/app for a contract", () => {
    // The scanner finds a bad sample and ignores good ones.
    expect(jsdocHits(BAD_JSDOC, "bad.ts")).toEqual(["bad.ts:4"]);
    expect(jsdocHits(APP_JSDOC, "app.ts")).toEqual(["app.ts:4"]);
    expect(jsdocHits(SCHEMA_JSDOC, "good.ts")).toEqual([]);
    expect(jsdocHits(WASM_SCHEMA_JSDOC, "wasm-schema.ts")).toEqual([]);

    const files = sourceFiles();
    const scanned = new Set(files.map((file) => path.relative(repoRoot, file)));
    for (const rel of [
      "packages/core/src/system/runtime/define-system.ts",
      "packages/core/src/engine/types/wasm-module.ts",
    ]) {
      expect(scanned.has(rel), `${rel} is scanned`).toBe(true);
    }
    const hits: string[] = [];
    for (const file of files) {
      hits.push(...jsdocHits(readFileSync(file, "utf8"), path.relative(repoRoot, file)));
    }
    expect(hits).toEqual([]);
  });

  it("the useService example augments @gwenjs/schema", () => {
    const source = readFileSync(
      path.join(repoRoot, "packages/core/src/system/runtime/define-system.ts"),
      "utf8",
    );
    const end = source.indexOf("export function useService");
    expect(end).toBeGreaterThan(-1);
    const block = source.slice(source.lastIndexOf("/**", end), end);
    const target = block.indexOf("declare module '@gwenjs/schema'");
    expect(target, "the example declares module '@gwenjs/schema'").toBeGreaterThan(-1);
    expect(block.indexOf("interface GwenProvides", target)).toBeGreaterThan(target);
  });
});
