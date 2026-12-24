/** The `ActorSelf` of `useSelf()`, compiled against the core sources: a runtime check cannot see a type. */
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const file = `${packageDir}/tests/types/__use-self.ts`;
const SAME =
  "type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;";
const lines = [
  'import type { ActorSelf } from "../../src/actor/runtime/use-self.js";',
  'import type { EntityId } from "../../src/engine/engine-api.js";',
  SAME,
  "export const exact: Same<ActorSelf, { readonly id: EntityId; release(): void }> = true;",
  "export const writeId = (self: ActorSelf): void => { self.id = self.id; };",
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

describe("useSelf, compiled against the core sources", () => {
  it("ActorSelf has a read-only id and release", () => {
    expect(refusedLines(lines)).toEqual([5]);
  }, 120_000);

  it("ActorSelf is exported by the actor entry", () => {
    const entry = [
      'import type { ActorSelf } from "../../src/actor/index.js";',
      'import type { useSelf } from "../../src/actor/runtime/use-self.js";',
      SAME,
      "export const same: Same<ActorSelf, ReturnType<typeof useSelf>> = true;",
    ];
    expect(refusedLines(entry)).toEqual([]);
  }, 120_000);
});
