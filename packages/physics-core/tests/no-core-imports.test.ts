import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORE_SPECIFIER = /^@gwenjs\/core(\/|$)/;
const MOCK_CALLS = new Set(["mock", "doMock", "unmock", "doUnmock", "importActual", "importMock"]);

function listTs(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listTs(full));
    else if (entry.name.endsWith(".ts")) files.push(full);
  }
  return files;
}

/** Every module specifier of a file: import, import type, import(), export from, and the mock helpers of vitest. */
function specifiersOf(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push(node.argument.literal.text);
    } else if (ts.isCallExpression(node)) {
      const [first] = node.arguments;
      const callee = node.expression;
      const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isMockCall =
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "vi" &&
        MOCK_CALLS.has(callee.name.text);
      if ((isDynamicImport || isMockCall) && first && ts.isStringLiteralLike(first)) {
        found.push(first.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function coreHits(dir: string, allowed: (specifier: string) => boolean): string[] {
  const hits: string[] = [];
  for (const file of listTs(dir)) {
    for (const specifier of specifiersOf(file)) {
      if (CORE_SPECIFIER.test(specifier) && !allowed(specifier)) {
        hits.push(`${path.relative(pkgRoot, file)} -> ${specifier}`);
      }
    }
  }
  return hits.sort();
}

describe("core specifiers", () => {
  it("manifest keeps core in peer and dev and source imports no core path", () => {
    const manifest = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(manifest.dependencies?.["@gwenjs/core"]).toBeUndefined();
    expect(manifest.peerDependencies?.["@gwenjs/core"]).toBe("workspace:^");
    expect(manifest.devDependencies?.["@gwenjs/core"]).toBe("workspace:^");
    expect(coreHits(path.join(pkgRoot, "src"), () => false)).toEqual([]);
  });

  it("test files import only the core testing and node entries", () => {
    const hits = coreHits(
      path.join(pkgRoot, "tests"),
      (specifier) => specifier === "@gwenjs/core/testing" || specifier === "@gwenjs/core/node",
    );
    expect(hits).toEqual([]);
  });
});
