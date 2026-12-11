import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** Page paths under `docs/` and `docs/fr/` for the pages whose config examples are data. */
const PAGES = [
  "api/app.md",
  "api/physics2d.md",
  "api/camera-core.md",
  "kit/composing.md",
  "rendering/screen.md",
];
/** Pages with a plugin example. `app.md` shows no declaration: its fences hold viewports and hooks. */
const DECLARING_PAGES = PAGES.filter((page) => page !== "api/app.md");
const en = (page: string): string => `docs/${page}`;
const fr = (page: string): string => `docs/fr/${page}`;
const A5_FILES = [...PAGES.flatMap((page) => [en(page), fr(page)]), "docs/fr/api/kit.md"];

function read(file: string): string {
  return readFileSync(path.join(root, file), "utf8");
}

function fencesOf(file: string): Fence[] {
  return extractFences(read(file), file);
}

const SKIPPED_PAGES = new Set(["migration-config.md", "errors.md"]);

/**
 * Every markdown page of `docs/`, EN and FR, except the two config migration notes and the
 * errors pages. The errors pages are generated from `errors.table.json` files and name the
 * removed key in the text of its error.
 */
function docPages(dir = "docs"): string[] {
  const pages: string[] = [];
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) pages.push(...docPages(rel));
    else if (entry.name.endsWith(".md") && !SKIPPED_PAGES.has(entry.name)) pages.push(rel);
  }
  return pages.sort();
}

const isViteFence = (fence: Fence): boolean => /from\s+['"]vite['"]/.test(fence.code);

/** The first argument object of each `defineConfig(...)` call of a fence. */
function configObjects(fence: Fence): ts.ObjectLiteralExpression[] {
  const source = ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);
  const found: ts.ObjectLiteralExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "defineConfig"
    ) {
      const first = node.arguments[0];
      if (first && ts.isObjectLiteralExpression(first)) found.push(first);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const member of object.properties) {
    if (ts.isPropertyAssignment(member) && member.name.getText() === name)
      return member.initializer;
  }
  return undefined;
}

/** The entries of every `plugins: [...]` array of the `defineConfig` calls of a fence. */
function pluginEntries(fence: Fence): ts.Expression[] {
  const entries: ts.Expression[] = [];
  for (const object of configObjects(fence)) {
    const plugins = property(object, "plugins");
    if (plugins && ts.isArrayLiteralExpression(plugins)) entries.push(...plugins.elements);
  }
  return entries;
}

const isConfigFence = (fence: Fence): boolean =>
  !isViteFence(fence) &&
  fence.code.includes("defineConfig(") &&
  (fence.code.includes("plugins:") || fence.code.includes("viewports:"));

const declaresSrc = (entry: ts.Expression): boolean =>
  ts.isObjectLiteralExpression(entry) && property(entry, "src") !== undefined;

describe("config examples show data only", () => {
  it("no doc shows sizeProvider in a config", () => {
    const hits: string[] = [];
    for (const file of docPages()) {
      read(file)
        .split("\n")
        .forEach((line, index) => {
          if (/(?<![A-Za-z])sizeProvider/.test(line)) hits.push(`${file}:${index + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it("no defineConfig fence lists a plugin call", () => {
    const hits: string[] = [];
    for (const file of docPages()) {
      for (const fence of extractFences(read(file), file)) {
        if (isViteFence(fence)) continue;
        for (const entry of pluginEntries(fence)) {
          if (ts.isCallExpression(entry) || ts.isIdentifier(entry)) {
            hits.push(`${file}:${fence.line} ${entry.getText()}`);
          }
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("screen pages show screenSizeProvider from a runtime plugin", () => {
    for (const file of [en("rendering/screen.md"), fr("rendering/screen.md")]) {
      const fences = fencesOf(file);
      const provider = fences.filter(
        (fence) => fence.tag === "check" && fence.code.includes("screenSizeProvider"),
      );
      expect(
        provider.length,
        `${file}: a checked fence provides screenSizeProvider`,
      ).toBeGreaterThan(0);
      const withScreenKey = fences
        .filter((fence) => configObjects(fence).some((object) => property(object, "screen")))
        .map((fence) => `${file}:${fence.line}`);
      expect(withScreenKey, `${file}: no defineConfig holds a screen key`).toEqual([]);
    }
  });

  it("app pages type plugins and logger providers as PluginDeclaration", () => {
    for (const file of [en("api/app.md"), fr("api/app.md")]) {
      const rows = read(file)
        .split("\n")
        .filter((line) => line.startsWith("|"));
      const typeOf = (key: string): string | undefined =>
        rows
          .find((row) => row.startsWith(`| \`${key}\` |`))
          ?.split("|")[2]
          ?.trim();
      expect(typeOf("logger.providers"), `${file} logger.providers`).toBe("`PluginDeclaration[]`");
      expect(typeOf("plugins"), `${file} plugins`).toBe("`PluginDeclaration[]`");
      const stale = rows.filter((row) => /GwenPlugin\[\]|IGwenLogProvider\[\]/.test(row));
      expect(stale, `${file} stale types`).toEqual([]);
    }
  });

  it("config fences are tagged check, declare src and compile", () => {
    for (const file of A5_FILES) {
      const configs = fencesOf(file).filter(isConfigFence);
      expect(configs.length, `${file} has a config fence`).toBeGreaterThan(0);
      for (const fence of configs) {
        const where = `${file}:${fence.line}`;
        expect(fence.tag, `${where} is tagged ts check`).toBe("check");
        for (const entry of pluginEntries(fence)) {
          expect(declaresSrc(entry), `${where} declares src: ${entry.getText()}`).toBe(true);
        }
      }
      expect(checkFences(configs), `${file} compiles`).toEqual([]);
    }
  });

  it("EN and FR config pages keep the same fence count, tags and declaration lines", () => {
    /** Trimmed lines holding `src:` or `screenSizeProvider`, `//` comment text stripped. */
    const declarationLines = (fence: Fence): string[] =>
      fence.code
        .split("\n")
        .map((line) => line.replace(/\/\/.*$/, "").trim())
        .filter((line) => /\bsrc:|screenSizeProvider/.test(line));
    for (const page of PAGES) {
      const english = fencesOf(en(page));
      const french = fencesOf(fr(page));
      expect(french.length, `${page} fence count`).toBe(english.length);
      expect(
        french.map((fence) => fence.tag),
        `${page} tags`,
      ).toEqual(english.map((fence) => fence.tag));
      expect(french.map(declarationLines), `${page} declaration lines`).toEqual(
        english.map(declarationLines),
      );
      if (DECLARING_PAGES.includes(page)) {
        const all = english.flatMap(declarationLines);
        expect(all.length, `${page} shows a declaration`).toBeGreaterThan(0);
      }
    }
  });
});
