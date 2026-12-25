/** The 2D ray functions are documented: a section on each API page, an `@example` on each. */
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";

const FILES = ["docs/api/physics2d.md", "docs/fr/api/physics2d.md"];
const NAMES = ["castRay", "useRaycast"];
const COMPOSABLES = new URL("../../physics2d/src/composables/", import.meta.url);

/** For each ray function declared under the composables, whether its JSDoc has an `@example`. */
function examples(): Record<string, boolean> {
  const found: Record<string, boolean> = {};
  for (const file of readdirSync(COMPOSABLES)) {
    const text = readFileSync(new URL(file, COMPOSABLES), "utf8");
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      if (!ts.isFunctionDeclaration(statement)) continue;
      const name = statement.name?.text;
      if (name === undefined || !NAMES.includes(name)) continue;
      found[name] = ts.getJSDocTags(statement).some((tag) => tag.tagName.text === "example");
    }
  }
  return found;
}

describe("physics2d ray documentation", () => {
  it("2d ray documented", () => {
    const pages = guardedPagesOnDisk().filter((page) => FILES.includes(page.file));
    const { fences } = collectGuarded(pages);
    for (const file of FILES) {
      const markdown = pages.find((page) => page.file === file)?.markdown ?? "";
      const code = fences.filter((fence) => fence.file === file && fence.tag === "check");
      const documented = NAMES.map((name) => ({
        name,
        section: new RegExp(`^#{2,4} \`?${name}\\b`, "m").test(markdown),
        checked: code.some((fence) => fence.code.includes(`${name}(`)),
      }));
      expect({ file, documented }).toEqual({
        file,
        documented: NAMES.map((name) => ({ name, section: true, checked: true })),
      });
    }
    expect(examples()).toEqual({ castRay: true, useRaycast: true });
  });
});
