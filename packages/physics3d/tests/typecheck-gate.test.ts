import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as ts from "typescript";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(packageDir, "../..");
const testsConfigPath = join(packageDir, "tsconfig.tests.json");

const TYPECHECK_STEP = "pnpm --filter @gwenjs/physics3d exec tsc --noEmit -p tsconfig.tests.json";

const COMPILER_OPTIONS = {
  composite: false,
  declaration: false,
  declarationMap: false,
  sourceMap: false,
  noEmit: true,
  skipLibCheck: true,
  types: ["vitest/globals", "node"],
};

/** The only paths the tests config may exclude: no test file is among them. */
const EXCLUDE = ["tests/fixtures", "tests/types-compat", "tests/types/**/*.test-d.ts"];

/** Every `*.test.ts` under `dir`, but the folders the config may exclude. */
function testFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "fixtures" || entry.name === "types-compat") continue;
      found.push(...testFiles(path));
    } else if (entry.name.endsWith(".test.ts")) {
      found.push(path);
    }
  }
  return found.sort();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(parsed)) return {};
  return parsed;
}

function readTestsConfig(): { error: boolean; config: Record<string, unknown> } {
  const read = ts.readConfigFile(testsConfigPath, ts.sys.readFile);
  const raw: unknown = read.config;
  return { error: read.error !== undefined, config: isRecord(raw) ? raw : {} };
}

describe("physics3d tests typecheck", () => {
  it("root typecheck script type-checks the physics3d tests", () => {
    const root = readJson(join(repoRoot, "package.json"));
    const scripts = root["scripts"];
    expect(isRecord(scripts)).toBe(true);
    if (!isRecord(scripts)) return;
    expect(scripts["typecheck"]).toContain(TYPECHECK_STEP);
  });

  it("tests tsconfig has the pinned compiler options and includes", () => {
    const read = readTestsConfig();
    expect(read.error).toBe(false);
    expect(read.config["extends"]).toBe("../../tsconfig.base.json");
    expect(read.config["compilerOptions"]).toEqual(COMPILER_OPTIONS);
    expect(read.config["include"]).toEqual(["src", "tests", "bench/alloc"]);
  });

  it("the 3D test typecheck includes the allocation gates", () => {
    const read = readTestsConfig();
    expect(read.error).toBe(false);
    const include = read.config["include"];
    expect(Array.isArray(include) ? include : []).toContain("bench/alloc");
    expect(existsSync(join(packageDir, "bench", "alloc", "physics3d-service.gate.ts"))).toBe(true);
  });

  it("tests tsconfig excludes no test file", () => {
    const read = readTestsConfig();
    expect(read.error).toBe(false);
    expect(read.config["exclude"]).toEqual(EXCLUDE);

    const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, packageDir);
    const covered = new Set(parsed.fileNames.map((file) => relative(packageDir, file)));
    const missing = testFiles(join(packageDir, "tests"))
      .map((file) => relative(packageDir, file))
      .filter((file) => !covered.has(file));
    expect(missing).toEqual([]);
  });

  it("physics3d declares the node types devDependency", () => {
    const pkg = readJson(join(packageDir, "package.json"));
    const dev = pkg["devDependencies"];
    expect(isRecord(dev)).toBe(true);
    if (!isRecord(dev)) return;
    const spec = dev["@types/node"];
    expect(typeof spec).toBe("string");
    if (typeof spec !== "string") return;
    expect(spec.length).toBeGreaterThan(0);

    const lock = readFileSync(join(repoRoot, "pnpm-lock.yaml"), "utf8");
    const start = lock.indexOf("\n  packages/physics3d:\n");
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = lock.slice(start + 1);
    const next = rest.indexOf("\n  packages/", 1);
    const section = next === -1 ? rest : rest.slice(0, next);
    expect(section).toContain("\n      '@types/node':\n");
  });

  it("tsc on the tests tsconfig reports no error", () => {
    const tscJs = createRequire(import.meta.url).resolve("typescript/lib/tsc.js");
    const result = spawnSync(
      process.execPath,
      [tscJs, "--noEmit", "-p", testsConfigPath, "--pretty", "false"],
      { cwd: packageDir, encoding: "utf8", timeout: 180_000 },
    );
    const stdout = typeof result.stdout === "string" ? result.stdout : "";
    const stderr = typeof result.stderr === "string" ? result.stderr : "";
    const errors = `${stdout}\n${stderr}`.split("\n").filter((line) => line.includes("error TS"));
    expect(errors).toEqual([]);
    expect(result.status).toBe(0);

    const helperPath = join(packageDir, "tests/support/no-stored-velocity.ts");
    const helper = existsSync(helperPath) ? readFileSync(helperPath, "utf8") : "";
    expect(helper).toContain("as Vec3");
    expect(helper).toContain(
      "// boundary: an inactive body has no stored velocity; the composable maps that to zero",
    );
  }, 180_000);
});
