/**
 * No test, bench or fixture of any package imports the `@gwenjs/core/internal` entry or the
 * `packages/core/src/internal` module. A name with no production importer has no public home.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const packagesDir = join(repoRoot, "packages");
const coreInternalSrc = join(packagesDir, "core", "src", "internal");
const SOURCE_FILE = /\.(?:[cm]?[jt]s|tsx)$/;
const SKIPPED_DIRS = new Set(["node_modules", "dist", ".turbo", "coverage"]);

/** Files whose hits are strings (source fixtures, compile snippets), not imports. */
const ALLOW_LIST: readonly string[] = [
  "packages/core/tests/entries/no-internal-importer.test.ts",
  "packages/integration/tests/integration-wasm/core-imports.test.ts",
  "packages/physics2d/tests/composables/entity-id-public.test.ts",
  "packages/physics3d/tests/composables/entity-id-public.test.ts",
  "packages/physics3d/tests/types/core-internal-no-3d-export.test.ts",
  "packages/plugin-conformance/tests/imports.test.ts",
];

/** One pattern per import form; group 1 is the specifier. */
const FORMS: ReadonlyArray<{ form: string; pattern: RegExp }> = [
  { form: "static import", pattern: /\bimport\s+(?:type\s+)?[^"';()]*?\bfrom\s*["']([^"']+)["']/g },
  { form: "side-effect import", pattern: /\bimport\s*["']([^"']+)["']/g },
  { form: "export from", pattern: /\bexport\s+(?:type\s+)?[^"';()]*?\bfrom\s*["']([^"']+)["']/g },
  { form: "import()", pattern: /\bimport\s*\(\s*["']([^"']+)["']/g },
  { form: "load()", pattern: /\bload\s*\(\s*["']([^"']+)["']/g },
  { form: "require()", pattern: /\brequire\s*\(\s*["']([^"']+)["']/g },
];

function isCoreInternal(specifier: string, file: string): boolean {
  if (specifier === "@gwenjs/core/internal") return true;
  if (!specifier.startsWith(".")) return false;
  const target = resolve(dirname(file), specifier);
  return (
    target === coreInternalSrc ||
    target === `${coreInternalSrc}.js` ||
    target === `${coreInternalSrc}.ts`
  );
}

/** The forms of the internal-entry imports found in `source`, for a file at `file`. */
function internalImports(source: string, file: string): string[] {
  const found: string[] = [];
  for (const { form, pattern } of FORMS) {
    for (const match of source.matchAll(pattern)) {
      if (isCoreInternal(match[1] ?? "", file)) found.push(form);
    }
  }
  return found;
}

function allowed(file: string): boolean {
  return ALLOW_LIST.includes(relative(repoRoot, file));
}

function hitsIn(source: string, file: string): string[] {
  return allowed(file) ? [] : internalImports(source, file);
}

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(full));
    else if (SOURCE_FILE.test(entry.name)) files.push(full);
  }
  return files;
}

function trackedFiles(): string[] {
  const files: string[] = [];
  for (const pkg of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue;
    for (const area of ["tests", "bench"]) {
      try {
        files.push(...sourceFiles(join(packagesDir, pkg.name, area)));
      } catch {
        // the package has no such directory
      }
    }
  }
  return files;
}

describe("the internal entry has no importer outside src", () => {
  it("no test, bench or fixture imports the internal entry", () => {
    const coreTest = join(packagesDir, "core", "tests", "x.test.ts");
    const physicsTest = join(packagesDir, "physics2d", "tests", "x.test.ts");
    const flagged = (source: string, file = coreTest): string[] => hitsIn(source, file);

    expect(flagged('import { a } from "@gwenjs/core/internal";')).toEqual(["static import"]);
    expect(flagged('export { a } from "@gwenjs/core/internal";')).toEqual(["export from"]);
    expect(flagged('const m = await import("@gwenjs/core/internal");')).toEqual(["import()"]);
    expect(flagged('const m = require("@gwenjs/core/internal");')).toEqual(["require()"]);
    expect(flagged('import "@gwenjs/core/internal";')).toEqual(["side-effect import"]);
    expect(flagged('const m = await load("@gwenjs/core/internal");')).toEqual(["load()"]);
    expect(flagged('import { a } from "../src/internal";')).toEqual(["static import"]);
    expect(flagged('import { a } from "../src/internal.js";')).toEqual(["static import"]);
    expect(flagged('import { a } from "../src/internal.ts";')).toEqual(["static import"]);
    expect(flagged('import { a } from "../src/internal";', physicsTest)).toEqual([]);
    expect(flagged('expect(text.includes("@gwenjs/core/internal")).toBe(false);')).toEqual([]);
    expect(
      flagged(
        'import { a } from "@gwenjs/core/internal";',
        join(packagesDir, "physics3d", "tests", "types", "core-internal-no-3d-export.test.ts"),
      ),
    ).toEqual([]);

    const dead = ALLOW_LIST.filter(
      (file) =>
        internalImports(readFileSync(join(repoRoot, file), "utf8"), join(repoRoot, file)).length ===
        0,
    );
    expect(dead).toEqual([]);

    const offenders = trackedFiles()
      .filter((file) => hitsIn(readFileSync(file, "utf8"), file).length > 0)
      .map((file) => relative(repoRoot, file))
      .sort();
    expect(offenders).toEqual([]);
  });
});
