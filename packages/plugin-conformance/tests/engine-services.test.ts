import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { checkPluginPackage, ConformanceErrorCodes } from "@gwenjs/plugin-conformance";
import type { ConformanceReport } from "@gwenjs/plugin-conformance";
import { FRAMEWORK_PROVIDES_KEYS } from "../src/framework-entries.generated.js";
import { fixtureOpener, SLOW_TEST_MS, writeDeep, writeSource } from "./helpers/fixture.js";

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "../scripts/generate-framework-entries.mjs");
const openFixture = fixtureOpener();

/** `<file>:<line> <message>` of each augment finding, in report order. */
function augmentSites(report: ConformanceReport): string[] {
  return report.findings
    .filter((finding) => finding.code === ConformanceErrorCodes.AUGMENT_TARGET)
    .map((finding) => `${finding.file}:${finding.line} ${finding.message}`);
}

/** Source text that adds `members` to `interface <name>` of `@gwenjs/schema`. */
function augmentation(name: string, ...members: string[]): string {
  return [
    "export {};",
    'declare module "@gwenjs/schema" {',
    `  interface ${name} {`,
    ...members.map((member) => `    ${member}`),
    "  }",
    "}",
    "",
  ].join("\n");
}

async function checkWith(edit: (root: string) => Promise<void>): Promise<readonly string[]> {
  const fixture = await openFixture();
  await edit(fixture.root);
  return augmentSites(await checkPluginPackage({ root: fixture.root, profile: "plugin" }));
}

async function withTree<T>(body: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), "gwen-conformance-engine-services-"));
  try {
    return await body(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function writeSrc(root: string, relative: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), text);
}

interface ScriptResult {
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
}

async function runScript(args: readonly string[]): Promise<ScriptResult> {
  try {
    const { stdout } = await run(process.execPath, [script, ...args]);
    return { code: 0, stderr: "", stdout };
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      typeof error.code === "number" &&
      "stderr" in error &&
      typeof error.stderr === "string"
    ) {
      return { code: error.code, stderr: error.stderr, stdout: "" };
    }
    throw error;
  }
}

/** The `FRAMEWORK_PROVIDES_KEYS` lines of the generated text, as `key: owner` pairs. */
function providesLines(stdout: string): string[] {
  const start = stdout.indexOf("export const FRAMEWORK_PROVIDES_KEYS");
  return stdout
    .slice(start)
    .split("\n")
    .slice(1)
    .filter((line) => line.startsWith("  "))
    .map((line) => line.trim().replace(/,$/, ""));
}

describe("engine services", () => {
  it("reports a plugin that declares an engine key", { timeout: SLOW_TEST_MS }, async () => {
    const message = (key: string): string =>
      `GwenEngineServices key "${key}" is engine-owned and cannot be declared by a plugin`;

    expect(
      await checkWith((root) =>
        writeSource(root, "src/a.ts", augmentation("GwenEngineServices", "mine: number;")),
      ),
    ).toEqual([`src/a.ts:4 ${message("mine")}`]);

    // `memory` is also a framework key: the engine-owned message wins, one finding only.
    expect(
      await checkWith((root) =>
        writeSource(root, "src/a.ts", augmentation("GwenEngineServices", "memory: number;")),
      ),
    ).toEqual([`src/a.ts:4 ${message("memory")}`]);

    expect(
      await checkWith((root) => writeSource(root, "src/a.ts", augmentation("GwenEngineServices"))),
    ).toEqual([]);

    expect(
      await checkWith((root) =>
        writeDeep(root, "tests/x.test.ts", augmentation("GwenEngineServices", "mine: number;")),
      ),
    ).toEqual([`tests/x.test.ts:4 ${message("mine")}`]);

    expect(
      await checkWith((root) =>
        writeSource(root, "src/a.ts", augmentation("GwenProvides", "memory: number;")),
      ),
    ).toEqual(['src/a.ts:4 GwenProvides key "memory" is already declared by @gwenjs/schema']);
  });

  it("reads GwenEngineServices keys into the provides table", async () => {
    // A5: the generator reads `interface GwenEngineServices` of schema and of core.
    await withTree(async (root) => {
      await writeSrc(
        root,
        "schema/src/plugin.ts",
        "export interface GwenEngineServices {\n  logger: number;\n}\n",
      );
      await writeSrc(
        root,
        "core/src/bus.ts",
        'declare module "@gwenjs/schema" {\n  interface GwenEngineServices {\n    errors: number;\n  }\n}\nexport {};\n',
      );
      const result = await runScript(["--stdout", "--packages", root]);
      expect(result.code).toBe(0);
      expect(providesLines(result.stdout)).toEqual([
        'errors: "@gwenjs/core"',
        'logger: "@gwenjs/schema"',
      ]);
    });

    // A5: one key declared by both packages is an error that names both owners.
    await withTree(async (root) => {
      await writeSrc(
        root,
        "schema/src/plugin.ts",
        "export interface GwenEngineServices {\n  logger: number;\n}\n",
      );
      await writeSrc(
        root,
        "core/src/bus.ts",
        'declare module "@gwenjs/schema" {\n  interface GwenEngineServices {\n    logger: number;\n  }\n}\nexport {};\n',
      );
      const result = await runScript(["--stdout", "--packages", root]);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("declared by @gwenjs/core and @gwenjs/schema");
    });

    // A6: the committed table.
    for (const key of ["logger", "introspection", "transform:2d", "transform:3d"]) {
      expect(FRAMEWORK_PROVIDES_KEYS[key]).toBe("@gwenjs/schema");
    }
    for (const key of ["errors", "memory"]) {
      expect(FRAMEWORK_PROVIDES_KEYS[key]).toBe("@gwenjs/schema");
    }
    expect(FRAMEWORK_PROVIDES_KEYS["wasm:bridge"]).toBe("@gwenjs/core");
  });
});
