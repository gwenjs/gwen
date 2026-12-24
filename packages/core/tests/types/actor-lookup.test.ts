/** The types of `useActorLookup()`, compiled against the core sources. */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const accepted = resolve(here, "actor-lookup.test-d.ts");
const refused = resolve(here, "actor-lookup.probe.ts");
const probe = [
  'import { defineActor, definePrefab, useActorLookup } from "../../src/actor/index.js";',
  "const Enemy = defineActor(definePrefab([]), () => ({ hit: () => 1 }));",
  "const Boss = defineActor(definePrefab([]), () => ({ hit: () => 1, phase: 1 }));",
  "export const lookup = useActorLookup([Enemy, Boss]);",
  "declare const id: Parameters<typeof lookup.get>[0];",
  "lookup.get(id)?.hit();",
  "lookup.get(id)?.phase;",
  "useActorLookup({});",
];

/** The lines the compiler refuses, in the type test and in the probe. */
function refusedLines(): number[][] {
  const config = resolve(here, "../../tsconfig.test.json");
  const system = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} };
  const parsed = ts.getParsedCommandLineOfConfigFile(config, { types: [] }, system);
  if (parsed === undefined) return expect.fail("no tsconfig.test.json");
  const host = ts.createCompilerHost(parsed.options, true);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => path === refused || fileExists(path);
  host.readFile = (path) => (path === refused ? probe.join("\n") : readFile(path));
  const program = ts.createProgram([accepted, refused], parsed.options, host);
  return [accepted, refused].map((file) => {
    const source = program.getSourceFile(file);
    if (source === undefined) return expect.fail(`${file} is not in the program`);
    const reported = ts.getPreEmitDiagnostics(program, source);
    const lines = reported.map((d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1);
    return [...new Set(lines)].sort((a, b) => a - b);
  });
}

describe("useActorLookup types, compiled against the core sources", () => {
  it("lookup types compile", () => {
    // Probe line 7 reads a member of one definition only, line 8 passes no definition.
    expect(refusedLines()).toEqual([[], [7, 8]]);
  }, 120_000);
});
