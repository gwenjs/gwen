import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The lines of one `<key>:` filter list of a `filters: |` block. */
function filterList(yaml: string, key: string): string[] {
  const lines = yaml.split("\n");
  const start = lines.findIndex((line) => line.trim() === `${key}:`);
  if (start < 0) return [];
  const indent = lines[start]?.search(/\S/) ?? 0;
  const found: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const text = line.trim();
    if (text.startsWith("- ")) found.push(text.slice(2).replace(/^'|'$/g, ""));
    else if (line.search(/\S/) <= indent) break;
  }
  return found;
}

/** The text of the `### CODE` section, up to the next `###` or `##` heading. */
function section(markdown: string, code: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`### ${code} `));
  if (start < 0) return "";
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ") || line.startsWith("### ")) break;
    body.push(line);
  }
  return body.join("\n");
}

describe("stale entity parent class", () => {
  it("ci filters list physics-core src", () => {
    const yaml = read(".github/workflows/ci.yml");
    for (const key of ["alloc", "bench_physics2d", "bench_physics3d"]) {
      expect(filterList(yaml, key), key).toContain("packages/physics-core/src/**");
    }
  });

  it("pages name PhysicsStaleEntityError", () => {
    for (const lang of ["docs/api", "docs/fr/api"]) {
      const errors = read(`${lang}/errors.md`);
      expect(section(errors, "PHYSICS2D:STALE_ENTITY"), `${lang} 2D`).toContain(
        "PhysicsStaleEntityError",
      );
      expect(section(errors, "PHYSICS3D:STALE_ENTITY"), `${lang} 3D`).toContain(
        "PhysicsStaleEntityError",
      );
      expect(read(`${lang}/physics-core.md`), `${lang} physics-core`).toContain(
        "PhysicsStaleEntityError",
      );
    }
  });
});
