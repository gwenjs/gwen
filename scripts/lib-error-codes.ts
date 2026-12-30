import { readFileSync } from "node:fs";
import ts from "typescript";

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

/** `Physics2DErrorCodes.STALE_ENTITY` -> `PHYSICS2D:STALE_ENTITY`, from a generated errors file. */
function readCodes(file: string): Map<string, string> {
  const codes = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.initializer)) {
      const holder = node.parent.parent;
      const owner = ts.isAsExpression(holder) ? holder.parent : holder;
      if (ts.isVariableDeclaration(owner))
        codes.set(`${owner.name.getText()}.${node.name.getText()}`, node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file, readFileSync(file, "utf8")));
  return codes;
}

function isAssigned(node: ts.Node): boolean {
  const { parent } = node;
  if (!ts.isBinaryExpression(parent) || parent.left !== node) return false;
  const { kind } = parent.operatorToken;
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

/**
 * Package lib builds replace each read of one code, `Physics2DErrorCodes.STALE_ENTITY`, with its
 * string. A bundler keeps the whole object as soon as one member is read, so a game had every code
 * of the package. The public object stays in `dist`: only the reads inside the package change.
 *
 * `generated` is the absolute path of the `src/errors.generated.ts` of the package.
 */
export function gwenLibErrorCodes(generated: string): {
  name: string;
  apply: "build";
  enforce: "pre";
  transform(code: string, id: string): { code: string; map: null } | null;
} {
  const codes = readCodes(generated);
  return {
    name: "gwen:lib-error-codes",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith(".ts") || !code.includes("ErrorCodes.")) return null;
      let next = "";
      let from = 0;
      const visit = (node: ts.Node): void => {
        const text = ts.isPropertyAccessExpression(node) ? codes.get(node.getText()) : undefined;
        if (text === undefined || isAssigned(node)) return ts.forEachChild(node, visit);
        next += code.slice(from, node.getStart()) + JSON.stringify(text);
        from = node.getEnd();
      };
      visit(parse(id, code));
      return from === 0 ? null : { code: next + code.slice(from), map: null };
    },
  };
}
