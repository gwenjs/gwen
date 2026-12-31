// gwen:features reach — each use of a package module carries when it counts.
import { describe, expect, it } from "vitest";
import type { DeclaredRule, FeatureUse } from "../../src/features/names.js";
import { reachOf, reaches, type Asked } from "../../src/features/reach.js";
import { featureUsesIn } from "../../src/features/scan.js";
import { parseModule } from "../../src/pipeline/parse.js";

const asks = (...names: readonly string[]): Asked => ({
  whole: false,
  all: false,
  names: new Set(names),
});

/** The uses of a package module, with their reach. */
function usesOf(code: string, rules: readonly DeclaredRule[] = []): FeatureUse[] {
  const { program } = parseModule("m.js", code);
  const reach = reachOf(program, code);
  return featureUsesIn(code, "m.js", rules, undefined, undefined, () => program, reach);
}

const counting = (uses: readonly FeatureUse[], asked: Asked): boolean[] =>
  uses.map((use) => reaches(use.reach, asked));

describe("reach of the uses of one module", () => {
  it("two uses on one line", () => {
    const loose = `function dead() { onPreload(); } onPreload(); export const v = 1;`;
    const exported = `function a() { onPreload(); } function b() { onPreload(); } export { a, b };`;
    expect([
      counting(usesOf(loose), asks()),
      counting(usesOf(exported), asks("b")),
      // With no reach, a line holds one use of a feature, as before.
      featureUsesIn(loose, "m.js").length,
    ]).toEqual([[false, true], [false, true], 1]);
  });

  it("an import line use", () => {
    const rule = (name: string): DeclaredRule => ({
      feature: "heat",
      rule: { import: name, from: "thermo-kit" },
      module: "thermo",
      packages: [],
    });
    const code = `import { hot, cold } from "thermo-kit"; function lost() { return hot(); } export const a = () => cold();`;
    const uses = usesOf(code, [rule("hot"), rule("cold")]);
    // In order: the two specifiers of the import, then the two references.
    expect([counting(uses, asks()), counting(uses, asks("a"))]).toEqual([
      [false, false, false, false],
      [false, true, false, true],
    ]);
  });
});
