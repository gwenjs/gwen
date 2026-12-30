import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  {
    file: "docs/kit/composing.md",
    basics: "### Plugin Ordering",
    requirements: "### Requirements",
    complex: "### Complex Plugin Composition Example",
    guidelines: "## Plugin Ordering Guidelines",
    pattern: "### Best Pattern for Dependencies",
    brought: "the modules it brings",
    removed: "GWEN does not install or reorder them",
  },
  {
    file: "docs/fr/kit/composing.md",
    basics: "### Ordre des plugins",
    requirements: "### Prérequis",
    complex: "### Exemple de composition de plugin complexe",
    guidelines: "## Directives d'ordre des plugins",
    pattern: "### Meilleur modèle pour les dépendances",
    brought: "les modules qu'il apporte",
    removed: "GWEN ne les installe pas et ne les réordonne pas",
  },
];

interface Entry {
  readonly src: string;
  readonly exportName: string;
  readonly devOnly: boolean;
  readonly requires: boolean;
  readonly showPhysics: boolean;
}

function read(file: string): string {
  return readFileSync(path.join(root, file), "utf8");
}

function parse(fence: Fence): ts.SourceFile {
  return ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);
}

function walk(node: ts.Node, visit: (child: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** The heading line and the lines under it, up to the next heading of its level or higher. */
function section(file: string, heading: string): { text: string; from: number; to: number } {
  const lines = read(file).split("\n");
  const start = lines.indexOf(heading);
  expect(start, `${file} has the heading ${heading}`).toBeGreaterThanOrEqual(0);
  const level = heading.indexOf(" ");
  const next = lines.findIndex((line, index) => {
    const marks = /^(#+) /.exec(line)?.[1];
    return index > start && marks !== undefined && marks.length <= level;
  });
  const end = next === -1 ? lines.length : next;
  return { text: lines.slice(start, end).join("\n"), from: start + 1, to: end };
}

function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const member of object.properties) {
    if (ts.isPropertyAssignment(member) && member.name.getText() === name)
      return member.initializer;
  }
  return undefined;
}

function text(value: ts.Expression | undefined): string {
  return value && ts.isStringLiteral(value) ? value.text : "";
}

function entryOf(object: ts.ObjectLiteralExpression): Entry {
  const options = property(object, "options");
  const show =
    options && ts.isObjectLiteralExpression(options) ? property(options, "showPhysics") : undefined;
  return {
    src: text(property(object, "src")),
    exportName: text(property(object, "export")),
    devOnly: property(object, "devOnly")?.kind === ts.SyntaxKind.TrueKeyword,
    requires: property(object, "requires") !== undefined,
    showPhysics: show?.kind === ts.SyntaxKind.TrueKeyword,
  };
}

/** The `plugins:` entries of the config fences of a page, or of one section of it. */
function entries(file: string, heading?: string): { tag: Fence["tag"]; entry: Entry }[] {
  const range = heading === undefined ? undefined : section(file, heading);
  const found: { tag: Fence["tag"]; entry: Entry }[] = [];
  for (const fence of extractFences(read(file), file)) {
    if (range && (fence.line < range.from || fence.line > range.to)) continue;
    walk(parse(fence), (node) => {
      if (!ts.isPropertyAssignment(node) || node.name.getText() !== "plugins") return;
      const list = node.initializer;
      if (!ts.isArrayLiteralExpression(list)) return;
      for (const element of list.elements) {
        if (!ts.isObjectLiteralExpression(element)) continue;
        if (property(element, "src") === undefined) continue;
        found.push({ tag: fence.tag, entry: entryOf(element) });
      }
    });
  }
  return found;
}

/** The exports the `ts check` configs of a section declare, in order. */
function declared(file: string, heading: string): string[] {
  return entries(file, heading)
    .filter(({ tag }) => tag === "check")
    .map(({ entry }) => entry.exportName);
}

/** `engine.variant` of each `ts check` config of a section. */
function variants(file: string, heading: string): string[] {
  const range = section(file, heading);
  const found: string[] = [];
  for (const fence of extractFences(read(file), file)) {
    if (fence.tag !== "check" || fence.line < range.from || fence.line > range.to) continue;
    walk(parse(fence), (node) => {
      if (!ts.isPropertyAssignment(node) || node.name.getText() !== "engine") return;
      const engine = node.initializer;
      if (ts.isObjectLiteralExpression(engine)) found.push(text(property(engine, "variant")));
    });
  }
  return found;
}

/** `setupGwen(...)` and `x.use(...)` calls of the TypeScript fences. A comment is not a call. */
function bootCalls(file: string): string[] {
  const hits: string[] = [];
  for (const fence of extractFences(read(file), file)) {
    if (fence.language !== "ts" && fence.language !== "typescript") continue;
    walk(parse(fence), (node) => {
      if (!ts.isCallExpression(node)) return;
      const callee = node.expression;
      const boots =
        (ts.isIdentifier(callee) && callee.text === "setupGwen") ||
        (ts.isPropertyAccessExpression(callee) && callee.name.text === "use");
      if (boots) hits.push(`${file}:${fence.line} ${callee.getText()}`);
    });
  }
  return hits;
}

describe("composing pages install plugins from gwen.config", () => {
  it("composing pages have no main.ts boot", () => {
    const hits = PAGES.flatMap(({ file }) => [
      ...(read(file).includes("main.ts") ? [`${file} names main.ts`] : []),
      ...bootCalls(file),
    ]);
    expect(hits).toEqual([]);
  });

  it("converted configs declare plugins in order", () => {
    for (const page of PAGES) {
      const { file } = page;
      expect(declared(file, page.basics), `${file} basics`).toEqual([
        "InputPlugin",
        "AudioPlugin",
        "GamePlugin",
      ]);
      expect(declared(file, page.requirements), `${file} requirements`).toEqual([
        "PhysicsPlugin",
        "CollisionPlugin",
        "PhysicsSystemPlugin",
      ]);
      expect(entries(file, page.complex), `${file} complex composition`).toEqual([]);
      expect(entries(file, page.pattern), `${file} best pattern`).toEqual([]);
      const refused = entries(file).filter(
        ({ entry }) => entry.requires || entry.src.includes("src/plugins/"),
      );
      expect(refused, `${file} entries with requires or in src/plugins/`).toEqual([]);
    }
  });

  it("the guidelines config keeps DebugPlugin dev only", () => {
    for (const page of PAGES) {
      const found = entries(page.file, page.guidelines)
        .filter(({ tag }) => tag === "check")
        .map(({ entry }) => [entry.exportName, entry.devOnly, entry.showPhysics]);
      expect(found, page.file).toEqual([
        ["InputPlugin", false, false],
        ["AudioPlugin", false, false],
        ["Physics2DPlugin", false, false],
        ["GamePlugin", false, false],
        ["DebugPlugin", true, true],
      ]);
    }
  });

  it("the guidelines config picks the physics2d core its plugin needs", () => {
    for (const page of PAGES) {
      expect(variants(page.file, page.guidelines), page.file).toEqual(["physics2d"]);
    }
  });

  it("the requirements section says a required config plugin sets its name", () => {
    for (const page of PAGES) {
      const paragraph = section(page.file, page.requirements)
        .text.split("\n")
        .find((line) => line.includes("APP:PLUGIN_REQUIREMENT_MISSING"));
      expect(paragraph, page.file).toContain("`plugins`");
      expect(paragraph, page.file).toContain("`name: 'input'`");
    }
  });

  it("the requirements section names the errors and camera-core", () => {
    const names = [
      "APP:PLUGIN_REQUIREMENT_ORDER",
      "APP:PLUGIN_REQUIREMENT_MISSING",
      "CORE:PLUGIN_DEPENDENCY_MISSING",
      "camera-core",
    ];
    const missing = PAGES.flatMap((page) => {
      const body = section(page.file, page.requirements).text;
      return names.filter((name) => !body.includes(name)).map((n) => `${page.file} lacks ${n}`);
    });
    expect(missing).toEqual([]);
  });

  it("the requirements section states the install order", () => {
    const steps = ["`plugins`", "`gwen:tween`", "`modules`", "`src/plugins/`"];
    for (const page of PAGES) {
      const body = section(page.file, page.requirements).text.replace(/\s+/g, " ");
      const at = steps.map((step) => body.indexOf(step));
      expect(
        steps.filter((_, index) => at[index] === -1),
        `${page.file} lacks`,
      ).toEqual([]);
      expect(at, `${page.file} order of ${steps.join(", ")}`).toEqual(
        [...at].sort((a, b) => a - b),
      );
      expect(body, page.file).toContain(page.brought);
      expect(body, page.file).not.toContain(page.removed);
    }
  });
});
