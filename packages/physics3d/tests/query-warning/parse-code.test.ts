import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const file = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../src/query-warning/oxc.ts",
);
const text = readFileSync(file, "utf8");
const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

const WHOLE_CODE = "VITE:TRANSFORM_PARSE_FAILED";
const REASON = "TRANSFORM_PARSE_FAILED";

/** Every string piece of the file: literals, template heads and template spans. */
function stringPieces(): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

function pieceText(node: ts.Node): string {
  return ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) ? node.text : "";
}

/** Name of the `const` whose object literal holds `node` as a property value, or `undefined`. */
function codesMapOf(node: ts.Node): string | undefined {
  const assignment = node.parent;
  if (!ts.isPropertyAssignment(assignment) || assignment.initializer !== node) return undefined;
  const object = assignment.parent;
  if (!ts.isObjectLiteralExpression(object)) return undefined;
  const declaration = ts.isAsExpression(object.parent) ? object.parent.parent : object.parent;
  if (declaration === undefined || !ts.isVariableDeclaration(declaration)) return undefined;
  return ts.isIdentifier(declaration.name) ? declaration.name.text : undefined;
}

describe("parse failure code of the query-warning helpers", () => {
  it("writes the whole code once, as the value of an ErrorCodes map", () => {
    const whole = stringPieces().filter((piece) => pieceText(piece) === WHOLE_CODE);
    expect(whole).toHaveLength(1);
    const owner = whole[0] === undefined ? undefined : codesMapOf(whole[0]);
    expect(owner?.endsWith("ErrorCodes")).toBe(true);
  });

  it("does not build the code from pieces", () => {
    const pieces = stringPieces().filter(
      (piece) => pieceText(piece).includes(REASON) && pieceText(piece) !== WHOLE_CODE,
    );
    expect(pieces.map(pieceText)).toEqual([]);
  });

  it("says in a TSDoc that the parse copy is a debt of packages/vite/src/pipeline/parse.ts", () => {
    const docs = [...text.matchAll(/\/\*\*[\s\S]*?\*\//g)].map((match) => match[0]);
    const debt = docs.filter(
      (doc) =>
        doc.includes("packages/vite/src/pipeline/parse.ts") && doc.toLowerCase().includes("debt"),
    );
    expect(debt).toHaveLength(1);
  });
});
