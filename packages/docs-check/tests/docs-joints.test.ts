/** The 2D joints in the guide and the API page, EN and FR, and in the JSDoc. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const GUIDES = [
  "docs/physics/physics2d-composables.md",
  "docs/fr/physics/physics2d-composables.md",
] as const;
const DOOR = "packages/physics2d/tests/support/joint-door.ts";
const ROW = "| `useJoint(opts)` | `UseJointHandle` |";

/** What each guide says of the five kinds, then one line per rule. */
const SAID = [
  [
    GUIDES[0],
    [
      "| `fixed` | A weld",
      "| `revolute` | A hinge",
      "| `prismatic` | A slider",
      "| `distance` | A rope",
      "| `spring` | A spring",
      "The joined bodies still touch each other: use a `group` to separate them.",
      "In an actor factory the joint is made when the factory ends, goes with that actor, and a pool reuse makes it again. Elsewhere it is made once.",
      "It goes when one of its bodies is destroyed, released or disabled. A call then does nothing; a handle made in a factory keeps the last motor and `setEnabled` for the next life.",
      "`maxForce` is a real maximum, in world units: the number you need depends on `pixelsPerMeter`.",
      "A motor acts on `revolute` and `prismatic` only.",
      "On a hinge with a load away from the anchor, a speed of 0 only brakes: the load drifts down slowly, more with a longer arm, less with a higher `qualityPreset`.",
      "To hold it, use `setMotorPosition(target, 10_000, 2_000)` (an arm of 2 m sags about 0.06 rad; a stiffness of 100 does not hold it) or `limits`, which hold exactly.",
      "Anchors, axis and lengths are in world units, local to their body. The limits of a hinge are in radians.",
      "In dev, a hot swap of a body actor that did not declare the joint removes it, until the next life of the declaring actor.",
      "A released pooled actor with no prefab component is not dormant: a reuse of the declaring actor joins it again.",
    ],
  ],
  [
    GUIDES[1],
    [
      "| `fixed` | Une soudure",
      "| `revolute` | Une charnière",
      "| `prismatic` | Une glissière",
      "| `distance` | Une corde",
      "| `spring` | Un ressort",
      "Les corps joints se touchent encore : séparez-les avec un `group`.",
      "Dans la factory d'un acteur, le joint est créé à la fin de la factory, part avec cet acteur, et une réutilisation du pool le recrée. Ailleurs, il est créé une seule fois.",
      "Il disparaît quand un de ses corps est détruit, relâché ou désactivé. Un appel ne fait alors rien ; un handle créé dans une factory garde le dernier moteur et `setEnabled` pour la vie suivante.",
      "`maxForce` est un vrai maximum, en unités du monde : le nombre qu'il faut dépend de `pixelsPerMeter`.",
      "Un moteur agit sur `revolute` et `prismatic` seulement.",
      "Sur une charnière dont la charge est loin de l'ancre, une vitesse de 0 ne fait que freiner : la charge descend lentement, plus avec un bras long, moins avec un `qualityPreset` élevé.",
      "Pour la tenir, utilisez `setMotorPosition(target, 10_000, 2_000)` (un bras de 2 m plie d'environ 0,06 rad ; une raideur de 100 ne le tient pas) ou `limits`, qui tiennent exactement.",
      "Les ancres, l'axe et les longueurs sont en unités du monde, locaux à leur corps. Les limites d'une charnière sont en radians.",
      "En dev, un remplacement à chaud d'un acteur de corps qui n'a pas déclaré le joint le retire, jusqu'à la prochaine vie de l'acteur qui le déclare.",
      "Un acteur de pool relâché sans composant de prefab ne dort pas : une réutilisation de l'acteur qui déclare le joint le joint de nouveau.",
    ],
  ],
] as const;
const ENTRIES = [
  ["docs/api/physics2d.md", "(/physics/physics2d-composables#joints)"],
  ["docs/fr/api/physics2d.md", "(/fr/physics/physics2d-composables#joints)"],
] as const;

const textOf = (file: string): string =>
  readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

/** The section `## Joints {#joints}` of a guide, up to the next `##`. */
function jointsOf(file: string): string {
  const [, after] = textOf(file).split("\n## Joints {#joints}\n");
  expect(after, `${file}: ## Joints {#joints}`).toBeDefined();
  const [own = ""] = (after ?? "").split(/^## /m);
  return own;
}

const fencesOf = (file: string) =>
  extractFences(jointsOf(file), file).filter((fence) => fence.language === "ts");

describe("2D joint docs", () => {
  it("joint example compiles", () => {
    for (const file of GUIDES) {
      const fences = fencesOf(file);
      const code = fences.map((fence) => fence.code).join("\n");
      expect(fences.map((fence) => fence.tag)).toEqual(["check"]);
      for (const words of ['type: "revolute"', "limits:", "setMotorVelocity("]) {
        expect(code, file).toContain(words);
      }
      expect(code, file).toContain("gravity: { x: 0, y: 0 }");
      expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
    }
  }, 60_000);

  it("both pages show the tested door", () => {
    for (const file of GUIDES) {
      expect(
        fencesOf(file).map((fence) => fence.code),
        file,
      ).toEqual([textOf(DOOR).trimEnd()]);
    }
  });

  it("joint rules", () => {
    for (const [file, said] of SAID) {
      const section = jointsOf(file);
      for (const words of said) expect(section, file).toContain(words);
    }
  });

  it("summary and API link", () => {
    for (const file of GUIDES) expect(textOf(file), file).toContain(ROW);
    for (const [file, link] of ENTRIES) {
      const [, entry = ""] = textOf(file).split(/^### useJoint\(options\).*$/m);
      const [own = ""] = entry.split(/^##/m);
      expect(own, file).toContain("UseJointHandle");
      expect(own, file).toContain(link);
    }
  });

  it("speed 0 JSDoc", () => {
    const source = textOf("packages/physics2d/src/types/joints.ts");
    const [above = ""] = source.split(
      "setMotorVelocity(velocity: number, maxForce: number): void;",
    );
    const doc = above.slice(above.lastIndexOf("/**"));
    expect(doc).toContain("A speed of 0 under load only brakes");
  });
});
