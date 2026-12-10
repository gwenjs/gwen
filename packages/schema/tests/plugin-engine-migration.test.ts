import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGES = ["docs/api/schema.md", "docs/fr/api/schema.md"] as const;
const NAMES = [
  "GwenPluginEngine",
  "PluginHookBus",
  "EngineLocal",
  "WasmEntityId",
  "WasmEngineBase",
  "WasmSurfaceSpec",
  "WasmSurfaceHandle",
] as const;

function migrationSection(page: string): string {
  const text = readFileSync(path.join(repoRoot, page), "utf8");
  const start = text.indexOf("\n## Migration");
  expect(start, `${page} has a Migration section`).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + 1);
  const next = rest.slice("## Migration".length).search(/\n## /);
  return next < 0 ? rest : rest.slice(0, "## Migration".length + next);
}

describe("plugin engine migration note", () => {
  it("both schema pages list the plugin engine and wasm surface names under Migration", () => {
    for (const page of PAGES) {
      const section = migrationSection(page);
      for (const name of NAMES) {
        expect(section, `${page} lists ${name}`).toContain(`\`${name}\``);
      }
    }
  });
});
