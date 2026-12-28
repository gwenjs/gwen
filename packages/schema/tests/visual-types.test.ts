/** The types of a drawing, compiled against the sources with the options of `tsconfig.test.json`. */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const probeFile = resolve(here, "visual.probe.ts");

interface Refusal {
  readonly line: number;
  readonly text: string;
}

/** What the compiler says of the probe. */
function compile(lines: readonly string[]): Refusal[] {
  const config = resolve(here, "../tsconfig.test.json");
  const system = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} };
  const parsed = ts.getParsedCommandLineOfConfigFile(config, { types: [] }, system);
  if (parsed === undefined) return expect.fail("no tsconfig.test.json");
  const host = ts.createCompilerHost(parsed.options, true);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => path === probeFile || fileExists(path);
  host.readFile = (path) => (path === probeFile ? lines.join("\n") : readFile(path));
  const program = ts.createProgram([probeFile], parsed.options, host);
  const source = program.getSourceFile(probeFile);
  if (source === undefined) return expect.fail("the probe is not in the program");
  return ts.getPreEmitDiagnostics(program, source).map((found) => ({
    line: source.getLineAndCharacterOfPosition(found.start ?? 0).line + 1,
    text: ts.flattenDiagnosticMessageText(found.messageText, "\n"),
  }));
}

function refusedLines(refusals: readonly Refusal[]): number[] {
  return [...new Set(refusals.map((refusal) => refusal.line))].sort((a, b) => a - b);
}

/** The lines of a probe that hold a mistake. */
function mistakes(lines: readonly string[]): number[] {
  return lines.flatMap((text, index) => (text.endsWith("// refused") ? [index + 1] : []));
}

const HEADER = [
  'import type { AssetRef, BoxLook, HexColor, ImageLook, VisualEntry } from "../src/index.js";',
  "declare const visual: VisualEntry;",
  'declare const image: AssetRef<"image">;',
  "declare const dark: boolean;",
  'const handle = visual.useBox({ w: 1, h: 1, color: "#fff" });',
  "const picture = visual.useImage({ image });",
];

/** The four places a colour is written. */
function written(colour: string, mark: string): string[] {
  return [
    `visual.useBox({ w: 1, h: 1, color: ${colour} });${mark}`,
    `visual.useImage({ image, tint: ${colour} });${mark}`,
    `handle.set({ color: ${colour} });${mark}`,
    `picture.set({ tint: ${colour} });${mark}`,
  ];
}

const NOT_HEX = ["rgb(200 30 90)", "red", "#red", "#12", "#c81e5", "#c81e5a80"];

describe("drawing types", () => {
  it("a colour that is not hex is refused", () => {
    const probe = [
      ...HEADER,
      "declare const typed: string;",
      ...written('"#c81e5a"', ""),
      ...NOT_HEX.flatMap((colour) => written(JSON.stringify(colour), " // refused")),
      ...written("typed", " // refused"),
      ...written('dark ? "#fff" : "#12"', " // refused"),
    ];
    expect(refusedLines(compile(probe))).toEqual(mistakes(probe));
  }, 120_000);

  it("the refused colour names the rule", () => {
    const probe = [
      ...HEADER,
      ...written('"red"', " // refused"),
      ...written('"#12"', " // refused"),
    ];
    const refusals = compile(probe);
    expect(refusedLines(refusals)).toEqual(mistakes(probe));
    for (const refusal of refusals) expect(refusal.text).toContain("write #rgb or #rrggbb");
  }, 120_000);

  it("every valid look compiles", () => {
    const probe = [
      ...HEADER,
      "declare const hex: HexColor;",
      "declare const whole: BoxLook;",
      "declare const part: Partial<BoxLook>;",
      "declare const shot: ImageLook;",
      ...written("hex", ""),
      ...written('dark ? "#fff" : "#000000"', ""),
      ...written('"#C81E5A"', ""),
      ...written('"#AbC"', ""),
      "visual.useBox(whole);",
      "visual.useImage(shot);",
      "handle.set(whole);",
      "handle.set(part);",
      "handle.set({ w: 2, anchor: [0.5, 1], order: 1, opacity: 0.5, visible: false });",
      "picture.set({ flipX: true, frame: [0, 0, 8, 8], repeat: [1, 1], pixelated: true });",
      "visual.useImage({ image, tint: undefined });",
      "picture.set({ tint: undefined });",
      "void visual.preloadImage(image);",
      'const useBox: VisualEntry["useBox"] = (look) => { const kept: BoxLook = { ...look }; return { set(change) { const next: BoxLook = { ...kept, ...change }; visual.useBox(next); } }; };',
      'const useImage: VisualEntry["useImage"] = (look) => { const kept: ImageLook = { ...look }; return { set(change) { const next: ImageLook = { ...kept, ...change }; visual.useImage(next); } }; };',
      "export const renderer: VisualEntry = { useBox, useImage, preloadImage: async () => {} };",
    ];
    expect(compile(probe)).toEqual([]);
  }, 120_000);

  it("an unknown field of a look is refused", () => {
    const probe = [
      ...HEADER,
      'visual.useBox({ w: 1, h: 1, color: "#fff", colour: "#fff" }); // refused',
      "visual.useImage({ image, flip: true }); // refused",
      'handle.set({ tint: "#fff" }); // refused',
      'picture.set({ color: "#fff" }); // refused',
      "export const wide: ImageLook = { image, alpha: 1 }; // refused",
    ];
    expect(refusedLines(compile(probe))).toEqual(mistakes(probe));
  }, 120_000);

  it("a forwarded colour is still checked", () => {
    const probe = [
      ...HEADER,
      "declare const hex: HexColor;",
      "function box<const C extends HexColor>(look: BoxLook<C>) { return visual.useBox(look); }",
      "function sprite<const C extends HexColor>(look: ImageLook<C>) { return visual.useImage(look); }",
      'box({ w: 1, h: 1, color: "#123" });',
      "box({ w: 1, h: 1, color: hex });",
      'sprite({ image, tint: "#123456" });',
      'box({ w: 1, h: 1, color: "#12" }); // refused',
      'sprite({ image, tint: "red" }); // refused',
    ];
    expect(refusedLines(compile(probe))).toEqual(mistakes(probe));
  }, 120_000);

  it("a look of fewer states does not fit", () => {
    const probe = [
      'import type { BoxLook, HudEntry, Look, LookSubject } from "../src/index.js";',
      'declare const two: Look<"idle" | "run">;',
      'declare const one: Look<"idle">;',
      'declare function actor(look: Look<"idle" | "run">): void;',
      "actor(two);",
      "actor(one); // refused",
      'export const three: Look<"idle" | "run" | "jump"> = two; // refused',
      "declare const subject: LookSubject;",
      "export const state: string = subject.state;",
      'export const plain: LookSubject = { state: "any", facing: -1, w: 1, h: 1, order: 2 };',
      'subject.state = "run"; // refused',
      "two.images = []; // refused",
      "declare const look: BoxLook;",
      "look.w = 2; // refused",
      "declare const hud: HudEntry;",
      'hud.useHudText("score", "top-left").set("1");',
      'hud.useHudText("score", "top-right").set("1");',
      'hud.useHudText("score", "bottom-left"); // refused',
    ];
    expect(refusedLines(compile(probe))).toEqual(mistakes(probe));
  }, 120_000);

  it("a merged entry can be implemented", () => {
    const probe = [
      'import type { GwenContractEntries, GwenImplements } from "../src/index.js";',
      'declare module "../src/index.js" { interface GwenContractEntries { tiles: { useTiles: () => void } } }',
      'export const merged: GwenImplements = { tiles: "./tiles.ts" };',
      'export const known: GwenImplements = { visual: "@gwenjs/renderer-html/visual", hud: "./hud.ts" };',
      "export const none: GwenImplements = {};",
      'export const other: GwenImplements = { sprites: "./sprites.ts" }; // refused',
      'known.visual = "./other.ts"; // refused',
      "declare const entries: GwenContractEntries;",
      "export const members = [entries.visual.useBox, entries.hud.useHudText, entries.tiles.useTiles];",
    ];
    expect(refusedLines(compile(probe))).toEqual(mistakes(probe));
  }, 120_000);
});
