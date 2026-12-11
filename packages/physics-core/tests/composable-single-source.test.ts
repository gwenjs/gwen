/**
 * The three callback composables have one definition. The 2D and 3D entries re-export it.
 * The scan reads sources: physics-core may not import the dimension packages.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packagesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NAMES = ["onContact", "onSensorEnter", "onSensorExit"] as const;

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(full));
    else if (entry.name.endsWith(".ts")) found.push(full);
  }
  return found;
}

/** The names `src/index.ts` of `pkg` re-exports from `@gwenjs/physics-core`. */
function reexported(pkg: string): string[] {
  const text = readFileSync(path.join(packagesRoot, pkg, "src", "index.ts"), "utf8");
  const names: string[] = [];
  for (const match of text.matchAll(
    /export\s*\{([^}]*)\}\s*from\s*["']@gwenjs\/physics-core["']/g,
  )) {
    for (const name of (match[1] ?? "").split(",")) names.push(name.trim());
  }
  return names;
}

/** Files of `pkg` src that define a function with one of the three names. */
function definitions(pkg: string): string[] {
  const found: string[] = [];
  for (const file of sourceFiles(path.join(packagesRoot, pkg, "src"))) {
    const text = readFileSync(file, "utf8");
    for (const name of NAMES) {
      if (new RegExp(`\\bfunction\\s+${name}\\b`).test(text)) {
        found.push(`${path.relative(packagesRoot, file)}: ${name}`);
      }
    }
  }
  return found;
}

describe("composable single source", () => {
  it("the 2D and 3D entries re-export the base functions", () => {
    for (const pkg of ["physics2d", "physics3d"]) {
      expect(reexported(pkg), `${pkg} re-exports`).toEqual(expect.arrayContaining([...NAMES]));
      expect(definitions(pkg), `${pkg} definitions`).toEqual([]);
    }
  });
});
