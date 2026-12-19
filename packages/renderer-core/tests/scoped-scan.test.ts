import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");

function listTs(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listTs(full));
    else if (entry.name.endsWith(".ts")) files.push(full);
  }
  return files.sort();
}

/**
 * What a file reads that it does not own: `x["_name"]` or `x._name` where `x` is not `this`
 * (a file reads its own privates through `this`, `layer-manager.ts` included), and any
 * mention of `onCleanupIfActive`.
 */
function offences(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const own = path.basename(file) === "layer-manager.ts";
  const found: string[] = [];
  const at = (node: ts.Node, what: string): void => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    found.push(`${path.relative(src, file)}:${line + 1} ${what}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === "onCleanupIfActive") at(node, "onCleanupIfActive");
    if (!own) {
      if (
        ts.isElementAccessExpression(node) &&
        node.expression.kind !== ts.SyntaxKind.ThisKeyword &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text.startsWith("_")
      ) {
        at(node, `["${node.argumentExpression.text}"]`);
      }
      if (
        ts.isPropertyAccessExpression(node) &&
        node.expression.kind !== ts.SyntaxKind.ThisKeyword &&
        node.name.text.startsWith("_")
      ) {
        at(node, `.${node.name.text}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("source scan of the scope-owned code", () => {
  it("src has no private read", () => {
    const files = listTs(src);
    const hits = files.flatMap(offences);

    expect(hits).toEqual([]);
    expect(files.map((file) => path.relative(src, file))).toContain("use-layer-parallax.ts");
  });
});
