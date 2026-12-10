import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const NAMES = [
  "GwenPluginEngine",
  "PluginHookBus",
  "EngineLocal",
  "Query",
  "QueryChunk",
  "ChunkColumns",
  "LiveQuery",
  "EntityAccessor",
  "CoreErrorCodes",
  "Types",
  "ComponentDefinition",
  "ComponentSchema",
  "InferComponent",
  "InferSchemaType",
  "SchemaType",
  "ComponentBody",
  "ComponentDef",
  "GwenPluginNotFoundError",
  "GwenConfigError",
  "EngineErrorBus",
  "EngineFrame",
  "EngineMemory",
  "MemoryView",
  "MemoryViewArray",
  "MemoryViewDescriptor",
  "MemoryViewType",
  "WasmMemoryRegion",
  "GwenWasmError",
];

/** Text of the `## Migration` section only: up to the next `## ` heading. */
function migrationSection(file: string): string {
  const text = readFileSync(path.join(repoRoot, file), "utf8");
  const start = text.search(/^## Migration\s*$/m);
  if (start === -1) return "";
  const rest = text.slice(start + 1);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("schema API pages", () => {
  it("both schema API pages list the new names under Migration", () => {
    for (const file of ["docs/api/schema.md", "docs/fr/api/schema.md"]) {
      const section = migrationSection(file);
      const missing = NAMES.filter((name) => !new RegExp(`\`${name}\``).test(section));
      expect({ file, missing }).toEqual({ file, missing: [] });
    }
  });
});
