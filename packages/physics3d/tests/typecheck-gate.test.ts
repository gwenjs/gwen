import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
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

const EXCLUDE = [
  "tests/fixtures",
  "tests/types-compat",
  "tests/types/**/*.test-d.ts",
  "tests/entity-api.test.ts",
  "tests/fallback.test.ts",
  "tests/wasm-backend.test.ts",
  "tests/collision-events.test.ts",
  "tests/colliders.test.ts",
  "tests/gaps.test.ts",
  "tests/compound-collider.test.ts",
  "tests/bulk-spawn.test.ts",
  "tests/composables/use-joint.test.ts",
  "tests/composables/on-sensor.test.ts",
  "tests/composables/use-mesh-collider.test.ts",
  "tests/composables/use-kinematic-body.test.ts",
  "tests/composables/use-convex-collider.test.ts",
];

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

  it("tests tsconfig excludes the fixtures and exactly the 13 large files", () => {
    const read = readTestsConfig();
    expect(read.error).toBe(false);
    expect(read.config["exclude"]).toEqual(EXCLUDE);
    for (const file of EXCLUDE) {
      if (file.includes("*") || file === "tests/types-compat") continue;
      expect(existsSync(join(packageDir, file)), file).toBe(true);
    }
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
