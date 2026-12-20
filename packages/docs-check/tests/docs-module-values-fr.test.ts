import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The FR pages of the line, relative to the repo root. `docs/fr/kit/*.md` is every kit page. */
const FIXED_PAGES = [
  "advanced/debug-mode.md",
  "api/app.md",
  "api/physics3d.md",
  "api/vite.md",
  "essentials/engine.md",
  "physics/physics2d-composables.md",
  "physics/physics3d-composables.md",
  "rendering/screen.md",
  "rendering/viewports.md",
];

function read(file: string): string {
  return readFileSync(path.join(root, file), "utf8");
}

const KIT_PAGES = readdirSync(path.join(root, "docs/fr/kit"))
  .filter((name) => name.endsWith(".md"))
  .sort();
const SCOPE_PAGES = [...FIXED_PAGES, ...KIT_PAGES.map((name) => `kit/${name}`)].map(
  (page) => `docs/fr/${page}`,
);

/** Pages that must hold at least one `modules: [...]` array in a fence. */
const PAGES_WITH_MODULES = [
  "docs/fr/advanced/debug-mode.md",
  "docs/fr/api/app.md",
  "docs/fr/api/physics3d.md",
  "docs/fr/api/vite.md",
  "docs/fr/essentials/engine.md",
  "docs/fr/kit/composing.md",
  "docs/fr/kit/custom-module.md",
  "docs/fr/kit/custom-renderer.md",
  "docs/fr/kit/overview.md",
  "docs/fr/physics/physics2d-composables.md",
  "docs/fr/physics/physics3d-composables.md",
  "docs/fr/rendering/screen.md",
  "docs/fr/rendering/viewports.md",
];

/** Packages of the repo that export `./module`, by npm name. */
function repoModulePackages(): Map<string, boolean> {
  const found = new Map<string, boolean>();
  const dir = path.join(root, "packages");
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name, "package.json");
    if (!existsSync(file)) continue;
    const pkg: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof pkg !== "object" || pkg === null) continue;
    const packageName = "name" in pkg && typeof pkg.name === "string" ? pkg.name : undefined;
    if (packageName === undefined) continue;
    const exported =
      "exports" in pkg &&
      typeof pkg.exports === "object" &&
      pkg.exports !== null &&
      "./module" in pkg.exports;
    found.set(packageName, exported);
  }
  return found;
}

const REPO_PACKAGES = repoModulePackages();

function fencesOf(file: string): Fence[] {
  return extractFences(read(file), file).filter(
    (fence) => fence.language === "ts" || fence.language === "typescript",
  );
}

function sourceOf(fence: Fence): ts.SourceFile {
  return ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);
}

function propertyName(member: ts.ObjectLiteralElementLike): string | undefined {
  if (!ts.isPropertyAssignment(member)) return undefined;
  const name = member.name;
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

/** The array literal of every `modules: [...]` property of a fence. */
function moduleArrays(fence: Fence): ts.ArrayLiteralExpression[] {
  const found: ts.ArrayLiteralExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const member of node.properties) {
        if (
          propertyName(member) === "modules" &&
          ts.isPropertyAssignment(member) &&
          ts.isArrayLiteralExpression(member.initializer)
        ) {
          found.push(member.initializer);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceOf(fence));
  return found;
}

/** The module path of each default import of a fence, by local name. */
function defaultImports(fence: Fence): Map<string, string> {
  const imports = new Map<string, string>();
  for (const statement of sourceOf(fence).statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.importClause?.name !== undefined &&
      !statement.importClause.isTypeOnly
    ) {
      imports.set(statement.importClause.name.text, statement.moduleSpecifier.text);
    }
  }
  return imports;
}

/** The argument object of the `defineConfig(...)` calls of a fence. */
function configObjects(fence: Fence): ts.ObjectLiteralExpression[] {
  const found: ts.ObjectLiteralExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "defineConfig"
    ) {
      const first = node.arguments[0];
      if (first !== undefined && ts.isObjectLiteralExpression(first)) found.push(first);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceOf(fence));
  return found;
}

/** Why an entry of a `modules` array is not a call of a default import of `<pkg>/module`, or "". */
function entryProblem(entry: ts.Expression, imports: Map<string, string>): string {
  if (!ts.isCallExpression(entry) || !ts.isIdentifier(entry.expression)) {
    return `${entry.getText()} is not a call of an imported name`;
  }
  const specifier = imports.get(entry.expression.text);
  if (specifier === undefined) return `${entry.expression.text} is not a default import`;
  const match = /^(@[^/]+\/[^/]+)\/module$/.exec(specifier);
  if (match === null) return `${specifier} does not end with /module`;
  const packageName = match[1] ?? "";
  if (REPO_PACKAGES.has(packageName) && REPO_PACKAGES.get(packageName) !== true) {
    return `${packageName} has no ./module export in its package.json`;
  }
  return "";
}

/** `file:line entry problem` for each module entry of the fences of a page. */
function entryProblems(file: string): string[] {
  const problems: string[] = [];
  for (const fence of fencesOf(file)) {
    const imports = defaultImports(fence);
    for (const array of moduleArrays(fence)) {
      for (const entry of array.elements) {
        const problem = entryProblem(entry, imports);
        if (problem !== "") problems.push(`${file}:${fence.line} ${problem}`);
      }
    }
  }
  return problems;
}

describe("FR docs teach module values", () => {
  it("fr scope pages hold no GwenModuleOptions and no string module entry", () => {
    const hits: string[] = [];
    for (const file of SCOPE_PAGES) {
      read(file)
        .split("\n")
        .forEach((line, index) => {
          if (/GwenModuleOptions|modules: *\[ *['"]/.test(line)) hits.push(`${file}:${index + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it("fr config fences list module calls imported from a module entry", () => {
    for (const file of PAGES_WITH_MODULES) {
      const arrays = fencesOf(file).flatMap(moduleArrays);
      expect(arrays.length, `${file} shows a modules array`).toBeGreaterThan(0);
    }
    const problems = SCOPE_PAGES.flatMap(entryProblems);
    expect(problems).toEqual([]);
  });

  it("fr module author pages teach options declared by defineGwenModule and passed in the call", () => {
    for (const file of ["docs/fr/kit/custom-module.md", "docs/fr/kit/custom-plugin.md"]) {
      const text = read(file);
      expect(text, `${file} says defineGwenModule<Options> declares the options`).toMatch(
        /`defineGwenModule<Options>`[^\n]*déclare/,
      );
      expect(text, `${file} says the call passes the options`).toMatch(/dans l'appel/);
      expect(text, `${file} says no config interface is augmented`).toMatch(
        /aucune interface de config n'est augmentée/,
      );
      expect(text, `${file} keeps the GwenProvides fences`).toContain("interface GwenProvides");
    }
    const passed = fencesOf("docs/fr/kit/custom-module.md")
      .flatMap(moduleArrays)
      .flatMap((array) => [...array.elements])
      .filter(
        (entry) =>
          ts.isCallExpression(entry) &&
          entry.arguments.length === 1 &&
          ts.isObjectLiteralExpression(entry.arguments[0] ?? entry),
      );
    expect(passed.length, "custom-module shows a call that passes options").toBeGreaterThan(0);
  });

  it("fr app page no longer calls a module entry a string", () => {
    const text = read("docs/fr/api/app.md");
    expect(text).not.toMatch(/entrée de module est le nom du paquet/);
    const row = text.split("\n").find((line) => line.startsWith("| `modules` |")) ?? "";
    expect(row, "the modules row exists").not.toBe("");
    expect(row.split("|")[2]?.trim(), "modules is not string[]").not.toBe("`string[]`");
    expect(row).not.toMatch(/nom du paquet/);
  });

  it("fr config fences have no top-level section for a called module", () => {
    const hits: string[] = [];
    for (const file of SCOPE_PAGES) {
      for (const fence of fencesOf(file)) {
        for (const object of configObjects(fence)) {
          const keys = new Set(object.properties.map(propertyName));
          for (const array of moduleArrays(fence)) {
            for (const entry of array.elements) {
              if (!ts.isCallExpression(entry) || !ts.isIdentifier(entry.expression)) continue;
              if (keys.has(entry.expression.text)) {
                hits.push(`${file}:${fence.line} ${entry.expression.text}`);
              }
            }
          }
        }
      }
    }
    expect(hits).toEqual([]);
    expect(read("docs/fr/advanced/debug-mode.md")).not.toMatch(
      /clé de configuration top-level du module/,
    );
  });

  it("fr local module pages keep the options key and drop the augmentation", () => {
    const text = read("docs/fr/kit/custom-module.md");
    expect(text).toContain("aucune entrée `modules:`");
    expect(text).not.toContain("entièrement typé");
    expect(text).not.toMatch(/GwenModuleOptions/);
    const local = fencesOf("docs/fr/kit/custom-module.md").filter((fence) =>
      configObjects(fence).some(
        (object) =>
          object.properties.some((member) => propertyName(member) === "score") &&
          !object.properties.some((member) => propertyName(member) === "modules"),
      ),
    );
    expect(local.length, "a config fence holds only the score key").toBeGreaterThan(0);
    const plugin = read("docs/fr/kit/custom-plugin.md");
    expect(plugin).not.toMatch(/GwenModuleOptions/);
  });

  it("fr local module pages say defineConfig does not type the top-level key", () => {
    for (const file of ["docs/fr/kit/custom-module.md", "docs/fr/kit/custom-plugin.md"]) {
      const text = read(file);
      expect(text, `${file} names the TS2353 error of the untyped key`).toContain("TS2353");
      expect(text, `${file} does not promise a typed key`).not.toContain(
        "Pas de `@ts-expect-error` pour les modules locaux",
      );
    }
  });
});
