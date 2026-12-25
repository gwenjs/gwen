import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function lines(rel: string): string[] {
  return readFileSync(path.join(root, rel), "utf8").split("\n");
}

function lineStarting(rel: string, start: string): string {
  return lines(rel).find((line) => line.startsWith(start)) ?? "";
}

/** The JSDoc above `Physics2DConfig.ccdEnabled`, as one line of prose. */
function configJsDoc(): string {
  const source = lines("packages/physics2d/src/types/config.ts").join("\n");
  const before = source.slice(0, source.indexOf("ccdEnabled?: boolean;"));
  return before
    .slice(before.lastIndexOf("/**"))
    .replace(/^\s*\*\/?/gm, "")
    .replace(/\s+/g, " ");
}

const EN = [
  "A fast body already stops at static bodies; the option also stops it at kinematic and dynamic ones",
  "The option of a body wins",
];
const EN_LIMIT = [
  "Two fast dynamic bodies that both take the world option pass through each other, like two bodies with their own `ccdEnabled: true`",
  "Fast: more than half its thickness in one step",
];
const FR = [
  "Un corps rapide s'arrête déjà sur les corps statiques ; l'option l'arrête aussi sur les corps cinématiques et dynamiques",
  "L'option d'un corps l'emporte",
  "Deux corps dynamiques rapides qui prennent tous deux l'option du monde se traversent, comme deux corps avec leur propre `ccdEnabled: true`",
  "Rapide : plus de la moitié de son épaisseur en un pas",
];

describe("the ccdEnabled option of physics2d", () => {
  it("the 2d pages say what ccdEnabled adds", () => {
    const places: readonly [name: string, text: string, facts: readonly string[]][] = [
      [
        "EN row",
        lineStarting("docs/physics/physics2d-composables.md", "| `ccdEnabled` "),
        [...EN, ...EN_LIMIT, "on at `'high'`/`'esport'`"],
      ],
      [
        "FR row",
        lineStarting("docs/fr/physics/physics2d-composables.md", "| `ccdEnabled` "),
        [...FR, "activée à `'high'`/`'esport'`"],
      ],
      [
        "JSDoc",
        configJsDoc(),
        [...EN, ...EN_LIMIT, "`true` with `qualityPreset` `'high'` or `'esport'`"],
      ],
      [
        "README line",
        lineStarting("packages/physics2d/README.md", "- `ccdEnabled?: boolean`"),
        [
          "a fast body already stops at static bodies",
          "the option also stops it at kinematic and dynamic ones",
          "on by default in `high` and `esport`",
          "the option of a body wins",
        ],
      ],
    ];
    const missing = places.flatMap(([name, text, facts]) =>
      facts.filter((fact) => !text.includes(fact)).map((fact) => `${name}: ${fact}`),
    );
    expect(missing).toEqual([]);
  });
});
