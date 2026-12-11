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

function recordAt(value: unknown, key: string): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || !(key in value)) return null;
  const found: unknown = Reflect.get(value, key);
  if (typeof found !== "object" || found === null) return null;
  return Object.fromEntries(Object.entries(found));
}

function keysAt(value: unknown, key: string): string[] {
  const found = recordAt(value, key);
  return found === null ? [] : Object.keys(found);
}

describe("core has no internal entry", () => {
  it("core package.json exports has no ./internal", () => {
    expect(keysAt(readJson(`${coreDir}package.json`), "exports")).not.toContain("./internal");
  });

  it("public-api snapshot has no ./internal block", () => {
    expect(
      Object.keys(
        recordAt({ snapshot: readJson(`${coreDir}public-api.snap.json`) }, "snapshot") ?? {},
      ),
    ).not.toContain("./internal");
  });

  it("tsconfig.base paths has no @gwenjs/core/internal", () => {
    const options = recordAt(readJson(`${repoRoot}tsconfig.base.json`), "compilerOptions");
    expect(keysAt(options, "paths")).not.toContain("@gwenjs/core/internal");
  });

  it("src/internal.ts does not exist", () => {
    expect(existsSync(`${coreDir}src/internal.ts`)).toBe(false);
  });

  it("root entry exports type GwenCoreGlueFactoryModule", () => {
    const root = recordAt(readJson(`${coreDir}public-api.snap.json`), ".");
    expect(root?.types).toContain("GwenCoreGlueFactoryModule");
  });
});
