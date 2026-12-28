/** The types of `defineCollisions()`, compiled against the sources. */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const probeFile = resolve(here, "collision-groups.probe.ts");
const probe = [
  'import { defineCollisions, type PhysicsGroup } from "../src/index.js";',
  "declare function use(group: PhysicsGroup): void;",
  'export const Groups = defineCollisions({ player: ["ground"], ground: [] });',
  "use(Groups.player);",
  "use(Groups.plyer);",
  'use("player");',
  'use({ name: "player", membership: 1, filter: 1 });',
  'export const Bad = defineCollisions({ player: ["groud"], ground: [] });',
  'Groups.player.name = "x";',
];

/** A game that reads the masks a group no longer shows, then makes a group by hand. */
const hidden = [
  'import { defineCollisions, type PhysicsGroup } from "../src/index.js";',
  "declare function use(group: PhysicsGroup): void;",
  'const Groups = defineCollisions({ player: ["ground"], ground: [] });',
  "export const name: string = Groups.player.name;",
  "export const filter: number = Groups.player.filter;",
  "export const membership: number = Groups.player.membership;",
  'use({ name: "player" });',
];

/** The lines of the probe that the compiler refuses. */
function refusedLines(lines: readonly string[]): number[] {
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
  const reported = ts.getPreEmitDiagnostics(program, source);
  const refused = reported.map((d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1);
  return [...new Set(refused)].sort((a, b) => a - b);
}

/** A game that links the groups of a kit, then each mistake it can make. */
const crossTable = [
  'import { defineCollisions } from "../src/index.js";',
  'const Kit = defineCollisions({ hero: ["ground"], ground: [] });',
  'export const Ok = defineCollisions({ crate: [Kit.ground, "crate"], box: ["crate", Kit.hero] });',
  'export const Crat = defineCollisions({ crate: ["crat"] });',
  "export const Grond = defineCollisions({ crate: [Kit.grond] });",
  'export const Text = defineCollisions({ crate: ["ground"] });',
  'export const Mixed = defineCollisions({ crate: [Kit.ground, "crat"] });',
];

/** A game that links two tables it does not own, then gives `linkGroups` what is no group. */
const linkedGroups = [
  'import { defineCollisions, linkGroups } from "../src/index.js";',
  "const Kit = defineCollisions({ hero: [] });",
  "const Foes = defineCollisions({ enemy: [] });",
  "linkGroups(Kit.hero, Foes.enemy);",
  'linkGroups("hero", Foes.enemy);',
  'linkGroups(Kit.hero, "enemy");',
  'linkGroups(Kit.hero, { name: "enemy" });',
];

describe("defineCollisions types", () => {
  it("linkGroups takes two groups only", () => {
    // Lines 1 to 4 are correct. Each later line holds one mistake.
    expect(refusedLines(linkedGroups)).toEqual([5, 6, 7]);
  }, 120_000);

  it("a wrong group name or a hand-made group is a type error", () => {
    // Lines 1 to 4 are correct. Each later line holds one mistake.
    expect(refusedLines(probe)).toEqual([5, 6, 7, 8, 9]);
  }, 120_000);

  it("a group hides its masks", () => {
    // Lines 1 to 4 are correct. Each later line holds one mistake.
    expect(refusedLines(hidden)).toEqual([5, 6, 7]);
  }, 120_000);

  it("cross-table typos", () => {
    // Lines 1 to 3 are correct. Each later line holds one mistake.
    expect(refusedLines(crossTable)).toEqual([4, 5, 6, 7]);
  }, 120_000);
});
