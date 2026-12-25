/** The 2D ray and shape cast functions are documented: a section on each API page and an `@example`. */
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";

const FILES = ["docs/api/physics2d.md", "docs/fr/api/physics2d.md"];
const COMPOSABLES = new URL("../../physics2d/src/composables/", import.meta.url);

/** For each ray function declared under the composables, whether its JSDoc has an `@example`. */
function examples(names: readonly string[]): Record<string, boolean> {
  const found: Record<string, boolean> = {};
  for (const file of readdirSync(COMPOSABLES)) {
    const text = readFileSync(new URL(file, COMPOSABLES), "utf8");
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      if (!ts.isFunctionDeclaration(statement)) continue;
      const name = statement.name?.text;
      if (name === undefined || !names.includes(name)) continue;
      found[name] = ts.getJSDocTags(statement).some((tag) => tag.tagName.text === "example");
    }
  }
  return found;
}

/** Each name has a section and a checked call on the EN and FR pages, and an `@example`. */
function expectDocumented(names: readonly string[]): void {
  const pages = guardedPagesOnDisk().filter((page) => FILES.includes(page.file));
  const { fences } = collectGuarded(pages);
  for (const file of FILES) {
    const markdown = pages.find((page) => page.file === file)?.markdown ?? "";
    const code = fences.filter((fence) => fence.file === file && fence.tag === "check");
    const documented = names.map((name) => ({
      name,
      section: new RegExp(`^#{2,4} \`?${name}\\b`, "m").test(markdown),
      checked: code.some((fence) => fence.code.includes(`${name}(`)),
    }));
    expect({ file, documented }).toEqual({
      file,
      documented: names.map((name) => ({ name, section: true, checked: true })),
    });
  }
  expect(examples(names)).toEqual(Object.fromEntries(names.map((name) => [name, true])));
}

describe("physics2d ray documentation", () => {
  it("2d ray documented", () => {
    expectDocumented(["castRay"]);
  });

  it("2d useRaycast documented", () => {
    expectDocumented(["useRaycast"]);
  });

  it("2d castShape documented", () => {
    expectDocumented(["castShape"]);
  });

  it("2d useShapeCast documented", () => {
    expectDocumented(["useShapeCast"]);
  });

  it("2d useOverlap documented", () => {
    expectDocumented(["useOverlap"]);
  });

  it("2d castShape names useOverlap", () => {
    const named = guardedPagesOnDisk()
      .filter((page) => FILES.includes(page.file))
      .map(({ file, markdown }) => {
        const section = markdown.split(/^### /m).find((part) => part.startsWith("castShape("));
        return { file, named: section?.includes("useOverlap") };
      });
    expect(named).toEqual(FILES.map((file) => ({ file, named: true })));
    const source = readFileSync(new URL("cast-shape.ts", COMPOSABLES), "utf8");
    const doc = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\nexport function castShape\(/.exec(source)?.[1];
    expect(doc).toContain("useOverlap");
  });
});
