// gwen:features — the options of one defineScene call: which flag each one turns on.
import { describe, expect, it } from "vitest";
import { featureUsesIn } from "../../src/features/scan.js";

const SCENE = `import { defineScene } from "@gwenjs/core/scene";\n`;
const featuresOf = (code: string): string[] =>
  [...new Set(featureUsesIn(code, "src/x.ts").map((use) => use.feature))].sort();
const optionsOf = (code: string): string[] =>
  featuresOf(code).filter((feature) => feature !== "scenes");
const scene = (options: string): string =>
  `${SCENE}export const S = defineScene("S", () => {}, ${options});`;

describe("gwen:features scene options", () => {
  it("E1 each option turns its own flag on", () => {
    expect(optionsOf(scene(`{ overlay: "modal" }`))).toEqual(["sceneStack"]);
    expect(optionsOf(scene(`{ keepAlive: true }`))).toEqual(["sceneKeepAlive"]);
    expect(optionsOf(scene(`{ canEnter: () => true }`))).toEqual(["sceneGuards"]);
    expect(optionsOf(scene(`{ preload: async () => {} }`))).toEqual(["scenePreload"]);
  });

  it("E2 no option, false, undefined: none", () => {
    expect(featuresOf(`export const S = defineScene("S", () => {});`)).toEqual(["scenes"]);
    const off = `export const S = defineScene("S", () => {}, { keepAlive: false, overlay: undefined });`;
    expect(featuresOf(off)).toEqual(["scenes"]);
  });

  it("A6 A7a A8 string key, alias, shorthand", () => {
    expect(optionsOf(scene(`{ "overlay": "modal" }`))).toEqual(["sceneStack"]);
    const alias = `${SCENE}const define = defineScene; export const Map = define("Map", () => {}, { ["keepAlive"]: true });`;
    expect(optionsOf(alias)).toEqual(["sceneKeepAlive"]);
    expect(optionsOf(scene(`{ canEnter() { return true; } }`))).toEqual(["sceneGuards"]);
  });

  it("M4 M5 unreadable options: four flags", () => {
    const four = [
      ["sceneGuards", true],
      ["sceneKeepAlive", true],
      ["scenePreload", true],
      ["sceneStack", true],
    ];
    const doubts = (code: string): (string | boolean)[][] =>
      featureUsesIn(code, "src/x.ts")
        .filter((use) => use.feature !== "scenes")
        .map((use) => [use.feature, use.doubt])
        .sort();
    const variable = `${SCENE}const options = { overlay: "modal" }; export const P = defineScene("P", () => {}, options);`;
    expect(doubts(variable)).toEqual(four);
    expect(
      doubts(
        `${SCENE}const k = "overlay"; export const P = defineScene("P", () => {}, { [k]: true });`,
      ),
    ).toEqual(four);
    const spread = `${SCENE}import { shared } from "./shared"; export const P = defineScene("P", () => {}, { ...shared });`;
    expect(doubts(spread)).toEqual(four);
  });
});
