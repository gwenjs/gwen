/** The `define*` of the engine that a bundle runs on import, read in what the bundler renders. */
import ts from "typescript";
import { defineOf, engineImports, propertyOf, unwrap } from "./check-kit-names.js";
import { isRecord } from "./json.js";
import { isStringLiteralLike, parseSource } from "./source-files.js";

/** One `define*` call that stays: `call` is what the message writes. */
export interface KeptDefine {
  readonly call: string;
  readonly file: string;
}

/** `defineActor("name")`: the name is a first string, or the `name` of a first object. */
function written(define: string, first: ts.Expression | undefined): string {
  const value = first === undefined ? undefined : unwrap(first);
  const named =
    value !== undefined && isStringLiteralLike(value) ? value : propertyOf(value, "name");
  return named !== undefined && isStringLiteralLike(named)
    ? `${define}(${JSON.stringify(named.text)})`
    : define;
}

/** True for what waits for a call: a function, and a field of each instance. */
function isDeferred(node: ts.Node): boolean {
  if (ts.isFunctionLike(node)) return true;
  if (!ts.isPropertyDeclaration(node)) return false;
  return node.modifiers?.some((each) => each.kind === ts.SyntaxKind.StaticKeyword) !== true;
}

/** The calls of one rendered module; `imports` are the ones of its chunk. */
function definesIn(
  code: string,
  file: string,
  imports: ReturnType<typeof engineImports>,
): readonly KeptDefine[] {
  const found: KeptDefine[] = [];
  const visit = (node: ts.Node): void => {
    if (isDeferred(node)) return;
    if (ts.isCallExpression(node)) {
      const define = defineOf(node.expression, imports);
      // A module of the build, not of the game.
      if (define !== undefined && define !== "defineGwenModule") {
        found.push({ call: written(define, node.arguments[0]), file });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parseSource({ full: file, relative: file }, code));
  return found;
}

/** The `define*` that stay in the package files of a build result, `fileOf` naming each one. */
export function keptDefines(
  result: unknown,
  fileOf: (id: string) => string | undefined,
): readonly KeptDefine[] {
  const builds: unknown[] = Array.isArray(result) ? result : [result];
  const outputs = builds.flatMap((built): unknown[] =>
    isRecord(built) && Array.isArray(built.output) ? built.output : [],
  );
  return outputs.flatMap((output) => {
    if (!isRecord(output) || !isRecord(output.modules) || typeof output.code !== "string") {
      return [];
    }
    // A module keeps no `import` of its own: the chunk declares the names.
    const chunk = { full: "chunk.js", relative: "chunk.js" };
    const imports = engineImports(parseSource(chunk, output.code));
    return Object.entries(output.modules).flatMap(([id, module]) => {
      const file = fileOf(id);
      if (file === undefined || !isRecord(module) || typeof module.code !== "string") return [];
      return definesIn(module.code, file, imports);
    });
  });
}
