import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const WASM_FOLDER = join("tests", "integration-wasm");

interface TestScope {
  include: string[];
  exclude: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The paths of a string list of a parsed tsconfig; an absent or malformed list reads as empty. */
function pathsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const items: unknown[] = value;
  return items.flatMap((item) => (typeof item === "string" ? [normalize(item)] : []));
}

/** Reads `include` and `exclude` of `tsconfig.test.json` (comments allowed). */
function readScope(): TestScope {
  const read = ts.readConfigFile(join(packageDir, "tsconfig.test.json"), ts.sys.readFile);
  expect(read.error).toBeUndefined();
  const config: unknown = read.config;
  if (!isRecord(config)) return { include: [], exclude: [] };
  return { include: pathsOf(config["include"]), exclude: pathsOf(config["exclude"]) };
}

/** True when `path` is `folder` or lies under it. */
function isUnder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + sep);
}

/** The `.test.ts` files under one included path, relative to the package. */
function testFilesUnder(path: string): string[] {
  const absolute = join(packageDir, path);
  if (!existsSync(absolute)) return [];
  if (statSync(absolute).isFile()) return path.endsWith(".test.ts") ? [path] : [];
  return readdirSync(absolute, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".test.ts"))
    .map((file) => relative(packageDir, join(absolute, file)));
}

describe("physics2d tsconfig.test.json scope", () => {
  it("the 2D test typecheck includes the real-WASM folder", () => {
    const { include } = readScope();
    expect(include).toContain(WASM_FOLDER);
    expect(include).toContain(join("tests", "types"));
  });

  it("the 2D test typecheck includes the allocation gates", () => {
    const { include } = readScope();
    expect(include).toContain(join("bench", "alloc"));
    expect(existsSync(join(packageDir, "bench", "alloc", "physics2d-service.gate.ts"))).toBe(true);
  });

  it("every excluded path exists under an included real-WASM folder", () => {
    const { include, exclude } = readScope();
    expect(include.some((path) => isUnder(WASM_FOLDER, path))).toBe(true);
    const bad = exclude.filter(
      (path) => !existsSync(join(packageDir, path)) || !isUnder(path, WASM_FOLDER),
    );
    expect(bad).toEqual([]);
  });

  it("the included folders hold a real-WASM test file and a second read gives the same scope", () => {
    const first = readScope();
    const files = first.include.flatMap(testFilesUnder);
    expect(files.filter((file) => isUnder(file, WASM_FOLDER)).length).toBeGreaterThanOrEqual(1);
    expect(readScope()).toEqual(first);
  });
});
