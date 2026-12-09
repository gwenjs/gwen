/**
 * Both API pages name `PathWaypoint3D` in the paragraph that describes `findPath3D`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The paragraphs of a page whose text opens with the `findPath3D` code span. */
function findPathParagraphs(page: string): string[] {
  const text = readFileSync(path.join(repoRoot, page), "utf8");
  return text.split(/\n\s*\n/).filter((paragraph) => paragraph.startsWith("`findPath3D`"));
}

describe("physics3d API pages", () => {
  it("both API pages name PathWaypoint3D", () => {
    const pages = ["docs/api/physics3d.md", "docs/fr/api/physics3d.md"];
    const named = pages.map((page) => ({
      page,
      paragraphs: findPathParagraphs(page).map((p) => p.includes("PathWaypoint3D")),
    }));
    expect(named).toEqual(pages.map((page) => ({ page, paragraphs: [true] })));
  });
});
