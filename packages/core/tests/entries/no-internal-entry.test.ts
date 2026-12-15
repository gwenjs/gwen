/**
 * The `@gwenjs/core/internal` entry is gone: no `exports` key, no snapshot block, no tsconfig
 * path, no source file. `GwenCoreGlueFactoryModule` is a type of the root entry.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

describe("core has no internal entry", () => {
  it("exports has no ./internal", () => {
    const manifest = readJson(`${coreDir}package.json`);
    const keys =
      isRecord(manifest) && isRecord(manifest.exports) ? Object.keys(manifest.exports) : [];
    expect(keys).not.toContain("./internal");
  });

  it("snapshot has no ./internal block", () => {
    const snapshot = readJson(`${coreDir}public-api.snap.json`);
    expect(isRecord(snapshot) ? Object.keys(snapshot) : []).not.toContain("./internal");
  });

  it("tsconfig paths has no internal", () => {
    const tsconfig = readJson(`${repoRoot}tsconfig.base.json`);
    const options = isRecord(tsconfig) ? tsconfig.compilerOptions : undefined;
    const paths = isRecord(options) && isRecord(options.paths) ? Object.keys(options.paths) : [];
    expect(paths).not.toContain("@gwenjs/core/internal");
  });

  it("src/internal.ts does not exist", () => {
    expect(existsSync(`${coreDir}src/internal.ts`)).toBe(false);
  });

  it("root exports GwenCoreGlueFactoryModule", () => {
    const snapshot = readJson(`${coreDir}public-api.snap.json`);
    const root = isRecord(snapshot) ? new Map(Object.entries(snapshot)).get(".") : undefined;
    expect(isRecord(root) ? root.types : undefined).toContain("GwenCoreGlueFactoryModule");
  });
});
