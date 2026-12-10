import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function text(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

/** The lines of the `## Migration` section of `page`, up to the next `## ` heading. */
function migrationLines(page: string): string[] {
  const lines = page.split("\n");
  const start = lines.indexOf("## Migration");
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return end === -1 ? rest : rest.slice(0, end);
}

/** The first line of `lines` that names `old` between backticks, or an empty text. */
function rowOf(lines: string[], old: string): string {
  return lines.find((line) => line.includes(`\`${old}\``)) ?? "";
}

/** Names that left `@gwenjs/vite`. Each row names its new home. */
const MOVED: readonly string[] = ["gwenPhysics3DOptimizerPlugin", "GwenPhysics3DOptimizerOptions"];
const NEW_HOME = "@gwenjs/physics3d/module";

describe("vite migration note", () => {
  it("both vite pages list the moved names in Migration", () => {
    const missing: string[] = [];
    for (const rel of ["docs/api/vite.md", "docs/fr/api/vite.md"]) {
      const lines = migrationLines(text(rel));
      if (lines.length === 0) missing.push(`${rel}: no "## Migration" section`);
      for (const name of MOVED) {
        const row = rowOf(lines, name);
        if (row === "") missing.push(`${rel}: ${name} has no row`);
        else if (!row.includes(`\`${NEW_HOME}\``))
          missing.push(`${rel}: ${name} row has no ${NEW_HOME}`);
      }
    }
    expect({ missing }).toEqual({ missing: [] });
  });

  it("both vite pages list physics2dVitePlugin as removed", () => {
    const missing: string[] = [];
    for (const rel of ["docs/api/vite.md", "docs/fr/api/vite.md"]) {
      const page = text(rel);
      const row = rowOf(migrationLines(page), "physics2dVitePlugin");
      if (row === "") missing.push(`${rel}: physics2dVitePlugin has no row`);
      else if (!row.includes("`@gwenjs/physics2d`"))
        missing.push(`${rel}: physics2dVitePlugin row has no @gwenjs/physics2d`);
      if (page.split("\n").some((line) => line.startsWith("## `physics2dVitePlugin()`")))
        missing.push(`${rel}: the physics2dVitePlugin() section is still there`);
    }
    expect({ missing }).toEqual({ missing: [] });
  });

  it("both vite pages list the removed units, entry and code in Migration", () => {
    const rows: readonly (readonly [string, readonly string[]])[] = [
      ["layerInlineTransform", ["physics:layer-inline", "@gwenjs/physics-core"]],
      ["evalConstInt", ["physics:layer-inline", "@gwenjs/physics-core"]],
      ["createBvhPrebakeTransform", ["physics3d:bvh-prebake", "bvhPrebake: true"]],
      ["@gwenjs/vite/shared/layer-utils", ["physics:layer-inline", "physics3d:bvh-prebake"]],
      ["VITE:BVH_PREBAKE_FAILED", ["PHYSICS3D:BVH_PREBAKE_FAILED"]],
    ];
    const missing: string[] = [];
    for (const rel of ["docs/api/vite.md", "docs/fr/api/vite.md"]) {
      const lines = migrationLines(text(rel));
      for (const [old, tokens] of rows) {
        const row = rowOf(lines, old);
        if (row === "") missing.push(`${rel}: ${old} has no row`);
        else
          for (const token of tokens)
            if (!row.includes(token)) missing.push(`${rel}: ${old} row has no ${token}`);
      }
    }
    expect({ missing }).toEqual({ missing: [] });
  });

  it("no page names the vite bvh code or unit", () => {
    const pages = [
      "docs/api/vite.md",
      "docs/fr/api/vite.md",
      "docs/api/errors.md",
      "docs/fr/api/errors.md",
      "docs/advanced/build-pipeline.md",
      "docs/fr/advanced/build-pipeline.md",
      "docs/api/physics3d.md",
      "docs/fr/api/physics3d.md",
    ];
    const needles = [
      "VITE:BVH_PREBAKE_FAILED",
      "vite-bvh-prebake-failed",
      "packages/vite/src/transforms/bvh-prebake.ts",
      "packages/vite/src/transforms/layer-inline.ts",
    ];
    const found: string[] = [];
    for (const rel of pages) {
      const page = text(rel);
      // A Migration row names what left. It is the one place the old name stays.
      const migration = migrationLines(page).join("\n");
      const rest = migration === "" ? page : page.replace(migration, "");
      for (const needle of needles) if (rest.includes(needle)) found.push(`${rel}: ${needle}`);
    }
    expect({ found }).toEqual({ found: [] });
  });

  it("build-pipeline cites the bvh-prebake module by symbol", () => {
    for (const rel of ["docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"]) {
      const row = text(rel)
        .split("\n")
        .find((line) => line.startsWith("| `physics3d:bvh-prebake` |"));
      expect(row, rel).toBeDefined();
      expect(row, rel).not.toMatch(/module\.ts:\d/);
      expect(row, rel).toContain("`packages/physics3d/src/module.ts#sourceTransforms`");
    }
  });
});
