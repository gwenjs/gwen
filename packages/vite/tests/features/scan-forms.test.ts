// gwen:features — the scan of one module on its AST: names, forms and boundaries.
import { describe, expect, it } from "vitest";
import * as scan from "../../src/features/scan.js";

const { featureUsesIn } = scan;

const SCENE = `import { defineScene, onPreload } from "@gwenjs/core/scene";\n`;
/** The distinct features of one module, sorted. */
const featuresOf = (code: string, id = "src/x.ts"): string[] =>
  [...new Set(featureUsesIn(code, id).map((use) => use.feature))].sort();
/** The option features of one module: `scenes` has its own tests. */
const optionsOf = (code: string): string[] =>
  featuresOf(code).filter((feature) => feature !== "scenes");

describe("gwen:features scan — a look-alike turns no option on", () => {
  it("P1 a look-alike object adds no option", () => {
    const code = `export const style = { overlay: "rgba(0,0,0,.5)", preload: "auto" };\nexport const S = defineScene("S", () => {});`;
    expect(featuresOf(code)).toEqual(["scenes"]);
  });

  it("P3 P4 plain object, other function: none", () => {
    const plain = `export const socket = { keepAlive: true, canEnter: 1 };\nexport const S = defineScene("S", () => {});`;
    expect(featuresOf(plain)).toEqual(["scenes"]);
    const zone = `import { defineZone } from "@gwenjs/core/zone";\nexport const Forest = defineZone("Forest", { area, preload: () => loadForest(), keepAlive: true, canEnter: () => true, overlay: "fog" });\nexport const S = defineScene("S", () => {});`;
    expect(featuresOf(zone)).toEqual(["scenes"]);
  });
});

describe("gwen:features scan — names", () => {
  it("A1 aliased defineScene and onPreload", () => {
    const aliased = `import { defineScene as scene, onPreload as pre } from "@gwenjs/core/scene"; export const Level = scene("Level", () => { pre(async () => {}); });`;
    expect(optionsOf(aliased)).toEqual(["scenePreload"]);
    const namespace = `import * as gwen from "@gwenjs/core/scene"; export const Level = gwen.defineScene("Level", () => { gwen.onPreload(async () => {}); });`;
    expect(optionsOf(namespace)).toEqual(["scenePreload"]);
    const member = `export const Level = engine.scene.defineScene("Level", () => {}, { keepAlive: true });`;
    expect(optionsOf(member)).toEqual(["sceneKeepAlive"]);
    const destructured = `const { defineScene: ds } = await import("@gwenjs/core/scene"); export const L = ds("L", () => {}, { overlay: "modal" });`;
    expect(optionsOf(destructured)).toEqual(["sceneStack"]);
  });

  it("A13 escaped defineScene: four flags, doubt", () => {
    const uses = featureUsesIn(`${SCENE}export const Menu = { defineScene };`, "src/x.ts");
    expect(uses.map((use) => [use.feature, use.doubt]).sort()).toEqual([
      ["sceneGuards", true],
      ["sceneKeepAlive", true],
      ["scenePreload", true],
      ["sceneStack", true],
      ["scenes", false],
    ]);
  });

  const ESCAPED = [
    ["sceneGuards", true],
    ["sceneKeepAlive", true],
    ["scenePreload", true],
    ["sceneStack", true],
    ["scenes", false],
  ];
  const flagsOf = (code: string): (string | boolean)[][] =>
    featureUsesIn(code, "src/x.ts")
      .map((use) => [use.feature, use.doubt])
      .sort();

  it("A13 an export specifier of defineScene is an escape", () => {
    expect(flagsOf(`${SCENE}export { defineScene as ds };`)).toEqual(ESCAPED);
    expect(flagsOf(`${SCENE}const ds = defineScene; export { ds };`)).toEqual(ESCAPED);
  });

  it("A13 an exported alias declarator of defineScene is an escape", () => {
    expect(flagsOf(`${SCENE}export const ds = defineScene;`)).toEqual(ESCAPED);
  });

  it("A13 a re-export from another module is no use", () => {
    expect(flagsOf(`export { defineScene } from "./other.js";`)).toEqual([]);
  });
});

describe("gwen:features scan — boundaries", () => {
  it("E4 comment, string and template are not a use", () => {
    const code = [
      `// defineScene("P", () => {}, { overlay: "modal" })`,
      `/* onPreload(() => {}) */`,
      `export const doc = "defineScene(x, y, { keepAlive: true })";`,
      "export const t = `onPreload()`;",
      `export const S = defineScene("S", () => {});`,
    ].join("\n");
    expect(featureUsesIn(code, "src/x.ts").map((use) => [use.feature, use.line])).toEqual([
      ["scenes", 5],
    ]);
  });

  it("E5 E6 bare auto-import, file and line", () => {
    expect(optionsOf(`export const L = defineScene("L", () => { onPreload(() => {}); });`)).toEqual(
      ["scenePreload"],
    );
    const uses = featureUsesIn(
      `\n\nexport const Pause = defineScene("Pause", () => {}, { overlay: "modal" });`,
      "src/scenes/Pause.ts",
    );
    expect(uses.map((use) => [use.feature, use.file, use.line, use.doubt]).sort()).toEqual([
      ["sceneStack", "src/scenes/Pause.ts", 3, false],
      ["scenes", "src/scenes/Pause.ts", 3, false],
    ]);
  });

  it("E7 a call turns scenes on, empty and comment-only none", () => {
    expect(featuresOf(`export const S = defineScene("S", () => {});`)).toEqual(["scenes"]);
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
