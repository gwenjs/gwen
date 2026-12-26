/** The 3D physics guide, English and French, shows collision groups as the only filter. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES_3D = [
  {
    file: "docs/physics/physics3d-composables.md",
    everyGroup: "A collider with no `group` touches every group.",
    compound: "A compound with no `group` touches every group.",
  },
  {
    file: "docs/fr/physics/physics3d-composables.md",
    everyGroup: "Un collider sans `group` touche tous les groupes.",
    compound: "Un compound sans `group` touche tous les groupes.",
  },
];

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

/** The lines of `file` that one of `patterns` matches, with their number. */
function linesMatching(file: string, patterns: readonly RegExp[]): string[] {
  return read(file)
    .split("\n")
    .flatMap((line, at) =>
      patterns.some((pattern) => pattern.test(line)) ? [`${file}:${at + 1} ${line}`] : [],
    );
}

const LAYER_API = [
  /defineLayers/,
  /Layers\./,
  /\blayers?:/,
  /\bmask:/,
  /^#+ (Collision Layers|Couches de collision)/,
];

const LAYER_WORDS = [/(?<!\p{L})(layers?|masks?|couches?|masques?)(?!\p{L})/iu];

/** A collider takes its filter from itself: the body gives none. */
const FROM_BODY = [
  /those of the body/,
  /ceux du corps/,
  /on a body with none/,
  /sur un corps qui n'en a pas/,
];

/** The calls of the page that filter on a group. */
const FILTERED = ["castRay", "castShape", "overlapShape", "useMeshCollider"];

const sourceOf = (fence: Fence): ts.SourceFile =>
  ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

const isFilterKey = (name: string): boolean => name === "group" || name === "groups";

/** The names of the calls of `fence` that pass `group` or `groups` in an options literal. */
function filteredCalls(fence: Fence): string[] {
  const names: string[] = [];
  walk(sourceOf(fence), (node) => {
    if (!ts.isCallExpression(node)) return;
    const filtered = node.arguments.some(
      (argument) =>
        ts.isObjectLiteralExpression(argument) &&
        argument.properties.some((property) => isFilterKey(property.name?.getText() ?? "")),
    );
    if (!filtered) return;
    const callee = node.expression;
    names.push(ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText());
  });
  return names;
}

/** The group names of a `defineCollisions({ ... })` call, or none. */
function tableKeys(node: ts.Expression | undefined): string[] {
  if (node === undefined || !ts.isCallExpression(node)) return [];
  const [table] = node.arguments;
  if (node.expression.getText() !== "defineCollisions" || table === undefined) return [];
  if (!ts.isObjectLiteralExpression(table)) return [];
  return table.properties.flatMap((property) => property.name?.getText() ?? []);
}

/** Every `group` or `groups` value of the code of `file`, and whether it takes groups of its table. */
function filtersOf(file: string): { value: string; typed: boolean }[] {
  return extractFences(read(file), file).flatMap((fence) => {
    const groups: string[] = [];
    const values: ts.Expression[] = [];
    walk(sourceOf(fence), (node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText() === "Groups") {
        groups.push(...tableKeys(node.initializer).map((key) => `Groups.${key}`));
      }
      if (ts.isPropertyAssignment(node) && isFilterKey(node.name.getText())) {
        values.push(node.initializer);
      }
      if (ts.isShorthandPropertyAssignment(node) && isFilterKey(node.name.text)) {
        values.push(node.name);
      }
    });
    return values.map((value) => {
      const elements = ts.isArrayLiteralExpression(value) ? [...value.elements] : [value];
      const typed = elements.every((element) => groups.includes(element.getText()));
      return { value: `${file}:${fence.line} ${value.getText()}`, typed };
    });
  });
}

describe("the 3D physics guide on collision groups", () => {
  it("the 3D guide pages show no layer API", () => {
    expect(PAGES_3D.flatMap(({ file }) => linesMatching(file, LAYER_API))).toEqual([]);
  });

  it("the 3D guide pages name no layer and no mask", () => {
    expect(PAGES_3D.flatMap(({ file }) => linesMatching(file, LAYER_WORDS))).toEqual([]);
  });

  it("the 3D guide pages take no filter from the body", () => {
    expect(PAGES_3D.flatMap(({ file }) => linesMatching(file, FROM_BODY))).toEqual([]);
    const unsaid = PAGES_3D.filter(({ file, compound }) => !read(file).includes(compound));
    expect(unsaid.map(({ file }) => file)).toEqual([]);
  });

  it("the 3D guide pages keep the rule of a collider with no group", () => {
    const unsaid = PAGES_3D.filter(({ file, everyGroup }) => !read(file).includes(everyGroup));
    expect(unsaid.map(({ file }) => file)).toEqual([]);
  });

  it("the 3D guide filtered calls are checked examples on groups", () => {
    const pages = PAGES_3D.map(({ file }) => {
      const checked = extractFences(read(file), file).filter((fence) => fence.tag === "check");
      const calls = checked.flatMap(filteredCalls);
      return {
        file,
        missing: FILTERED.filter((name) => !calls.includes(name)),
        failures: checkFences(checked).map((failure) => failure.message),
      };
    });
    expect(pages).toEqual(PAGES_3D.map(({ file }) => ({ file, missing: [], failures: [] })));
  }, 60_000);

  it("the 3D guide code takes groups of a collision table", () => {
    for (const { file } of PAGES_3D) {
      const filters = filtersOf(file);
      expect({ file, found: filters.length > 0 }).toEqual({ file, found: true });
      expect(filters.filter(({ typed }) => !typed).map(({ value }) => value)).toEqual([]);
    }
  });
});
