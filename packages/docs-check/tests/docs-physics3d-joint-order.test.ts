import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/physics/physics3d-composables.md";
const FR = "docs/fr/physics/physics3d-composables.md";
const HOOK = "packages/physics3d/src/composables/use-joint.ts";
const JOINTS = "packages/physics3d/src/types/joints.ts";
const BODIES = "packages/physics3d/src/types/bodies.ts";

/** A file on one line, its comment stars dropped, so a sentence can wrap. */
function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8").replace(/\n[ \t]*(\* ?)?/g, " ");
}

/** For each file, the phrases it lacks, then the old ones it still holds. */
function wrong(rows: readonly (readonly [string, readonly string[], readonly string[]])[]) {
  return rows.flatMap(([file, wanted, gone]) => {
    const text = read(file);
    return [
      ...wanted.filter((phrase) => !text.includes(phrase)).map((p) => `${file} lacks: ${p}`),
      ...gone.filter((phrase) => text.includes(phrase)).map((p) => `${file} still says: ${p}`),
    ];
  });
}

describe("physics3d joint docs", () => {
  it("the joint docs", () => {
    const english = [
      "the joint is made when the factory ends",
      "a missing field of `axis` is 0",
      "An axis of zeros is sent as it is",
      "lost after `disable()`",
      "`0xffffffff`",
    ];
    expect(
      wrong([
        [EN, english, ["created immediately", "or all zeros"]],
        [
          FR,
          [
            "créée à la fin de la factory",
            "un champ absent de `axis` vaut 0",
            "Un axe de zéros est envoyé tel quel",
            "perdue après `disable()`",
            "`0xffffffff`",
          ],
          ["créée immédiatement", "des zéros partout"],
        ],
        [HOOK, english, ["created immediately"]],
        [JOINTS, ["a missing field is 0", "An axis of zeros is sent as it is"], []],
      ]),
    ).toEqual([]);
  });

  it("other docs", () => {
    const sensor = /const GroundSensor[\s\S]{0,400}?useTransform3D\(\)/;
    expect(
      wrong([
        [
          JOINTS,
          ["The move asked by the last `move()` call"],
          ["The actual translation applied during the last `move()` call"],
        ],
        [
          BODIES,
          ["it is there after the next step", "`usePhysics3D().setBodyState(id, { position })`"],
          ["instant teleports", "Teleport the body to an exact"],
        ],
        [
          EN,
          [
            "it is there after the next step",
            "`usePhysics3D().setBodyState(id, { position })`",
            "A solid kinematic body gets no event from another solid kinematic or static one; a sensor gets them.",
          ],
          ["useTransform()"],
        ],
        [
          FR,
          [
            "il y est après le pas suivant",
            "`usePhysics3D().setBodyState(id, { position })`",
            "Un corps cinématique solide ne reçoit aucun événement d'un autre corps solide cinématique ou statique ; un capteur les reçoit.",
          ],
          ["useTransform()"],
        ],
      ]),
    ).toEqual([]);
    // The example is typechecked.
    for (const file of [EN, FR]) {
      const page = readFileSync(path.join(repoRoot, file), "utf8");
      const checked = page.split("```ts check").map((part) => part.split("\n```")[0] ?? "");
      expect(
        checked.some((fence) => sensor.test(fence)),
        file,
      ).toBe(true);
    }
  });
});
