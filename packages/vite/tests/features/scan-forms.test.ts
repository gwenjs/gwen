// gwen:features — the scan of one module on its AST: names and boundaries.
import { describe, expect, it } from "vitest";
import * as scan from "../../src/features/scan.js";

const { featureUsesIn } = scan;

/** The distinct features of one module, sorted. */
const featuresOf = (code: string, id = "src/x.ts"): string[] =>
  [...new Set(featureUsesIn(code, id).map((use) => use.feature))].sort();

describe("gwen:features scan — names", () => {
  it("A1 aliased defineScene and onPreload", () => {
    const aliased = `import { defineScene as scene, onPreload as pre } from "@gwenjs/core/scene"; export const Level = scene("Level", () => { pre(async () => {}); });`;
    expect(featuresOf(aliased)).toEqual(["scenePreload", "scenes"]);
    const namespace = `import * as gwen from "@gwenjs/core/scene"; export const Level = gwen.defineScene("Level", () => { gwen.onPreload(async () => {}); });`;
    expect(featuresOf(namespace)).toEqual(["scenePreload", "scenes"]);
    const member = `export const Level = engine.scene.defineScene("Level", () => {});`;
    expect(featuresOf(member)).toEqual(["scenes"]);
    const destructured = `const { defineScene: ds } = await import("@gwenjs/core/scene"); export const L = ds("L", () => {});`;
    expect(featuresOf(destructured)).toEqual(["scenes"]);
    const copied = `const define = defineScene; export const L = define("L", () => {});`;
    expect(featuresOf(copied)).toEqual(["scenes"]);
  });
});

describe("gwen:features scan — boundaries", () => {
  it("E4 comment, string and template are not a use", () => {
    const code = [
      `// defineScene("P", () => {})`,
      `/* onPreload(() => {}) */`,
      `export const doc = "defineScene(x, y)";`,
      "export const t = `onPreload()`;",
      `export const S = defineScene("S", () => {});`,
    ].join("\n");
    expect(featureUsesIn(code, "src/x.ts").map((use) => [use.feature, use.line])).toEqual([
      ["scenes", 5],
    ]);
  });

  it("E5 E6 bare auto-import, file and line", () => {
    const uses = featureUsesIn(
      `\n\nexport const Pause = defineScene("Pause", () => { onPreload(() => {}); });`,
      "src/scenes/Pause.ts",
    );
    expect(uses.map((use) => [use.feature, use.file, use.line]).sort()).toEqual([
      ["scenePreload", "src/scenes/Pause.ts", 3],
      ["scenes", "src/scenes/Pause.ts", 3],
    ]);
  });

  it("E7 a call turns scenes on, empty and comment-only none", () => {
    expect(featuresOf(`export const S = defineScene("S", () => {});`)).toEqual(["scenes"]);
    expect(featuresOf(`export const S = { defineScene };`)).toEqual([]);
    expect(featuresOf(`register(defineScene, onPreload);`)).toEqual([]);
    expect(featureUsesIn("", "src/x.ts")).toEqual([]);
    expect(featureUsesIn("// defineScene", "src/x.ts")).toEqual([]);
    const other = `import { defineSystem } from "@gwenjs/core/system"; defineSystem(() => {});`;
    expect(featureUsesIn(other, "src/x.ts")).toEqual([]);
  });

  it("mayUseFeatures skips code with no trigger word", () => {
    expect(typeof scan.mayUseFeatures).toBe("function");
    expect(scan.mayUseFeatures(`export const x = 1;`)).toBe(false);
    expect(scan.mayUseFeatures(`defineSystem(() => {});`)).toBe(false);
    expect(scan.mayUseFeatures(`defineScene("S", () => {});`)).toBe(true);
    expect(scan.mayUseFeatures(`onPreload(() => {});`)).toBe(true);
  });

  it("file loses its query, style module is skipped", () => {
    const code = `export const S = defineScene("S", () => {});`;
    expect(featureUsesIn(code, "a.ts?v=1").map((use) => [use.feature, use.file])).toEqual([
      ["scenes", "a.ts"],
    ]);
    expect(featureUsesIn(code, "a.css")).toEqual([]);
  });
});
