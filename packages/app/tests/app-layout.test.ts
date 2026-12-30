/**
 * `app.ts` keeps `GwenApp` and imports five children that hold the rest. Every file is read as
 * text with the TypeScript parser; the name lists below are the names each child declares.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(pkgRoot, "../..");
const srcRoot = path.join(pkgRoot, "src");

/** Names each child exports, widened from the file-local names of the base `app.ts`. */
const CHILD_EXPORTS: Readonly<Record<string, readonly string[]>> = {
  "kit-validators.ts": [
    "isRecord",
    "quotedTransformName",
    "isTransformName",
    "registeredOwner",
    "sourceTransformInvalid",
    "sourceTransformDuplicate",
    "checkVitePlugin",
  ],
  "module-prepare.ts": ["LoadedModule", "prepareModules"],
  "config-freeze.ts": ["freezeResolved"],
  "module-import.ts": ["loadModule"],
  "gwen-dir.ts": ["generateGwenTsConfig"],
};

/** Names `app.ts` declared at its top level on the base and no longer declares. */
const MOVED_NAMES = [
  "HINT_DUPLICATE",
  "RESERVED_KEYS",
  "isRecord",
  "quotedTransformName",
  "isNameSegment",
  "isTransformName",
  "registeredOwner",
  "sourceTransformInvalid",
  "sourceTransformDuplicate",
  "LoadedModule",
  "ModuleRun",
  "configIssue",
  "prepareModules",
  "resolveModuleRun",
  "rejectSerializable",
  "pushSerializable",
  "copyFrozenValue",
  "copyFrozenNode",
  "copyRootField",
  "copyOwnSymbols",
  "freezeResolved",
  "loadModule",
  "isObjectRecord",
  "withInferredModuleName",
  "generateGwenTsConfig",
];

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
}

function hasExport(node: ts.Statement): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

/** Every name a file declares with `export`, or re-exports by name; `*` marks an `export *`. */
function exportedNames(file: string): string[] {
  const names: string[] = [];
  for (const node of parse(file).statements) {
    if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      if (clause && ts.isNamedExports(clause))
        names.push(...clause.elements.map((e) => e.name.text));
      else names.push("*");
    } else if (hasExport(node)) {
      if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
        }
      } else if (
        (ts.isFunctionDeclaration(node) ||
          ts.isClassDeclaration(node) ||
          ts.isInterfaceDeclaration(node) ||
          ts.isTypeAliasDeclaration(node) ||
          ts.isEnumDeclaration(node)) &&
        node.name
      ) {
        names.push(node.name.text);
      } else {
        names.push("?");
      }
    }
  }
  return names.sort();
}

/** Every name a file declares at its top level, exported or not. */
function declaredNames(file: string): string[] {
  const names: string[] = [];
  for (const node of parse(file).statements) {
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
      }
    } else if (
      (ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name
    ) {
      names.push(node.name.text);
    }
  }
  return names.sort();
}

/** Names a file imports from each relative specifier, without the `.js` suffix. */
function relativeImports(file: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const node of parse(file).statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const specifier = node.moduleSpecifier.text.replace(/\.js$/, "");
    if (!specifier.startsWith(".")) continue;
    const bindings = node.importClause?.namedBindings;
    const names = bindings && ts.isNamedImports(bindings) ? bindings.elements : [];
    const list = found.get(specifier) ?? [];
    list.push(...names.map((element) => (element.propertyName ?? element.name).text));
    found.set(specifier, list);
  }
  return found;
}

async function loadCodeLines(): Promise<(text: string, rust: boolean) => number> {
  const url = pathToFileURL(path.join(repoRoot, "scripts/arch-size.mjs")).href;
  const mod: unknown = await import(url);
  const fn = typeof mod === "object" && mod !== null && "codeLines" in mod ? mod.codeLines : null;
  if (typeof fn !== "function") throw new Error("scripts/arch-size.mjs: no codeLines");
  return (text, rust) => {
    const count: unknown = fn(text, rust);
    if (typeof count !== "number") throw new Error("scripts/arch-size.mjs: codeLines is no number");
    return count;
  };
}

function readJson(relative: string): unknown {
  return JSON.parse(readFileSync(path.join(repoRoot, relative), "utf8"));
}

describe("app layout", () => {
  it("kit-validators.ts exports the seven kit helpers", () => {
    const file = path.join(srcRoot, "kit-validators.ts");
    expect(existsSync(file), "kit-validators.ts exists").toBe(true);
    expect(exportedNames(file)).toEqual([...(CHILD_EXPORTS["kit-validators.ts"] ?? [])].sort());
  });

  it("the four children export the widened names", () => {
    for (const child of [
      "module-prepare.ts",
      "config-freeze.ts",
      "module-import.ts",
      "gwen-dir.ts",
    ]) {
      const file = path.join(srcRoot, child);
      expect(existsSync(file), `${child} exists`).toBe(true);
      expect(exportedNames(file), child).toEqual([...(CHILD_EXPORTS[child] ?? [])].sort());
    }
  });

  it("app.ts keeps only the class and imports the children", async () => {
    const file = path.join(srcRoot, "app.ts");
    const declared = declaredNames(file);
    expect(declared.filter((name) => MOVED_NAMES.includes(name))).toEqual([]);
    expect(exportedNames(file)).toEqual(["GwenApp"]);
    const imports = relativeImports(file);
    // The reading of a project, moved out of `app.ts`, holds the imports of these two children.
    const reading = relativeImports(path.join(srcRoot, "module-inspect.ts"));
    for (const [child, names] of Object.entries(CHILD_EXPORTS)) {
      const specifier = `./${child.replace(/\.ts$/, "")}`;
      const moved = child === "module-prepare.ts" || child === "module-import.ts";
      expect(((moved ? reading : imports).get(specifier) ?? []).sort(), specifier).toEqual(
        [...names].sort(),
      );
    }
    const codeLines = await loadCodeLines();
    expect(codeLines(readFileSync(file, "utf8"), false)).toBeLessThanOrEqual(300);
  });

  it("cast-exemptions lists the two new cast files", () => {
    const config = readJson("scripts/oxlint/cast-exemptions.json");
    const overrides =
      typeof config === "object" && config !== null && "overrides" in config
        ? config.overrides
        : [];
    const files: unknown[] = Array.isArray(overrides)
      ? overrides.flatMap((entry: unknown) => {
          const list =
            typeof entry === "object" && entry !== null && "files" in entry ? entry.files : [];
          return Array.isArray(list) ? list : [];
        })
      : [];
    expect(files).toContain("packages/app/src/config-freeze.ts");
    expect(files).toContain("packages/app/src/module-import.ts");
  });

  it("the baseline holds no size row for app.ts", () => {
    const baseline = readJson("architecture/baseline.json");
    const entries =
      typeof baseline === "object" && baseline !== null && "entries" in baseline
        ? baseline.entries
        : [];
    const rows: string[] = Array.isArray(entries)
      ? entries.map((entry: unknown) =>
          typeof entry === "object" && entry !== null && "rule" in entry && "file" in entry
            ? `${String(entry.rule)} ${String(entry.file)}`
            : "",
        )
      : [];
    expect(
      rows.filter((row) => row.startsWith("size:") && row.endsWith("packages/app/src/app.ts")),
    ).toEqual([]);
    const sizeTest = readFileSync(path.join(repoRoot, "scripts/arch-size.test.mjs"), "utf8");
    expect(sizeTest).not.toContain("packages/app/src/app.ts");
  });
});
