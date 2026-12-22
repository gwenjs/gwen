import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

/** Every `file:line: text` of the pages under `docs/` (not `docs/superpowers`) that match. */
function docsLinesMatching(pattern: RegExp): string[] {
  const hits: string[] = [];
  const docsRoot = path.join(repoRoot, "docs");
  for (const entry of readdirSync(docsRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const file = path.relative(repoRoot, path.join(entry.parentPath, entry.name));
    if (file.startsWith(`docs${path.sep}superpowers${path.sep}`)) continue;
    read(file)
      .split("\n")
      .forEach((text, index) => {
        if (pattern.test(text)) hits.push(`${file}:${index + 1}: ${text.trim()}`);
      });
  }
  return hits;
}

describe("docs and comments — no stale composable", () => {
  it("docs name no composable or handle that no package exports", () => {
    expect(docsLinesMatching(/useSprite|useMesh\(|useR3F|SpriteHandle|MeshHandle/)).toEqual([]);
  });

  it("actor pool pages call no physics addBody or removeBody", () => {
    const hits = ["docs/advanced/actor-pool.md", "docs/fr/advanced/actor-pool.md"].flatMap((file) =>
      read(file)
        .split("\n")
        .map((text, index) => `${file}:${index + 1}: ${text.trim()}`)
        .filter((line) => /physics\.(addBody|removeBody)/.test(line)),
    );
    expect(hits).toEqual([]);
  });

  it("define-prefab comment does not claim a Vite injected name", () => {
    // The `__prefabName__` doc lives with `PrefabDefinition` in schema; core re-exports the type.
    const source = read("packages/schema/src/prefab-contracts.ts");
    expect(source).not.toContain("injected by the Vite transform");
    expect(source).toContain(
      "Name of the prefab in error messages: `options.name`, or `'anonymous'` when it has none.",
    );
    expect(read("packages/core/src/actor/runtime/define-prefab.ts")).not.toContain(
      "injected by the Vite transform",
    );
  });

  it("use-shape comment names which body composable reads w h radius", () => {
    const source = read("packages/physics2d/src/composables/use-shape.ts").replace(
      /\n \*\s*/g,
      " ",
    );
    expect(source).toContain(
      "`useStaticBody()` reads `w`, `h` and `radius`. `useDynamicBody()` and the renderers do not read them.",
    );
    expect(source).not.toContain("useSprite");
  });
});
