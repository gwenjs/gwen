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
});
