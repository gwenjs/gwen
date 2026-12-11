import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORE_SPECIFIER = /^@gwenjs\/core(\/|$)/;
const MOCK_CALLS = new Set(["mock", "doMock", "unmock", "doUnmock", "importActual", "importMock"]);

function listFiles(dir: string, suffix: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full, suffix));
    else if (entry.name.endsWith(suffix)) files.push(full);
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
  for (const file of listFiles(dir, ".ts")) {
    for (const specifier of specifiersOf(file)) {
      if (CORE_SPECIFIER.test(specifier) && !allowed(specifier)) {
        hits.push(`${path.relative(pkgRoot, file)} -> ${specifier}`);
      }
    }
  }
  return hits.sort();
}

describe("core specifiers", () => {
  // The declaration part needs `pnpm build` (CI builds before it tests). A missing build FAILS: it never skips.
  it("core stays peer and dev, src imports no core path, d.ts has no gwen id", () => {
    const manifest = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(manifest.dependencies?.["@gwenjs/core"]).toBeUndefined();
    expect(manifest.peerDependencies?.["@gwenjs/core"]).toBe("workspace:^");
    expect(manifest.devDependencies?.["@gwenjs/core"]).toBe("workspace:^");
    expect(coreHits(path.join(pkgRoot, "src"), () => false)).toEqual([]);

    const dist = path.join(pkgRoot, "dist");
    expect(existsSync(dist), `${dist} is missing: run pnpm build first`).toBe(true);
    const gwenIds: string[] = [];
    for (const file of listFiles(dist, ".d.ts")) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (line.includes("#gwen/")) gwenIds.push(`${path.relative(pkgRoot, file)}:${index + 1}`);
        });
    }
    expect(gwenIds).toEqual([]);
  });

  it("tests and bench import only core testing and node", () => {
    const allowed = (specifier: string): boolean =>
      specifier === "@gwenjs/core/testing" || specifier === "@gwenjs/core/node";
    const hits = [
      ...coreHits(path.join(pkgRoot, "tests"), allowed),
      ...coreHits(path.join(pkgRoot, "bench"), allowed),
    ];
    expect(hits).toEqual([]);
  });
});
