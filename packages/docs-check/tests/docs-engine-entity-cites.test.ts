import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ENTITY_RS = "crates/gwen-core/src/engine/entity.rs";
const PAGES = ["docs/essentials/engine.md", "docs/fr/essentials/engine.md"] as const;

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** 1-based line numbers of `crates/gwen-core/src/engine/entity.rs:<line>` cites. */
function entityCites(page: string): number[] {
  const cite = /crates\/gwen-core\/src\/engine\/entity\.rs:(\d+)(?!\d|-)/g;
  return [...page.matchAll(cite)].map((match) => Number(match[1]));
}

it("the engine page cites the entity methods in engine/entity.rs", () => {
  const source = read(ENTITY_RS).split("\n");
  const lineOf = (from: number, text: string): number =>
    source.findIndex((line, at) => at >= from && line.includes(text)) + 1;
  const create = lineOf(0, "pub fn create_entity(");
  const remove = lineOf(0, "pub fn delete_entity(");
  // The first liveness check after the head of `delete_entity` refuses a stale id.
  const stale = remove === 0 ? 0 : lineOf(remove, "is_alive(");

  for (const file of PAGES) {
    const page = read(file);
    expect(page, `${file} still cites bindings.rs:158-161`).not.toContain(
      "crates/gwen-core/src/bindings.rs:158-161",
    );
    expect(page, `${file} still cites bindings.rs:168`).not.toContain(
      "crates/gwen-core/src/bindings.rs:168",
    );
    const cites = entityCites(page);
    expect(create, `${ENTITY_RS} has no pub fn create_entity(`).toBeGreaterThan(0);
    expect(stale, `${ENTITY_RS} has no liveness check in delete_entity`).toBeGreaterThan(0);
    expect(cites, `${file} does not cite create_entity`).toContain(create);
    expect(cites, `${file} does not cite the stale-id check`).toContain(stale);
  }
});
