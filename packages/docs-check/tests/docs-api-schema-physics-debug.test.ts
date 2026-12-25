import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

declare const __GWEN_DEV__: boolean;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  ["docs/api/schema.md", "## Physics debug contract"],
  ["docs/fr/api/schema.md", "## Contrat de debug physique"],
] as const;

/** What a reader of the contract needs: the key, the types, each member and each value. */
const TERMS = [
  ...["physics2d:debug", "PhysicsDebug2D", "DebugCollider2D", "visible", "colliders()"],
  ...["shape", "kind", "x", "y", "angle", "state", "sensor", "entityId", "colliderId"],
  ...["box", "hw", "hh", "circle", "radius", "capsule", "halfHeight", "polygon", "polyline"],
  ...["points", "static", "dynamic", "kinematic"],
];

/** The text of the section under `heading`, up to the next `## `. */
function section(file: string, heading: string): string {
  const [, after = ""] = readFileSync(path.join(repoRoot, file), "utf8").split(`\n${heading}\n`);
  return after.split("\n## ")[0] ?? "";
}

describe("schema API pages", () => {
  it.runIf(__GWEN_DEV__)("physics debug contract", () => {
    for (const [file, heading] of PAGES) {
      const text = section(file, heading);
      const missing = TERMS.filter((term) => !text.includes(`\`${term}\``));
      expect({ file, missing }).toEqual({ file, missing: [] });
    }
  });
});
