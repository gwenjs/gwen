/** The 3D joint motors in the guide, EN and FR, and in the JSDoc of the two calls. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const EN = "docs/physics/physics3d-composables.md";
const FR = "docs/fr/physics/physics3d-composables.md";
const SECTIONS = [
  [EN, "## Joints"],
  [FR, "## Articulations"],
] as const;

/** The unit rows of each guide, then one line per rule. */
const SAID = {
  [EN]: [
    "| `velocity` | rad/s | m/s |",
    "| `maxForce` | N·m | N |",
    "| `target` | radians | metres |",
    "| `stiffness` | 1/s² | 1/s² |",
    "| `damping` | 1/s | 1/s |",
    "`stiffness` and `damping` do not depend on the mass",
    "`maxForce` is a real maximum: it must beat the weight of the load. A negative value counts as 0.",
    "A motor is for `revolute` and `prismatic`.",
    "The target of a hinge goes from -PI to PI.",
    "A speed of 0 holds a slider whose axis goes through the centre of its load.",
    "On a hinge with an arm, or a slider with its load beside the axis, it only brakes.",
    "To hold it, use `setMotorPosition(target, 10_000, 2_000)`",
    "or `limits`, which hold exactly.",
    "A motor that pushes keeps its bodies awake: a driven door against its stop never sleeps.",
    "With a stiffness and a damping of 0, `setMotorPosition` brakes a hinge and does not push a slider.",
  ],
  [FR]: [
    "| `velocity` | rad/s | m/s |",
    "| `maxForce` | N·m | N |",
    "| `target` | radians | mètres |",
    "| `stiffness` | 1/s² | 1/s² |",
    "| `damping` | 1/s | 1/s |",
    "`stiffness` et `damping` ne dépendent pas de la masse",
    "`maxForce` est un vrai maximum : il doit dépasser le poids de la charge. Une valeur négative compte pour 0.",
    "Un moteur sert à `revolute` et `prismatic`.",
    "La cible d'une charnière va de -PI à PI.",
    "Une vitesse de 0 tient une glissière dont l'axe passe par le centre de sa charge.",
    "Sur une charnière avec un bras, ou une glissière dont la charge est à côté de l'axe, elle ne fait que freiner.",
    "Pour la tenir, utilisez `setMotorPosition(target, 10_000, 2_000)`",
    "ou `limits`, qui tiennent exactement.",
    "Un moteur qui pousse garde ses corps éveillés : une porte motorisée contre sa butée ne s'endort jamais.",
    "Avec une raideur et un amortissement de 0, `setMotorPosition` freine une charnière et ne pousse pas une glissière.",
  ],
} as const;

const VELOCITY_SAID = [
  "rad/s (revolute) or m/s (prismatic)",
  "N·m (revolute) or N (prismatic)",
  "a real maximum",
  "A negative value counts as 0",
  "`revolute` and `prismatic`",
  "A speed of 0 holds only a slider whose axis goes through the centre of its load",
  "A motor that pushes keeps its bodies awake",
];
const POSITION_SAID = [
  "radians (revolute) or metres (prismatic)",
  "from -PI to PI",
  "1/s²",
  "1/s)",
  "It does not depend on the mass",
  "`revolute` and `prismatic`",
  "A motor that pushes keeps its bodies awake",
  "0 and 0 brake a hinge and do not push a slider",
];
const JSDOC = [
  [
    "packages/physics3d/src/composables/use-joint.ts",
    "setMotorVelocity(velocity: number, maxForce: number): void;",
    VELOCITY_SAID,
  ],
  [
    "packages/physics3d/src/composables/use-joint.ts",
    "setMotorPosition(target: number, stiffness: number, damping: number): void;",
    POSITION_SAID,
  ],
  [
    "packages/physics3d/src/types/api.ts",
    "setJointMotorVelocity(id: JointId, velocity: number, maxForce: number): void;",
    VELOCITY_SAID,
  ],
  [
    "packages/physics3d/src/types/api.ts",
    "setJointMotorPosition(id: JointId, target: number, stiffness: number, damping: number): void;",
    POSITION_SAID,
  ],
] as const;

const textOf = (file: string): string =>
  readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

/** A guide from its joints heading up to the next `##`. */
function jointsOf(file: string, heading: string): string {
  const [, after] = textOf(file).split(`\n${heading}\n`);
  expect(after, `${file}: ${heading}`).toBeDefined();
  const [own = ""] = (after ?? "").split(/^## /m);
  return own;
}

/** The comment above `signature`, on one line. */
function docOf(file: string, signature: string): string {
  const [above = ""] = textOf(file).split(signature);
  return above.slice(above.lastIndexOf("/**")).replace(/\s*\n\s*\*\s*/g, " ");
}

describe("3D joint motor docs", () => {
  it("guides and JSDoc state the motor rules", () => {
    for (const [file, heading] of SECTIONS) {
      const section = jointsOf(file, heading);
      for (const words of SAID[file]) expect(section, file).toContain(words);
      expect(textOf(file), file).toContain("- `UseJointHandle` — `dispose(): void`");
    }
    for (const [file, signature, said] of JSDOC) {
      const doc = docOf(file, signature);
      for (const words of said) expect(doc, `${file}: ${signature}`).toContain(words);
    }
  });

  it("lift example compiles, EN as FR", () => {
    const [en, fr] = SECTIONS.map(([file, heading]) => {
      const fences = extractFences(jointsOf(file, heading), file).filter(
        (fence) => fence.language === "ts",
      );
      const lift = fences.findIndex(
        (fence) =>
          fence.code.includes('type: "prismatic"') && fence.code.includes("setMotorVelocity("),
      );
      // After the door, the first example of the section.
      expect(lift, `${file}: lift example after the door`).toBeGreaterThan(0);
      return fences.slice(lift, lift + 1);
    });
    expect(en?.map((fence) => fence.tag)).toEqual(["check"]);
    expect(en?.map((fence) => fence.code)).toEqual(fr?.map((fence) => fence.code));
    expect(en?.[0]?.code).toContain("axis: { x: 0, y: 1, z: 0 }");
    expect(checkFences([...(en ?? []), ...(fr ?? [])]).map((failure) => failure.message)).toEqual(
      [],
    );
  }, 60_000);
});
