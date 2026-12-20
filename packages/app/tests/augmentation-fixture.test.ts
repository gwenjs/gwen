import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const tscBin = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");
const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureRoot = path.join(here, "fixtures", "augment-project");
const fixturesDir = path.join(here, "fixtures");

interface HooksSource {
  exportNames: string[];
  importPath: string;
}

function isHooksGenerator(value: unknown): value is (sources: HooksSource[]) => string {
  return typeof value === "function";
}

/**
 * Dev and prod vitest projects run this file at the same time. Each run copies
 * the fixture to its own sibling so one `finally` cannot delete the other's `.gwen`.
 */
function copyFixtureRun(): string {
  const runDir = path.join(fixturesDir, `run-${randomUUID()}`);
  cpSync(fixtureRoot, runDir, {
    recursive: true,
    filter: (source) => path.basename(source) !== ".gwen",
  });
  return runDir;
}

/**
 * `@gwenjs/vite` does not export `generateHooksDts` (packages/vite/src/index.ts).
 * The vite tests import `packages/vite/src/plugins/hooks.ts` by relative path.
 */
async function writeHooksDts(runDir: string): Promise<void> {
  const href = new URL("../../vite/src/plugins/hooks.ts", import.meta.url).href;
  const loaded: unknown = await import(href);
  if (typeof loaded !== "object" || loaded === null || !("generateHooksDts" in loaded)) {
    throw new Error("packages/vite/src/plugins/hooks.ts does not export generateHooksDts");
  }
  const generate = loaded.generateHooksDts;
  if (!isHooksGenerator(generate)) {
    throw new Error("generateHooksDts is not a function");
  }
  const gwenDir = path.join(runDir, ".gwen");
  mkdirSync(gwenDir, { recursive: true });
  writeFileSync(
    path.join(gwenDir, "hooks.d.ts"),
    generate([{ exportNames: ["fixtureHooks"], importPath: "../src/hooks" }]),
  );
}

function isExecFailure(
  value: unknown,
): value is { status: number; stdout: string; stderr: string } {
  if (typeof value !== "object" || value === null || !("status" in value)) return false;
  return typeof value.status === "number";
}

function runTsc(projectDir: string): { status: number; stdout: string } {
  const project = path.join(projectDir, "tsconfig.json");
  try {
    const stdout = execFileSync(process.execPath, [tscBin, "-p", project, "--pretty", "false"], {
      encoding: "utf8",
    });
    return { status: 0, stdout };
  } catch (error) {
    if (!isExecFailure(error)) throw error;
    const stdout = typeof error.stdout === "string" ? error.stdout : "";
    return { status: error.status, stdout };
  }
}

function runTscProject(projectFile: string): { status: number; stdout: string } {
  try {
    const stdout = execFileSync(
      process.execPath,
      [tscBin, "-p", projectFile, "--noEmit", "--listFiles", "--pretty", "false"],
      { encoding: "utf8" },
    );
    return { status: 0, stdout };
  } catch (error) {
    if (!isExecFailure(error)) throw error;
    const stdout = typeof error.stdout === "string" ? error.stdout : "";
    return { status: error.status, stdout };
  }
}

/**
 * A project of its own beside `bad/`: one source file, the shared `src` and the generated hooks
 * declaration. `listFiles` lets a case check which packages the program holds.
 */
function writeOwnProject(runDir: string, name: string, file: string, source: string): string {
  const projectDir = path.join(runDir, name);
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    path.join(projectDir, "tsconfig.json"),
    JSON.stringify({
      extends: "../../../../../../tsconfig.base.json",
      compilerOptions: { noEmit: true, types: ["node"] },
      include: ["../src", "../.gwen/hooks.d.ts", file],
    }),
  );
  writeFileSync(path.join(projectDir, file), source);
  return projectDir;
}

function errorLines(stdout: string, file: string, code: string): string[] {
  return stdout
    .split("\n")
    .filter((line) => line.includes(`${file}(`) && line.includes(`error ${code}:`));
}

describe("schema augmentation fixture", () => {
  it("a project that augments @gwenjs/schema type-checks against core, app and vite", async () => {
    const runDir = copyFixtureRun();
    try {
      await writeHooksDts(runDir);
      const result = runTsc(runDir);
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("");
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("the plugin file type-checks with core absent from the type graph", async () => {
    const runDir = copyFixtureRun();
    try {
      // The shared fixture hooks module imports `@gwenjs/core`. This case only
      // needs the hook map so the generated augmentation can name `game:over`.
      writeFileSync(
        path.join(runDir, "src", "hooks.ts"),
        'export const fixtureHooks = {\n  "game:over": (_score: number) => {},\n};\n',
      );
      await writeHooksDts(runDir);
      const result = runTscProject(path.join(runDir, "tsconfig.kit.json"));
      expect(result.status).toBe(0);
      const coreFiles = result.stdout
        .split("\n")
        .filter((line) => line.includes("/packages/core/"));
      expect(coreFiles).toEqual([]);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("a wrong service type in the fixture is a type error", async () => {
    const runDir = copyFixtureRun();
    try {
      await writeHooksDts(runDir);
      const result = runTsc(path.join(runDir, "bad"));
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain("wrong.ts");
      expect(result.stdout).toContain("TS2322");
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("a top-level fixture section is TS2353 in its own project", async () => {
    const runDir = copyFixtureRun();
    try {
      await writeHooksDts(runDir);
      const projectDir = writeOwnProject(
        runDir,
        "section",
        "top-level.ts",
        [
          'import { defineConfig } from "@gwenjs/app";',
          "",
          "export const config = defineConfig({ fixture: { level: 1 } });",
          "",
        ].join("\n"),
      );
      const result = runTsc(projectDir);
      expect(result.status).not.toBe(0);
      expect(errorLines(result.stdout, "top-level.ts", "TS2353")).toHaveLength(1);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("a wrong option type in the fixture module call is TS2322", async () => {
    const runDir = copyFixtureRun();
    try {
      await writeHooksDts(runDir);
      const projectDir = writeOwnProject(
        runDir,
        "call",
        "wrong-call.ts",
        [
          'import { defineConfig } from "@gwenjs/app";',
          'import fixture from "../src/module";',
          "",
          'export const config = defineConfig({ modules: [fixture({ level: "high" })] });',
          "",
        ].join("\n"),
      );
      const result = runTsc(projectDir);
      expect(result.status).not.toBe(0);
      expect(errorLines(result.stdout, "wrong-call.ts", "TS2322")).toHaveLength(1);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("a top-level viewports section type-checks with renderer-core absent", async () => {
    const runDir = copyFixtureRun();
    try {
      const projectDir = path.join(runDir, "viewports");
      mkdirSync(projectDir, { recursive: true });
      writeFileSync(
        path.join(projectDir, "tsconfig.json"),
        JSON.stringify({
          extends: "../../../../../../tsconfig.base.json",
          compilerOptions: { noEmit: true, skipLibCheck: true, types: ["node"] },
          include: ["viewports.ts"],
        }),
      );
      writeFileSync(
        path.join(projectDir, "viewports.ts"),
        [
          'import { defineConfig } from "@gwenjs/app";',
          "",
          "export const config = defineConfig({",
          "  viewports: { p1: { x: 0, y: 0, width: 0.5, height: 1 } },",
          "});",
          "",
        ].join("\n"),
      );
      const result = runTscProject(path.join(projectDir, "tsconfig.json"));
      const rendererFiles = result.stdout
        .split("\n")
        .filter((line) => line.includes("/packages/renderer-core/"));
      expect(rendererFiles).toEqual([]);
      expect(result.stdout.split("\n").filter((line) => line.includes("error TS"))).toEqual([]);
      expect(result.status).toBe(0);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 120_000);
});
