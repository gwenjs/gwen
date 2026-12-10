import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const schemaSrc = path.join(here, "..", "src");
const coreSrc = path.join(here, "..", "..", "core", "src");

const NAMES = ["GwenPluginEngine", "PluginHookBus", "EngineLocal"] as const;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

/** Files of `dir` that declare `name` as an interface, a type alias or a class. */
function declaring(dir: string, name: string): string[] {
  const declaration = new RegExp(
    `^\\s*(export\\s+)?(declare\\s+)?(interface|type|class)\\s+${name}\\b`,
    "m",
  );
  return sourceFiles(dir)
    .filter((file) => declaration.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(dir, file));
}

describe("plugin engine source", () => {
  it("schema declares the plugin engine names once and core declares none", () => {
    for (const name of NAMES) {
      expect(declaring(coreSrc, name), `core declares ${name}`).toEqual([]);
      expect(declaring(schemaSrc, name), `schema declares ${name}`).toHaveLength(1);
    }
  });

  it("createLiveQuery keeps its deprecation tag", () => {
    const [file] = declaring(schemaSrc, "GwenPluginEngine");
    expect(file, "schema declares GwenPluginEngine").toBeDefined();
    const text = readFileSync(path.join(schemaSrc, file ?? ""), "utf8");
    const member = /\/\*\*((?:(?!\*\/)[\s\S])*?)\*\/\s*createLiveQuery</.exec(text);
    expect(member?.[1]).toContain("@deprecated");
  });
});
