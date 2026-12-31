/**
 * The pipeline takes `GwenDefiner` from `@gwenjs/schema` and names a callee for each kind. Proof
 * by the TypeScript program, with schema resolved to its source: its `dist` may be stale.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const viteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = path.join(viteRoot, "src/pipeline/types.ts");
const SCHEMA_SRC = path.resolve(viteRoot, "../schema/src");

/** The program of `types.ts`, with `text` in place of its content. */
function check(text: string) {
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { "@gwenjs/schema": [path.join(SCHEMA_SRC, "index.ts")] },
    types: ["node"],
  };
  const host = ts.createCompilerHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, version, onError, fresh) =>
    path.resolve(fileName) === TYPES
      ? ts.createSourceFile(fileName, text, version, true)
      : read(fileName, version, onError, fresh);
  const program = ts.createProgram([TYPES], options, host);
  const source = program.getSourceFile(TYPES);
  if (source === undefined) throw new Error(`No source file ${TYPES}`);
  const diagnostics = [
    ...program.getSyntacticDiagnostics(source),
    ...program.getSemanticDiagnostics(source),
  ];
  return { checker: program.getTypeChecker(), source, diagnostics };
}

/** The files that declare the `GwenDefiner` that `types.ts` exports, relative to schema. */
function declaredIn({ checker, source }: ReturnType<typeof check>): string[] {
  const module = checker.getSymbolAtLocation(source);
  const exported = module === undefined ? [] : checker.getExportsOfModule(module);
  const symbol = exported.find((each) => each.name === "GwenDefiner");
  if (symbol === undefined) return [];
  const target =
    (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);
  return (target.declarations ?? []).map((each) =>
    path.relative(SCHEMA_SRC, each.getSourceFile().fileName),
  );
}

describe("definer type", () => {
  it("the pipeline takes GwenDefiner from schema", () => {
    const text = readFileSync(TYPES, "utf8");
    const real = check(text);
    expect(declaredIn(real)).toStrictEqual(["definer.ts"]);
    expect(real.diagnostics).toStrictEqual([]);

    const missing = text.replace(/\n\s*zone: "defineZone",/, "");
    expect(missing).not.toBe(text);
    const { diagnostics } = check(missing);
    const at = diagnostics.map(({ start = 0 }) => missing.slice(start).split("\n")[0]);
    expect(at).toStrictEqual(['satisfies Record<GwenDefiner["makes"], GwenCallee>;']);
  }, 60_000);
});
