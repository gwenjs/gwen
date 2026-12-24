/** The types of `useStates()`, compiled against the core sources: a runtime check cannot see them. */
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const file = `${packageDir}/tests/types/__use-states.ts`;
const lines = [
  'import { useStates } from "../../src/actor/index.js";',
  "export const run = (): void => {",
  '  const m = useStates("idle", { idle: {}, run: { update: (dt) => void dt.toFixed() } });',
  '  m.go("run");',
  '  const current: "idle" | "run" = m.current;',
  '  m.go("jump");',
  '  useStates("jump", { idle: {} });',
  '  useStates("idle", { idle: { entre: () => {} } });',
  "  m.current = current;",
  "};",
];

function refusedLines(snippet: readonly string[]): number[] {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    `${packageDir}/tsconfig.json`,
    { noEmit: true, composite: false, rootDir: packageDir },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (parsed === undefined) throw new Error("no tsconfig");
  const text = snippet.join("\n");
  const host = ts.createCompilerHost(parsed.options, true);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => path === file || fileExists(path);
  host.readFile = (path) => (path === file ? text : readFile(path));
  const program = ts.createProgram([file], parsed.options, host);
  const source = program.getSourceFile(file);
  if (source === undefined) throw new Error("the snippet is not in the program");
  // The snippet only: the sources it imports are the business of `pnpm typecheck`.
  const reported = ts
    .getPreEmitDiagnostics(program, source)
    .map((d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1);
  return [...new Set(reported)].sort((a, b) => a - b);
}

describe("useStates, compiled against the core sources", () => {
  it("unknown names", () => {
    // An unknown `go`, first state or callback name, and a write of `current`.
    expect(refusedLines(lines)).toEqual([6, 7, 8, 9]);
  }, 120_000);

  it("public state types", () => {
    const entry = [
      'import type { State, States } from "../../src/actor/index.js";',
      'import type * as Own from "../../src/actor/runtime/use-states.js";',
      "type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;",
      "export const state: Same<State, Own.State> = true;",
      'export const states: Same<States<"a">, Own.States<"a">> = true;',
    ];
    expect(refusedLines(entry)).toEqual([]);
  }, 120_000);
});
