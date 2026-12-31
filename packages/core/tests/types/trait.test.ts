/** The types of the traits, compiled against the core sources. */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(here, "trait.probe.ts");
const probe = [
  'import { expectTypeOf } from "vitest";',
  'import { defineTrait, useTrait, useTraitOf } from "../../src/actor/index.js";',
  "type Hit = { hit: (n: number) => void; hp: number };",
  'const Damageable = defineTrait<Hit>("damageable");',
  "declare const id: Parameters<ReturnType<typeof useTraitOf>>[0];",
  "useTrait(Damageable, { hit: (n) => void n.toFixed(), hp: 1 });",
  "expectTypeOf(useTraitOf(Damageable)(id)).toEqualTypeOf<Hit | undefined>();",
  "useTrait(Damageable, { hp: 1 });",
  "useTrait(Damageable, { hit: (n: string) => void n, hp: 1 });",
  "useTrait(Damageable, { hit: () => {}, hp: 1, extra: 1 });",
  "useTraitOf(Damageable)(id).hp;",
  "useTraitOf(Damageable)(id)?.name;",
  "declare const half: { hp: number };",
  "useTrait(Damageable, half);",
  "Damageable.given;",
];
/**
 * Incomplete, wrong, too wide, maybe `undefined`, no such member, incomplete in a variable, and
 * what a trait stores, which is not its API.
 */
const REFUSED = [8, 9, 10, 11, 12, 14, 15];

/** The lines of the probe the compiler refuses. */
function refusedLines(): number[] {
  const config = resolve(here, "../../tsconfig.test.json");
  const system = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} };
  const parsed = ts.getParsedCommandLineOfConfigFile(config, { types: [] }, system);
  if (parsed === undefined) return expect.fail("no tsconfig.test.json");
  const host = ts.createCompilerHost(parsed.options, true);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => path === file || fileExists(path);
  host.readFile = (path) => (path === file ? probe.join("\n") : readFile(path));
  const program = ts.createProgram([file], parsed.options, host);
  const source = program.getSourceFile(file);
  if (source === undefined) return expect.fail(`${file} is not in the program`);
  const reported = ts.getPreEmitDiagnostics(program, source);
  const lines = reported.map((d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1);
  return [...new Set(lines)].sort((a, b) => a - b);
}

describe("trait types, compiled against the core sources", () => {
  it("trait types", () => {
    expect(refusedLines()).toEqual(REFUSED);
  }, 120_000);
});
