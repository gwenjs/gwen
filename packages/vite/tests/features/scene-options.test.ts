// gwen:features — the options of one defineScene call: which flag each one turns on.
import { describe, expect, it } from "vitest";
import { featureUsesIn } from "../../src/features/scan.js";

const SCENE = `import { defineScene } from "@gwenjs/core/scene";\n`;

/** The `[feature, doubt]` pairs of one module, sorted. */
const usesOf = (code: string): (string | boolean)[][] =>
  featureUsesIn(code, "src/x.ts")
    .map((use) => [use.feature, use.doubt])
    .sort();

/** One scene with `options` as its third argument. */
const scene = (options: string): string =>
  `${SCENE}export const S = defineScene("S", () => {}, ${options});`;

const FOUR_DOUBTS = [
  ["sceneGuards", true],
  ["sceneKeepAlive", true],
  ["scenePreload", true],
  ["sceneStack", true],
  ["scenes", false],
];

describe("gwen:features scene options", () => {
  it("P1 look-alike object, real option", () => {
    const lookAlike = `export const style = { overlay, preload };\n`;
    expect(usesOf(`${SCENE}${lookAlike}`)).toEqual([]);
    expect(usesOf(`${lookAlike}${scene(`{ overlay: "modal" }`)}`)).toEqual([
      ["sceneStack", false],
      ["scenes", false],
    ]);
  });

  it("P3 plain object, real preload", () => {
    const plain = `export const socket = { keepAlive: true, canEnter: 1 };\n`;
    expect(usesOf(plain)).toEqual([]);
    expect(usesOf(`${plain}${scene(`{ preload }`)}`)).toEqual([
      ["scenePreload", false],
      ["scenes", false],
    ]);
  });

  it("P4 defineZone, real keepAlive", () => {
    const zone = `export const Forest = defineZone("Forest", { preload, keepAlive, canEnter, overlay });\n`;
    expect(usesOf(zone)).toEqual([]);
    expect(usesOf(`${zone}${scene(`{ keepAlive: true }`)}`)).toEqual([
      ["sceneKeepAlive", false],
      ["scenes", false],
    ]);
  });

  it("E1 each option, own flag", () => {
    expect(usesOf(scene(`{ overlay: "modal" }`))).toEqual([
      ["sceneStack", false],
      ["scenes", false],
    ]);
    expect(usesOf(scene(`{ keepAlive: true }`))).toEqual([
      ["sceneKeepAlive", false],
      ["scenes", false],
    ]);
    expect(usesOf(scene(`{ canEnter: () => true }`))).toEqual([
      ["sceneGuards", false],
      ["scenes", false],
    ]);
    expect(usesOf(scene(`{ preload: async () => {} }`))).toEqual([
      ["scenePreload", false],
      ["scenes", false],
    ]);
  });

  it("E2 false and undefined options", () => {
    const off = `{ keepAlive: false, overlay: undefined, canEnter: undefined, preload: undefined }`;
    expect(usesOf(scene(off))).toEqual([["scenes", false]]);
    const guarded = `{ keepAlive: false, overlay: undefined, canEnter() {}, preload: undefined }`;
    expect(usesOf(scene(guarded))).toEqual([
      ["sceneGuards", false],
      ["scenes", false],
    ]);
  });

  it("A6 a string key", () => {
    expect(usesOf(scene(`{ "overlay": "modal" }`))).toEqual([
      ["sceneStack", false],
      ["scenes", false],
    ]);
  });

  it("A7a alias and computed string key", () => {
    const alias = `${SCENE}const define = defineScene;\nexport const M = define("M", f, { ["keepAlive"]: true });`;
    expect(usesOf(alias)).toEqual([
      ["sceneKeepAlive", false],
      ["scenes", false],
    ]);
  });

  it("A8 a method shorthand", () => {
    expect(usesOf(scene(`{ canEnter() { return true; } }`))).toEqual([
      ["sceneGuards", false],
      ["scenes", false],
    ]);
  });

  it("M4 variable options or key: four flags, doubt", () => {
    const variable = `${SCENE}const o = { overlay: "modal" };\nexport const S = defineScene("S", f, o);`;
    expect(usesOf(variable)).toEqual(FOUR_DOUBTS);
    const computed = `${SCENE}const key = pick();\nexport const S = defineScene("S", f, { [key]: true });`;
    expect(usesOf(computed)).toEqual(FOUR_DOUBTS);
  });

  it("M5 spread options: four flags, doubt", () => {
    const spread = `${SCENE}import { shared } from "./shared.js";\nexport const S = defineScene("S", f, { ...shared });`;
    expect(usesOf(spread)).toEqual(FOUR_DOUBTS);
  });

  it("B empty, undefined, null, all four", () => {
    expect(usesOf(scene(`{}`))).toEqual([["scenes", false]]);
    expect(usesOf(scene(`undefined`))).toEqual([["scenes", false]]);
    expect(usesOf(scene(`null`))).toEqual([["scenes", false]]);
    const all = `{ overlay: "modal", keepAlive: true, canEnter: () => true, preload: () => {} }`;
    expect(usesOf(scene(all))).toEqual([
      ["sceneGuards", false],
      ["sceneKeepAlive", false],
      ["scenePreload", false],
      ["sceneStack", false],
      ["scenes", false],
    ]);
  });
});
