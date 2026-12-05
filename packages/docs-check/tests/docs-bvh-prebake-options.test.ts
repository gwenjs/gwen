import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNIT = "packages/vite/src/transforms/bvh-prebake.ts";

function pageText(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Text from the first `start` to the next `end` after it. A missing marker fails the test. */
function block(text: string, start: string, end: string, file: string): string {
  const from = text.indexOf(start);
  expect(from, `${file}: ${start}`).toBeGreaterThanOrEqual(0);
  const to = text.indexOf(end, from + start.length);
  expect(to, `${file}: ${end}`).toBeGreaterThan(from);
  return text.slice(from, to);
}

describe("glb prebake docs", () => {
  it.each([
    {
      file: "docs/api/vite.md",
      dropped: "Other keys of the second argument are dropped",
      kept: [
        "followed by the other keys of the second argument, in order",
        "`mesh` is read at build time and is not kept",
        "a non-literal `mesh`, a repeated `mesh`, or a variable path) stays as written and is not baked",
      ],
    },
    {
      file: "docs/fr/api/vite.md",
      dropped: "Les autres clés du second argument sont abandonnées",
      kept: [
        "suivis des autres clés du second argument, dans l'ordre",
        "`mesh` est lu au build et n'est pas conservé",
        "un `mesh` non littéral, un `mesh` répété ou un chemin variable) reste tel qu'écrit et n'est pas pré-calculé",
      ],
    },
  ])("$file says the glb prebake keeps the options of the second argument", (page) => {
    const text = pageText(page.file);
    expect(text, page.file).not.toContain(page.dropped);
    for (const fragment of page.kept) expect(text, page.file).toContain(fragment);
  });

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s cites the prebake unit by symbol, not by line",
    (file) => {
      const section = block(pageText(file), "{#vite-bvh-prebake-failed}", "\n### ", file);
      expect(section, file).not.toMatch(/bvh-prebake\.ts:\d/);
      const source = pageText(UNIT);
      for (const symbol of ["createBvhPrebakeTransform", "failBake"]) {
        expect(section, file).toContain(`${UNIT}#${symbol}`);
        expect(source, `${UNIT} declares ${symbol}`).toMatch(
          new RegExp(`(function|const) ${symbol}\\b`),
        );
      }
    },
  );

  it.each(["docs/api/vite.md", "docs/fr/api/vite.md"])(
    "%s says the glb prebake also rewrites preloadMeshCollider",
    (file) => {
      const start = file.startsWith("docs/fr/") ? "**Pré-baking BVH**" : "**BVH pre-baking**";
      const item = block(pageText(file), start, "\n", file);
      expect(item, file).toContain("preloadMeshCollider");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names preloadMeshCollider in the prebake failure cause",
    (file) => {
      const section = block(pageText(file), "{#vite-bvh-prebake-failed}", "\n### ", file);
      expect(section, file).toContain("preloadMeshCollider");
    },
  );

  it.each(["docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"])(
    "%s lists preloadMeshCollider in the gwen:bvh-prebake row",
    (file) => {
      const row = block(pageText(file), "| `gwen:bvh-prebake` |", "\n", file);
      expect(row, file).toContain("preloadMeshCollider");
    },
  );
});
