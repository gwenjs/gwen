import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNIT = "packages/physics3d/src/transforms/bvh-prebake.ts";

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
        "a non-literal `mesh`, a repeated `mesh`, or a path that is neither a literal nor a `const` string binding) stays as written and is not baked",
      ],
    },
    {
      file: "docs/fr/api/vite.md",
      dropped: "Les autres clés du second argument sont abandonnées",
      kept: [
        "suivis des autres clés du second argument, dans l'ordre",
        "`mesh` est lu au build et n'est pas conservé",
        "un `mesh` non littéral, un `mesh` répété ou un chemin qui n'est ni un littéral ni une liaison `const` de chaîne) reste tel qu'écrit et n'est pas pré-calculé",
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
      const section = block(pageText(file), "{#physics3d-bvh-prebake-failed}", "\n### ", file);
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

  it.each([
    ["docs/api/vite.md", "**BVH pre-baking**"],
    ["docs/fr/api/vite.md", "**Pré-baking BVH**"],
    ["docs/api/physics3d.md", "**BVH pre-baking** (opt-in)"],
    ["docs/fr/api/physics3d.md", "**Pré-calcul BVH** (opt-in)"],
  ])("%s writes the baked url as BASE_URL plus the asset name", (file, start) => {
    const item = block(pageText(file), start, "\n", file);
    expect(item, file).toContain('{ __bvhUrl: import.meta.env.BASE_URL + "bvh-<hash>.bin" }');
    expect(item, file).not.toContain('__bvhUrl: "bvh-<hash>.bin"');
  });

  it.each([
    ["docs/api/physics3d.md", "preloadMeshCollider(import.meta.env.BASE_URL"],
    ["docs/fr/api/physics3d.md", "preloadMeshCollider(import.meta.env.BASE_URL"],
  ])("%s writes the preload url like the collider url", (file, written) => {
    const section = block(pageText(file), "#### preloadMeshCollider", "\n#### ", file);
    expect(section, file).toContain(`${written} + "bvh-<hash>.bin")`);
    expect(section, file).not.toContain('preloadMeshCollider("bvh-<hash>.bin")');
  });

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names preloadMeshCollider in the prebake failure cause",
    (file) => {
      const section = block(pageText(file), "{#physics3d-bvh-prebake-failed}", "\n### ", file);
      expect(section, file).toContain("preloadMeshCollider");
    },
  );

  it.each(["docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"])(
    "%s lists preloadMeshCollider in the physics3d:bvh-prebake row",
    (file) => {
      const row = block(pageText(file), "| `physics3d:bvh-prebake` |", "\n", file);
      expect(row, file).toContain("preloadMeshCollider");
    },
  );

  it.each([
    {
      file: "docs/api/physics3d.md",
      followed: "A `const` binding of a literal path type-checks and the build follows it.",
      dropped: "the build rewrites neither",
    },
    {
      file: "docs/fr/api/physics3d.md",
      followed: "Une liaison `const` d'un chemin littéral passe le typage et le build la suit.",
      dropped: "le build ne réécrit ni l'une ni l'autre",
    },
    {
      file: "docs/physics/physics3d-composables.md",
      followed:
        "an identifier bound by `const` to one visible at the call (the same or an enclosing scope of the same module",
      dropped: "a variable path, a `const` binding",
    },
    {
      file: "docs/fr/physics/physics3d-composables.md",
      followed:
        "un identifiant lié par `const` à un tel littéral visible à l'appel (la même portée ou une portée englobante du même module",
      dropped: "un chemin variable, une constante `const`",
    },
  ])("$file says the build follows a const string path", (page) => {
    const text = pageText(page.file);
    expect(text, page.file).toContain(page.followed);
    expect(text, page.file).not.toContain(page.dropped);
  });
});
