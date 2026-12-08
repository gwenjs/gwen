/**
 * @file `@gwenjs/kit` depends on `@gwenjs/schema` only (P-76-5).
 */

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const tscBin = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");
const kitRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface ManifestDeps {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  for (const entry of Object.values(value)) {
    if (typeof entry !== "string") return false;
  }
  return true;
}

function gwenKeys(field: unknown): string[] {
  if (!isRecord(field)) return [];
  return Object.keys(field).filter((key) => key.startsWith("@gwenjs/"));
}

function isExecFailure(
  value: unknown,
): value is { status: number; stdout: string; stderr: string } {
  if (typeof value !== "object" || value === null || !("status" in value)) return false;
  return typeof value.status === "number";
}

describe("kit package dependencies", () => {
  it("kit package.json lists @gwenjs/schema as its only @gwenjs dependency", () => {
    const manifest = JSON.parse(
      readFileSync(path.join(kitRoot, "package.json"), "utf8"),
    ) as ManifestDeps;
    const keys = [
      ...gwenKeys(manifest.dependencies),
      ...gwenKeys(manifest.devDependencies),
      ...gwenKeys(manifest.peerDependencies),
    ];
    expect(keys).toEqual(["@gwenjs/schema"]);
  });

  it("kit's isolated type graph contains no core file", () => {
    const project = path.join(kitRoot, "tsconfig.isolated.json");
    let status = 0;
    let stdout = "";
    try {
      stdout = execFileSync(
        process.execPath,
        [tscBin, "-p", project, "--noEmit", "--listFiles", "--pretty", "false"],
        { encoding: "utf8" },
      );
    } catch (error) {
      if (!isExecFailure(error)) throw error;
      status = error.status;
      stdout = typeof error.stdout === "string" ? error.stdout : "";
    }
    expect(status).toBe(0);
    const coreFiles = stdout.split("\n").filter((line) => line.includes("/packages/core/"));
    expect(coreFiles).toEqual([]);
  }, 120_000);
});
