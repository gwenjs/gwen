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
    more: ["production build has none", "last step"],
    gone: ["**Red**", "1–2ms", "Sleeping", "usePhysics2D", "wireframes"],
  },
  {
    file: "docs/fr/advanced/debug-mode.md",
    says: ["Bleu", "Vert", "Jaune", "Magenta", "tirets", "colliseurs 2D", "caméra active"],
    more: ["build de production n'en contient rien", "dernier pas"],
    gone: ["**Rouge**", "1–2ms", "sommeil", "usePhysics2D", "wireframes"],
  },
];

const TOGGLE = 'engine.tryInject("colliderOverlay")?.toggle()';

/** The part of a page from the heading `title` to the next heading of the same level. */
function section(file: string, title: string): string {
  const [, rest = ""] = read(file).split(`\n## ${title}\n`);
  const [body = ""] = rest.split("\n## ");
  return body;
}

const TOGGLE_SECTIONS = [
  { file: "docs/advanced/debug-mode.md", title: "Collider overlay", says: ["**F2**", TOGGLE] },
  {
    file: "docs/fr/advanced/debug-mode.md",
    title: "Superposition des colliseurs",
    says: ["**F2**", TOGGLE],
  },
  {
    file: "docs/api/schema.md",
    title: "Physics debug contract",
    says: ["`colliderOverlay`", "`visible`", "`toggle(visible?)`"],
  },
  {
    file: "docs/fr/api/schema.md",
    title: "Contrat de debug physique",
    says: ["`colliderOverlay`", "`visible`", "`toggle(visible?)`"],
  },
];

describe("debug mode pages", () => {
  it("pages say how to toggle the overlay", () => {
    for (const { file, title, says } of TOGGLE_SECTIONS) {
      const text = section(file, title);
      const missing = says.filter((term) => !text.includes(term));
      expect({ file, missing }).toEqual({ file, missing: [] });
    }
  });

  it("pages describe the overlay", () => {
    for (const { file, says, more, gone } of PAGES) {
      const text = read(file);
      const missing = [...says, ...more, "physics2d({ debug: true })"].filter(
        (term) => !text.includes(term),
      );
      const stale = gone.filter((term) => text.includes(term));
      expect({ file, missing, stale }).toEqual({ file, missing: [], stale: [] });
    }
  });

  it("pages say an asleep body is red", () => {
    for (const [file, title, says] of [
      ["docs/advanced/debug-mode.md", "Collider overlay", "**Red**: asleep"],
      ["docs/fr/advanced/debug-mode.md", "Superposition des colliseurs", "**Rouge** : endormi"],
    ] as const) {
      expect({ file, says: section(file, title).includes(says) }).toEqual({ file, says: true });
    }
  });

  it("schema pages list asleep among the states", () => {
    for (const [file, title] of [
      ["docs/api/schema.md", "Physics debug contract"],
      ["docs/fr/api/schema.md", "Contrat de debug physique"],
    ] as const) {
      const rows = section(file, title).split("\n");
      const row = rows.find((line) => line.startsWith("| `state` |")) ?? "";
      expect({ file, asleep: row.includes("`asleep`") }).toEqual({ file, asleep: true });
    }
  });
});
