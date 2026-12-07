import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const coreRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const vitestBin = join(coreRoot, "node_modules", ".bin", "vitest");

/** tsconfig.test.json is JSONC. Drop comments before JSON.parse. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function includePaths(source: string): string[] {
  const parsed: unknown = JSON.parse(stripComments(source));
  if (typeof parsed !== "object" || parsed === null || !("include" in parsed)) {
    return [];
  }
  const include = parsed.include;
  if (!Array.isArray(include)) return [];
  return include.filter((item): item is string => typeof item === "string");
}

function benchEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("VITEST")) delete env[key];
  }
  return env;
}

describe("layout bench", () => {
  it(
    "layout.bench.ts runs to completion under vitest bench",
    async () => {
      const code = await new Promise<number | null>((resolve) => {
        execFile(
          process.execPath,
          [vitestBin, "bench", "--run", "bench/layout.bench.ts"],
          { cwd: coreRoot, env: benchEnv() },
          (error) => {
            resolve(error === null ? 0 : typeof error.code === "number" ? error.code : null);
          },
        );
      });
      expect(code).toBe(0);
    },
    60_000,
  );

  it("tsconfig.test.json includes both layout bench files", () => {
    const raw = readFileSync(join(coreRoot, "tsconfig.test.json"), "utf8");
    expect(includePaths(raw)).toEqual(
      expect.arrayContaining(["bench/layout.bench.ts", "bench/layout-bench.test.ts"]),
    );
  });
});
