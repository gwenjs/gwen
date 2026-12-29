import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function read(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

/** The text of the section `title`, up to the next heading of the same level or above. */
function section(page: string, title: string): string {
  const level = title.indexOf(" ");
  const start = page.indexOf(`\n${title}\n`);
  if (start === -1) return "";
  const rest = page.slice(start + title.length + 2);
  const end = rest.search(new RegExp(`^#{2,${level}} `, "m"));
  return end === -1 ? rest : rest.slice(0, end);
}

const PAGES = [
  {
    guide: "docs/physics/physics2d-composables.md",
    api: "docs/api/physics2d.md",
    title: "## One level with its own gravity",
    before: "## Module Configuration",
    after: "## Rapier 0.36",
    facts: [
      "The scene entered last wins",
      "A kinematic hero adds its own gravity: pass the same number to both",
      "`gravityScale` still multiplies",
      "With a gravity of 0 on Y, a one-way platform holds its +Y side",
    ],
  },
  {
    guide: "docs/fr/physics/physics2d-composables.md",
    api: "docs/fr/api/physics2d.md",
    title: "## Un niveau avec sa propre gravité",
    before: "## Configuration du module",
    after: "## Comportement Rapier 0.36",
    facts: [
      "La dernière scène entrée l'emporte",
      "Un héros cinématique ajoute sa propre gravité : passez le même nombre aux deux",
      "`gravityScale` multiplie toujours",
      "Avec une gravité de 0 en Y, une plateforme à sens unique retient son côté +Y",
    ],
  },
];

describe("the useGravity composable of physics2d", () => {
  it("level gravity is documented", () => {
    for (const { guide, api, title, before, after, facts } of PAGES) {
      const page = read(guide);
      const level = section(page, title);
      expect(level, `${guide}: the section`).toContain("```ts check");
      expect(level, guide).toContain("useGravity(");
      for (const fact of facts) expect(level, guide).toContain(fact);
      expect(page.indexOf(title), `${guide}: after the config`).toBeGreaterThan(
        page.indexOf(before),
      );
      expect(page.indexOf(title), guide).toBeLessThan(page.indexOf(after));
      expect(page, `${guide}: the summary table`).toMatch(/^\| `useGravity\(opts\?\)` \|/m);

      const reference = section(read(api), "### useGravity(options?)");
      expect(reference, `${api}: the section`).toContain("PHYSICS2D:INVALID_GRAVITY");
      expect(reference, api).toContain("CORE:OUTSIDE_SCENE_CONTEXT");
    }
  });
});
