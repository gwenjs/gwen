/**
 * The guard and the owner record live once, in physics-core. These scans read the source of the
 * two dimension packages.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packagesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(full));
    else if (entry.name.endsWith(".ts")) found.push(full);
  }
  return found;
}

/** The lines of every file of `pkg` src that match `pattern`, comments stripped. */
function hits(pkg: string, pattern: RegExp): string[] {
  const found: string[] = [];
  for (const file of sourceFiles(path.join(packagesRoot, pkg, "src"))) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      const code = line.replace(/\/\/.*$/, "");
      if (/^\s*(\/?\*)/.test(code)) return;
      if (pattern.test(code)) found.push(`${path.relative(packagesRoot, file)}:${index + 1}`);
    });
  }
  return found;
}

describe("one owner guard", () => {
  it("no owner lookup outside core", () => {
    const patterns = [
      /\.isAlive\(/,
      /ownerChangedSinceStep\.has\(/,
      /\bsameEntity\(/,
      /\.entityId\s*(===|!==)/,
      /ownerBySlot\.get\([^)]*\)\s*(===|!==)/,
    ];
    for (const pkg of ["physics2d", "physics3d"]) {
      for (const pattern of patterns) {
        expect(hits(pkg, pattern), `${pkg} ${pattern}`).toEqual([]);
      }
    }
  });

  it("physics3d writes the owner only in entity-owner", () => {
    const writes = /\b(bodyByEntity|ownerBySlot)\.(set|delete|clear)\(/;
    const outside = hits("physics3d", writes).filter(
      (hit) => !hit.startsWith("physics3d/src/plugin/entity-owner.ts:"),
    );
    expect(outside).toEqual([]);
  });
});
