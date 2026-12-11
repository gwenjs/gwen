import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entry = path.join(pkgRoot, "dist", "module.js");

/** Module specifiers of the import and export declarations of a file. */
function specifiersOf(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: string[] = [];
  for (const statement of source.statements) {
    if (
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      found.push(statement.moduleSpecifier.text);
    }
  }
  return found;
}

describe("physics2d config module entry", () => {
  // The built part needs `pnpm build` (CI builds before it tests). A missing build FAILS: it never skips.
  it("config reads the module entry and the build loads in node", () => {
    const physicsCore = specifiersOf(path.join(pkgRoot, "src", "config.ts")).filter((specifier) =>
      specifier.startsWith("@gwenjs/physics-core"),
    );
    expect(physicsCore).not.toContain("@gwenjs/physics-core");

    expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
    // A native `node` child: vitest's own resolver aliases `#gwen/*`, plain node does not.
    const script = `const m = await import(${JSON.stringify(pathToFileURL(entry).href)});
process.stdout.write(JSON.stringify({ name: m.default.meta.name }));`;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
    });
    expect(child.stderr).toBe("");
    expect(JSON.parse(child.stdout)).toEqual({ name: "@gwenjs/physics2d" });
  });
});
