/** The rules of the 2D polygon and polyline colliders, in the JSDoc and in the pages. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The text of `file`, or nothing when it is absent: a case then fails on its assertion. */
function read(file: string): string {
  const full = path.join(repoRoot, file);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

/** The text on one line, so that a sentence matches across a line break. */
const joined = (text: string) => text.replace(/\s+/g, " ");

/** The words `text` does not say. */
const unsaid = (text: string, words: readonly string[]) =>
  words.filter((word) => !text.includes(word));

/** The JSDoc block right above the exported function `name` of the composable `file`. */
function jsdocOf(file: string, name: string): string {
  const [head = ""] = read(`packages/physics2d/src/composables/${file}`).split(
    `export function ${name}(`,
  );
  return joined(head.slice(head.lastIndexOf("/**")).replace(/^ \* ?/gm, ""));
}

/** The section of `page` under the heading line `head`, up to the next heading as high. */
function sectionOf(page: string, head: string): string {
  const lines = read(page).split("\n");
  const start = lines.indexOf(head);
  if (start === -1) return "";
  const higher = new RegExp(`^#{1,${head.indexOf(" ")}} `);
  const end = lines.findIndex((line, at) => at > start && higher.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

describe("the 2D point collider rules", () => {
  it("the JSDoc states the rules of the points", () => {
    const both = [
      "world units",
      "relative to the actor",
      "`PHYSICS2D:INVALID_BODY_RECORD`",
      "when the body is built",
      "rule in the message",
    ];
    const polygon = jsdocOf("use-polygon-collider.ts", "usePolygonCollider");
    const polyline = jsdocOf("use-polyline-collider.ts", "usePolylineCollider");
    expect({
      polygon: unsaid(polygon, [
        ...both,
        "3 points or more",
        "either direction",
        "convex",
        "refused, not repaired",
        "several polygons",
      ]),
      polyline: unsaid(polyline, [
        ...both,
        "2 different points",
        "open",
        "two-sided",
        "no mass",
        "static or kinematic",
      ]),
    }).toEqual({ polygon: [], polyline: [] });
  });

  it("the 2D pages state the rules of the points", () => {
    const en = {
      rules: [
        "world units",
        "relative to the actor",
        "3 points or more",
        "either direction",
        "convex",
        "refused, not repaired",
        "several polygons",
        "2 different points",
        "open",
        "two-sided",
        "no mass",
        "static or kinematic",
        "`PHYSICS2D:INVALID_BODY_RECORD`",
        "when the body is built",
        "rule in the message",
      ],
      joints: [
        "slides over the joints of a polyline",
        "works as a one-way box",
        "exactly through one of its joints can end on top",
      ],
    };
    const fr = {
      rules: [
        "unités monde",
        "par rapport à l'acteur",
        "3 points ou plus",
        "dans un sens comme dans l'autre",
        "convexe",
        "refusé, pas réparé",
        "plusieurs polygones",
        "2 points différents",
        "ouverte",
        "deux faces",
        "pas de masse",
        "statique ou cinématique",
        "`PHYSICS2D:INVALID_BODY_RECORD`",
        "à la construction du corps",
        "la règle dans le message",
      ],
      joints: [
        "glisse sur les jointures d'une polyligne",
        "comme une boîte à sens unique",
        "exactement à travers l'une de ses jointures peut finir dessus",
      ],
    };
    const pages = ["physics/physics2d-composables.md", "api/physics2d.md"].flatMap((page) => [
      { file: `docs/${page}`, said: en },
      { file: `docs/fr/${page}`, said: fr },
    ]);
    for (const { file, said } of pages) {
      const section = joined(sectionOf(file, "## Colliders"));
      const counts = said.joints.map((fact) => joined(read(file)).split(fact).length - 1);
      expect({ file, unsaid: unsaid(section, [...said.rules, ...said.joints]), counts }).toEqual({
        file,
        unsaid: [],
        counts: said.joints.map(() => 1),
      });
    }
    // The summary table of each guide holds a row per composable.
    const rows = ["Polygon", "Polyline"].map(
      (kind) => `| \`use${kind}Collider(opts)\` | \`${kind}ColliderHandle\` |`,
    );
    for (const file of [
      "docs/physics/physics2d-composables.md",
      "docs/fr/physics/physics2d-composables.md",
    ]) {
      expect({ file, unsaid: unsaid(read(file), rows) }).toEqual({ file, unsaid: [] });
    }
  });

  it("the body record fix names the point rules", () => {
    const head = "### PHYSICS2D:INVALID_BODY_RECORD {#physics2d-invalid-body-record}";
    const fixOf = (file: string) => joined(sectionOf(file, head).split("Fix.")[1] ?? "");
    expect([
      unsaid(fixOf("docs/api/errors.md"), [
        "polygon",
        "3 points",
        "convex",
        "one line",
        "polyline",
        "2 different points",
      ]),
      unsaid(fixOf("docs/fr/api/errors.md"), [
        "polygone",
        "3 points",
        "convexe",
        "alignés",
        "polyligne",
        "2 points différents",
      ]),
    ]).toEqual([[], []]);
  });
});
