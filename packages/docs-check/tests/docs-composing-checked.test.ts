import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const EN = "docs/kit/composing.md";
const FR = "docs/fr/kit/composing.md";
const PAGES: readonly string[] = [EN, FR];

/** Its `GwenProvides.physics2d` is not the type the pages declare under that key. */
const BANNED_IMPORT = "@gwenjs/physics2d/module";

function read(file: string): string {
  return readFileSync(path.join(root, file), "utf8");
}

function fencesOf(file: string): Fence[] {
  return extractFences(read(file), file);
}

function isTs(fence: Fence): boolean {
  return fence.language === "ts" || fence.language === "typescript";
}

function parse(fence: Fence): ts.SourceFile {
  return ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);
}

/** The code of a fence, printed again without its comments. */
function withoutComments(fence: Fence): string {
  return ts.createPrinter({ removeComments: true }).printFile(parse(fence));
}

function importsOf(fence: Fence): string[] {
  return parse(fence).statements.flatMap((statement) =>
    ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : [],
  );
}

/** The heading line and the lines under it, up to the next heading of its level or higher. */
function section(file: string, heading: string): string {
  const lines = read(file).split("\n");
  const start = lines.indexOf(heading);
  expect(start, `${file} has the heading ${heading}`).toBeGreaterThanOrEqual(0);
  const level = heading.indexOf(" ");
  const next = lines.findIndex((line, index) => {
    const marks = /^(#+) /.exec(line)?.[1];
    return index > start && marks !== undefined && marks.length <= level;
  });
  return lines.slice(start, next === -1 ? lines.length : next).join("\n");
}

describe("composing pages are checked", () => {
  it("no ts fence of the composing pages is untagged", () => {
    const untagged = PAGES.flatMap((file) =>
      fencesOf(file)
        .filter((fence) => isTs(fence) && fence.tag !== "check" && fence.tag !== "run")
        .map((fence) => `${file}:${fence.line}`),
    );
    expect(untagged).toEqual([]);
  });

  it("every ts fence of the composing pages compiles", () => {
    for (const file of PAGES) {
      // An untagged fence is compiled too: without this, checkFences skips it.
      const fences = fencesOf(file)
        .filter(isTs)
        .map((fence): Fence => ({ ...fence, tag: fence.tag ?? "check" }));
      expect(fences.length, `${file} has ts fences`).toBeGreaterThan(0);
      expect(checkFences(fences), `${file} in page order`).toEqual([]);
      expect(checkFences([...fences].reverse()), `${file} reversed`).toEqual([]);
      const banned = fences
        .filter((fence) => importsOf(fence).includes(BANNED_IMPORT))
        .map((fence) => `${file}:${fence.line}`);
      expect(banned, `${file} imports ${BANNED_IMPORT}`).toEqual([]);
    }
  });

  it("the EN and FR composing pages hold the same fences", () => {
    const shape = (file: string): string[] =>
      fencesOf(file).map(
        (fence) =>
          `${fence.language} ${fence.tag}\n${isTs(fence) ? withoutComments(fence) : fence.code}`,
      );
    expect(shape(EN).length, `${EN} has fences`).toBeGreaterThan(0);
    expect(shape(FR)).toEqual(shape(EN));
  });

  it("the composing pages drop the repeated fences", () => {
    const texts = [
      "PhysicsSystemPlugin =",
      "critical-game",
      "**Required dependencies:**",
      "my-plugin",
    ];
    const hits = PAGES.flatMap((file) => [
      ...texts.filter((text) => read(file).includes(text)).map((text) => `${file} holds ${text}`),
      ...fencesOf(file).flatMap((fence) => [
        ...(/^requires:/m.test(fence.code) ? [`${file}:${fence.line} is a bare requires:`] : []),
        ...(/src:\s*['"]@gwenjs\/input['"]/.test(fence.code)
          ? [`${file}:${fence.line} has a @gwenjs/input entry`]
          : []),
      ]),
    ]);
    expect(hits).toEqual([]);
  });

  it("the composing pages link Writing a kit", () => {
    expect(section(EN, "## Using Modules for Complex Plugins"), EN).toContain(
      "](/kit/writing-a-kit)",
    );
    expect(
      section(FR, "## Utiliser les modules pour les compositions de plugins complexes"),
      FR,
    ).toContain("](/fr/kit/writing-a-kit)");
  });
});
