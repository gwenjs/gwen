import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(testsDir, "../../..");
const SELF = "real-path.test.ts";

// Built from parts so this file holds none of the forbidden tokens it looks for.
const MOCK_CALL = new RegExp(["vi", "mock\\b"].join("\\."));
const FN_CALL = new RegExp(["vi", "fn\\b"].join("\\."));
const CORE_MOCK = new RegExp(["vi", "mock\\(\\s*[\"']#gwen/core[\"']"].join("\\."));
const SIBLING_SRC = /(\.\.\/)+(core|physics-core)\/src\//;
const SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g;

/** The composable tests the allowlist let mock, plus the bulk-operations test. */
const MOCK_FREE = [
  "bulk-operations.test.ts",
  "composables/use-box-collider.test.ts",
  "composables/use-bulk-static-boxes.test.ts",
  "composables/use-capsule-collider.test.ts",
  "composables/use-convex-collider.test.ts",
  "composables/use-dynamic-body.test.ts",
  "composables/use-heightfield-collider.test.ts",
  "composables/use-kinematic-body.test.ts",
  "composables/use-mesh-collider.test.ts",
  "composables/use-sphere-collider.test.ts",
  "composables/use-static-body.test.ts",
];

function sources(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sources(path));
    else if (entry.name.endsWith(".ts") && entry.name !== SELF) found.push(path);
  }
  return found.sort();
}

describe("physics3d tests run on the real path", () => {
  it("no physics3d test mocks core or imports a sibling src", () => {
    const offences: string[] = [];
    for (const path of sources(testsDir)) {
      const name = relative(testsDir, path);
      const text = readFileSync(path, "utf8");
      if (CORE_MOCK.test(text)) offences.push(`${name}: mocks #gwen/core`);
      for (const match of text.matchAll(SPECIFIER)) {
        const specifier = match[1] ?? "";
        if (SIBLING_SRC.test(specifier)) offences.push(`${name}: imports ${specifier}`);
      }
    }
    for (const name of MOCK_FREE) {
      const text = readFileSync(join(testsDir, name), "utf8");
      if (MOCK_CALL.test(text)) offences.push(`${name}: mock call`);
      if (FN_CALL.test(text)) offences.push(`${name}: fn call`);
    }
    expect(offences).toEqual([]);
  });

  it("baseline holds no physics3d test row to core or physics-core", () => {
    const parsed: unknown = JSON.parse(
      readFileSync(join(repoRoot, "architecture/baseline.json"), "utf8"),
    );
    const entries: unknown =
      typeof parsed === "object" && parsed !== null && "entries" in parsed ? parsed.entries : [];
    const rows: unknown[] = Array.isArray(entries) ? entries : [];
    const offences: string[] = [];
    for (const row of rows) {
      if (typeof row !== "object" || row === null) continue;
      const file: unknown = "file" in row ? row.file : undefined;
      const to: unknown = "to" in row ? row.to : undefined;
      if (typeof file !== "string" || typeof to !== "string") continue;
      if (!file.startsWith("packages/physics3d/tests/")) continue;
      if (to === "@gwenjs/core" || to === "@gwenjs/physics-core") offences.push(`${file} -> ${to}`);
    }
    expect(offences).toEqual([]);
  });
});
