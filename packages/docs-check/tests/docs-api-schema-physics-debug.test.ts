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

const PAGES_3D = [
  ["docs/api/schema.md", "### 3D colliders"],
  ["docs/fr/api/schema.md", "### Colliders 3D"],
] as const;

/** The same for the 3D contract. */
const TERMS_3D = [
  ...["physics3d:debug", "PhysicsDebug3D", "DebugCollider3D", "visible", "colliders()"],
  ...["shape", "kind", "x", "y", "z", "rotation", "state", "sensor", "entityId", "colliderId"],
  ...["box", "hw", "hh", "hd", "sphere", "radius", "capsule", "halfHeight", "convex", "points"],
  ...["static", "dynamic", "kinematic", "asleep", "mesh", "heightfield"],
];

/** The members of a mesh and of a heightfield. */
const MESH_TERMS = [
  "mesh",
  "vertices",
  "indices",
  "heightfield",
  "rows",
  "cols",
  "heights",
  "scaleX",
  "scaleY",
  "scaleZ",
];

/** What each page says of the layout, the origin, the arrays and a baked mesh, in page order. */
const LAYOUT = [
  ["row-major", "rows along Z", "cols along X", "centred on", "do not write", "baked"],
  [
    "ligne par ligne",
    "lignes selon Z",
    "colonnes selon X",
    "centrée sur",
    "n'y écrivez pas",
    "précalculé",
  ],
];
const STALE = ["Not listed yet", "Pas encore listés"];
const SCHEMA_WORDS = [
  "row-major",
  "rows along Z",
  "cols along X",
  "centred on",
  "not write",
  "baked",
];

/** The text of the section under `heading`, up to the next `## `. */
function section(file: string, heading: string): string {
  const [, after = ""] = readFileSync(path.join(repoRoot, file), "utf8").split(`\n${heading}\n`);
  return after.split("\n## ")[0] ?? "";
}

/** Each page holds each term, as code, under its heading. */
function expectTerms(pages: readonly (readonly [string, string])[], terms: string[]): void {
  for (const [file, heading] of pages) {
    const text = section(file, heading);
    const missing = terms.filter((term) => !text.includes(`\`${term}\``));
    expect({ file, missing }).toEqual({ file, missing: [] });
  }
}

describe("schema API pages", () => {
  it.runIf(__GWEN_DEV__)("physics debug contract", () => expectTerms(PAGES, TERMS));

  it.runIf(__GWEN_DEV__)("3D debug contract", () => expectTerms(PAGES_3D, TERMS_3D));

  it.runIf(__GWEN_DEV__)("3D debug mesh members", () => {
    expectTerms(PAGES_3D, MESH_TERMS);
    for (const [index, [file, heading]] of PAGES_3D.entries()) {
      const text = section(file, heading);
      const [layout = [], stale] = [LAYOUT[index], STALE[index]];
      const missing = layout.filter((words) => !text.includes(words));
      expect({ file, missing, stale: text.includes(stale ?? "") }).toEqual({
        file,
        missing: [],
        stale: false,
      });
    }
    const contract = readFileSync(
      path.join(repoRoot, "packages/schema/src/physics-debug.ts"),
      "utf8",
    )
      .replace(/\s*\*\s+/g, " ")
      .replace(/\s+/g, " ");
    const missing = SCHEMA_WORDS.filter((words) => !contract.includes(words));
    expect({ missing, stale: contract.includes("are not listed") }).toEqual({
      missing: [],
      stale: false,
    });
  });
});
