/** The 2D physics guide, English and French, shows collision groups as the only filter. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES_2D = [
  {
    file: "docs/physics/physics2d-composables.md",
    everyGroup: "A collider with no `group` touches every group.",
    staticLine: "**Static body options:** The body has no shape of its own.",
    sensor: "A sensor reports every kind of body, the static ground included. Filter with `group`.",
  },
  {
    file: "docs/fr/physics/physics2d-composables.md",
    everyGroup: "Un collider sans `group` touche tous les groupes.",
    staticLine: "**Options du corps statique :** Le corps n'a pas de forme à lui.",
    sensor:
      "Un capteur signale tous les types de corps, sol statique compris. Filtrez avec `group`.",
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

/** Every `groups` value of the code of `file`, and whether it takes groups of its table. */
function queriesOf(file: string): { value: string; typed: boolean }[] {
  return extractFences(read(file), file).flatMap((fence) => {
    const source = ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);
    const groups: string[] = [];
    const values: ts.Expression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && node.name.getText() === "Groups") {
        groups.push(...tableKeys(node.initializer).map((key) => `Groups.${key}`));
      }
      if (ts.isPropertyAssignment(node) && node.name.getText() === "groups") {
        values.push(node.initializer);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return values.map((value) => {
      const elements = ts.isArrayLiteralExpression(value) ? [...value.elements] : [value];
      const typed = elements.every((element) => groups.includes(element.getText()));
      return { value: `${file}:${fence.line} ${value.getText()}`, typed };
    });
  });
}

/** The group names of a `defineCollisions({ ... })` call, or none. */
function tableKeys(node: ts.Expression | undefined): string[] {
  if (node === undefined || !ts.isCallExpression(node)) return [];
  const [table] = node.arguments;
  if (node.expression.getText() !== "defineCollisions" || table === undefined) return [];
  if (!ts.isObjectLiteralExpression(table)) return [];
  return table.properties.flatMap((property) => property.name?.getText() ?? []);
}

describe("the 2D physics guide on collision groups", () => {
  it("the 2D guide pages show no layer API", () => {
    expect(PAGES_2D.flatMap(({ file }) => linesMatching(file, LAYER_API))).toEqual([]);
  });

  it("the 2D guide pages name no layer and no mask", () => {
    expect(PAGES_2D.flatMap(({ file }) => linesMatching(file, LAYER_WORDS))).toEqual([]);
    for (const { file, staticLine, sensor } of PAGES_2D) {
      const lines = read(file).split("\n");
      expect({
        file,
        staticLine: lines.includes(staticLine),
        sensor: lines.includes(sensor),
      }).toEqual({ file, staticLine: true, sensor: true });
    }
  });

  it("the 2D guide pages keep the rule of a collider with no group", () => {
    const unsaid = PAGES_2D.filter(({ file, everyGroup }) => !read(file).includes(everyGroup));
    expect(unsaid.map(({ file }) => file)).toEqual([]);
  });

  it("the 2D guide queries take groups of a collision table", () => {
    for (const { file } of PAGES_2D) {
      const queries = queriesOf(file);
      expect({ file, found: queries.length > 0 }).toEqual({ file, found: true });
      expect(queries.filter(({ typed }) => !typed).map(({ value }) => value)).toEqual([]);
    }
  });
});
