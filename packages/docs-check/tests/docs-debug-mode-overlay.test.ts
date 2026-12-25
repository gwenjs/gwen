import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

/** The pages, then what each must say and what each must no longer say. */
const PAGES = [
  {
    file: "docs/advanced/debug-mode.md",
    says: ["Blue", "Green", "Yellow", "Magenta", "dashed", "2D colliders only", "active camera"],
    more: ["production build has none", "last step", "toggles both"],
    gone: ["Red", "1–2ms", "Sleeping", "usePhysics2D", "wireframes"],
  },
  {
    file: "docs/fr/advanced/debug-mode.md",
    says: ["Bleu", "Vert", "Jaune", "Magenta", "tirets", "colliseurs 2D", "caméra active"],
    more: ["build de production n'en contient rien", "dernier pas", "les deux"],
    gone: ["Rouge", "1–2ms", "sommeil", "usePhysics2D", "wireframes"],
  },
];

/** The service, on both pages and in the API pages of renderer-core. */
const SERVICE = ["colliderOverlay", "toggle", "visible", "F2"];

describe("debug mode pages", () => {
  it("pages describe the overlay", () => {
    for (const { file, says, more, gone } of PAGES) {
      const text = read(file);
      const missing = [...says, ...more, ...SERVICE, "physics2d({ debug: true })"].filter(
        (term) => !text.includes(term),
      );
      const stale = gone.filter((term) => text.includes(term));
      expect({ file, missing, stale }).toEqual({ file, missing: [], stale: [] });
    }
    for (const file of ["docs/api/renderer-core.md", "docs/fr/api/renderer-core.md"]) {
      const text = read(file);
      const missing = [...SERVICE, "@gwenjs/renderer-core/debug"].filter((t) => !text.includes(t));
      expect({ file, missing }).toEqual({ file, missing: [] });
    }
  });
});
