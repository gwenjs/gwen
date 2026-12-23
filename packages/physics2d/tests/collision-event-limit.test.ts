/**
 * The TypeScript reader and the Rust buffer agree on the collision event limit, and the warning
 * of a refused event is documented. `MAX_EVENTS` is not exported, so both sources are read.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function read(rel: string): string {
  return readFileSync(path.join(repo, rel), "utf8");
}

/** The number the one declaration matched by `pattern` gives in `rel`. */
function declared(rel: string, pattern: RegExp): number {
  const value = pattern.exec(read(rel))?.[1];
  if (value === undefined) throw new Error(`${rel} has no declaration matching ${pattern.source}`);
  return Number(value.replaceAll("_", ""));
}

describe("physics2d collision event limit", () => {
  it("the TypeScript collision event limit equals the Rust capacity", () => {
    const typescript = declared(
      "packages/physics2d/src/plugin/collision-events.ts",
      /^const MAX_EVENTS = (\d[\d_]*);$/m,
    );
    const rust = declared(
      "crates/gwen-core/src/physics2d/events.rs",
      /^pub const MAX_COLLISION_EVENTS: usize = (\d[\d_]*);$/m,
    );
    expect(typescript).toBe(rust);
  });

  it("the dropped events warning has its entry in both error pages", () => {
    const head = "### PHYSICS2D:COLLISION_EVENTS_DROPPED {#physics2d-collision-events-dropped}";
    for (const rel of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      const page = read(rel);
      expect(page, rel).toContain(head);
      const rest = page.slice(page.indexOf(head) + head.length);
      const body = rest.slice(0, rest.search(/\n##+ /));
      expect(body, rel).toContain("Cause. ");
      expect(body, rel).toContain("Fix. ");
      expect(body, rel).toContain("1024");
    }
  });
});
