/** The types of `#gwen/backdrop`, compiled against the sources with the options of `tsconfig.test.json`. */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const probeFile = resolve(here, "backdrop.probe.ts");

/** The lines of the probe the compiler refuses. */
function refused(lines: readonly string[]): number[] {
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
  const found = ts
    .getPreEmitDiagnostics(program, source)
    .map((one) => source.getLineAndCharacterOfPosition(one.start ?? 0).line + 1);
  return [...new Set(found)].sort((a, b) => a - b);
}

/** The lines of a probe that hold a mistake. */
function mistakes(lines: readonly string[]): number[] {
  return lines.flatMap((text, index) => (text.endsWith("// refused") ? [index + 1] : []));
}

const HEADER = [
  'import type { AssetRef, BackdropEntry } from "../src/index.js";',
  "declare const backdrop: BackdropEntry;",
  'declare const image: AssetRef<"image">;',
  "const grid = { tiles: [1, 0], mapWidthTiles: 2, mapHeightTiles: 1 };",
  "const tiles = backdrop.useTiles({ grid, image });",
  "const scenery = backdrop.useScenery({ image });",
];

describe("backdrop types", () => {
  it("every valid backdrop compiles", () => {
    const probe = [
      ...HEADER,
      "backdrop.useTiles({ grid: { tiles: new Uint16Array(4), mapWidthTiles: 2, mapHeightTiles: 2, tileSizePx: 32 }, image, pixelated: true, at: [-320, -180], parallax: [0.5, 0], front: true, order: 0.5, opacity: 0.5, visible: false });",
      'backdrop.useScenery({ image, repeat: "x", pixelated: true, at: [1, 2], parallax: [1, 1], front: false, order: -1, opacity: 1, visible: true });',
      'backdrop.useScenery({ image, repeat: "y" });',
      'backdrop.useScenery({ image, repeat: "both" });',
      "tiles.set({ at: [1, 2] });",
      "scenery.set({ parallax: [1, 1], order: 1, opacity: 0, visible: true });",
      "tiles.set({});",
    ];
    expect(refused(probe)).toEqual([]);
  }, 120_000);

  it("a wrong backdrop is refused", () => {
    const probe = [
      ...HEADER,
      "tiles.set({ front: true }); // refused",
      "scenery.set({ front: true }); // refused",
      "tiles.set({ grid }); // refused",
      'backdrop.useScenery({ image, repeat: "z" }); // refused',
      "backdrop.useScenery({ image, at: [0] }); // refused",
      "tiles.set({ at: [0] }); // refused",
    ];
    expect(refused(probe)).toEqual(mistakes(probe));
  }, 120_000);

  it("the tiles handle is its own type", () => {
    // The member is merged here only: the interface is empty, so nothing else tells it apart.
    const probe = [
      ...HEADER,
      'declare module "../src/index.js" { interface TilesHandle { readonly probe: true } }',
      "export const onTiles: true = tiles.probe;",
      "export const onScenery = scenery.probe; // refused",
    ];
    expect(refused(probe)).toEqual(mistakes(probe));
  }, 120_000);

  it("implements takes a backdrop", () => {
    const probe = [
      'import type { GwenContractEntries, GwenImplements } from "../src/index.js";',
      'export const one: GwenImplements = { backdrop: "./backdrop.ts" };',
      'export const without: GwenImplements = { visual: "./visual.ts", hud: "./hud.ts" };',
      "export const wrong: GwenImplements = { backdrop: 1 }; // refused",
      "declare const entries: GwenContractEntries;",
      "export const members = [entries.backdrop.useTiles, entries.backdrop.useScenery];",
    ];
    expect(refused(probe)).toEqual(mistakes(probe));
  }, 120_000);
});
