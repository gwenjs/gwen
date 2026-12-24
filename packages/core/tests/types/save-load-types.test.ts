/** The result of `load()` and a `migrate`, compiled against the core sources. */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(here, "save-load-types.probe.ts");
const lines = [
  'import { defineStore, useSave, type LoadResult } from "../../src/store-entry.js";',
  'const Run = defineStore("run", () => ({ score: 0 }));',
  'const save = useSave({ slot: "main", version: 2, stores: [Run], migrate: (version, data) => {',
  '  const run = data["run"];',
  '  const old = version < 2 && typeof run === "object" && run !== null && "score" in run;',
  "  return { ...data, run: { score: old ? Number(run.score) : 0 } };",
  "} });",
  "export async function load(): Promise<void> {",
  "  const result: LoadResult = await save.load();",
  "  void result.reason;",
  '  if (!result.ok) void (result.reason satisfies "empty" | "corrupt" | "newer");',
  "  else void result.reason;",
  "}",
];

function refusedLines(): number[] {
  const config = resolve(here, "../../tsconfig.test.json");
  const system = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} };
  const parsed = ts.getParsedCommandLineOfConfigFile(config, { types: [] }, system);
  if (parsed === undefined) return expect.fail("no tsconfig.test.json");
  const text = lines.join("\n");
  const host = ts.createCompilerHost(parsed.options, true);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => path === file || fileExists(path);
  host.readFile = (path) => (path === file ? text : readFile(path));
  const program = ts.createProgram([file], parsed.options, host);
  const source = program.getSourceFile(file);
  if (source === undefined) return expect.fail("the snippet is not in the program");
  const reported = [
    ...program.getSyntacticDiagnostics(source),
    ...program.getSemanticDiagnostics(source),
  ].map((d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1);
  return [...new Set(reported)].sort((a, b) => a - b);
}

describe("useSave load, compiled against the core sources", () => {
  it("refused lines", () => {
    expect(refusedLines()).toEqual([10, 12]);
  }, 120_000);
});
