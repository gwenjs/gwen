import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SOURCE = "packages/physics3d/src/composables/use-mesh-collider.ts";
const PRELOAD_SOURCE = "packages/physics3d/src/plugin/bvh.ts";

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

/** The path overload the source declares, on one line the way a docs block writes it. */
function declaredPathOverload(): string {
  const match = pageText(SOURCE).match(
    /export function useMeshCollider\(\s*(path: \w+),\s*(options\?: \w+),?\s*\): (\w+);/,
  );
  expect(match, `${SOURCE} declares the path overload`).not.toBeNull();
  return `function useMeshCollider(${match?.[1]}, ${match?.[2]}): ${match?.[3]}`;
}

/** The preloaded handle overload the source declares, on one line the way a docs block writes it. */
function declaredHandleOverload(): string {
  const match = pageText(SOURCE).match(
    /export function useMeshCollider\(\s*(handle: \w+),\s*(options\?: \w+),?\s*\): (\w+);/,
  );
  expect(match, `${SOURCE} declares the handle overload`).not.toBeNull();
  return `function useMeshCollider(${match?.[1]}, ${match?.[2]}): ${match?.[3]}`;
}

/** The preload path overload the source declares, on one line the way a docs block writes it. */
function declaredPreloadPathOverload(): string {
  const match = pageText(PRELOAD_SOURCE).match(
    /export function preloadMeshCollider\(\s*(path: \w+),\s*(options\?: \{[^}]*\}),?\s*\): (\w+);/,
  );
  expect(match, `${PRELOAD_SOURCE} declares the path overload`).not.toBeNull();
  return `function preloadMeshCollider(${match?.[1]}, ${match?.[2]}): ${match?.[3]}`;
}

describe("physics3d glb mesh collider docs", () => {
  it.each(["docs/api/physics3d.md", "docs/fr/api/physics3d.md"])(
    "%s shows the glb path overload the source declares",
    (file) => {
      const section = block(pageText(file), "#### useMeshCollider", "#### useConvexCollider", file);
      expect(section, file).toContain(declaredPathOverload());
      expect(section, file).toContain("GlbMeshColliderOptions");
    },
  );

  it.each([
    ["docs/api/physics3d.md", "#### useMeshCollider", "#### useConvexCollider"],
    ["docs/fr/api/physics3d.md", "#### useMeshCollider", "#### useConvexCollider"],
    ["docs/physics/physics3d-composables.md", "### Mesh Colliders with BVH", "\n## "],
    ["docs/fr/physics/physics3d-composables.md", "### Colliders de mesh avec BVH", "\n## "],
  ])("%s says a path left in the source throws PHYSICS3D:INVALID_SHAPE", (file, start, end) => {
    const section = block(pageText(file), start, end, file);
    expect(section, file).toContain("`PHYSICS3D:INVALID_SHAPE`");
    expect(section, file).toContain("bvhPrebake");
  });

  it.each(["docs/api/physics3d.md", "docs/fr/api/physics3d.md"])(
    "%s shows the handle overload the source declares",
    (file) => {
      const section = block(pageText(file), "#### useMeshCollider", "#### useConvexCollider", file);
      expect(section, file).toContain(declaredHandleOverload());
      expect(section, file).toContain("BakedMeshColliderOptions");
    },
  );

  it.each(["docs/api/physics3d.md", "docs/fr/api/physics3d.md"])(
    "%s documents preloadMeshCollider next to the handle form",
    (file) => {
      const text = pageText(file);
      expect(text, file).toContain("#### preloadMeshCollider(path | url)");
      const section = block(text, "#### preloadMeshCollider(path | url)", "\n#### ", file);
      expect(section, file).toContain("PreloadedBvhHandle");
    },
  );

  it.each(["docs/api/physics3d.md", "docs/fr/api/physics3d.md"])(
    "%s shows the glb preload overload the source declares",
    (file) => {
      const expected = declaredPreloadPathOverload();
      const section = block(
        pageText(file),
        "#### preloadMeshCollider(path | url)",
        "\n#### ",
        file,
      );
      expect(section, file).toContain(expected);
      expect(section, file).toContain(
        "function preloadMeshCollider(url: string): PreloadedBvhHandle",
      );
    },
  );

  it.each([
    ["docs/physics/physics3d-composables.md", "### Preloading Mesh Colliders"],
    ["docs/fr/physics/physics3d-composables.md", "### Préchargement des colliders de mesh"],
  ])("%s preloads a baked url and passes options with the handle", (file, start) => {
    const section = block(pageText(file), start, "\n## ", file);
    expect(section, file).toMatch(/preloadMeshCollider\(\s*['"][^'"]*\.bin['"]/);
    expect(section, file).toContain("useMeshCollider(terrainBvh, {");
  });

  it.each([
    ["docs/physics/physics3d-composables.md", "### Preloading Mesh Colliders"],
    ["docs/fr/physics/physics3d-composables.md", "### Préchargement des colliders de mesh"],
  ])("%s preloads a glb path the build bakes and a baked url you serve", (file, start) => {
    const section = block(pageText(file), start, "\n## ", file);
    expect(section, file).toContain("preloadMeshCollider('./models/terrain.glb')");
    expect(section, file).toContain("preloadMeshCollider('/bvh/terrain.bin')");
    expect(section, file).toContain("useMeshCollider(terrainBvh, {");
  });
});

describe("physics3d glb mesh collider errors page", () => {
  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names the unbaked glb path in the INVALID_SHAPE cause",
    (file) => {
      const section = block(pageText(file), "{#physics3d-invalid-shape}", "\n### ", file);
      expect(section, file).toContain("`useMeshCollider`");
      expect(section, file).toContain(".glb");
      expect(section, file).toContain("`vite.bvhPrebake`");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names the unbaked glb path of preloadMeshCollider in the INVALID_SHAPE cause",
    (file) => {
      const section = block(pageText(file), "{#physics3d-invalid-shape}", "\n### ", file);
      const cause = section.split("Fix.")[0];
      expect(cause, file).toContain("`preloadMeshCollider`");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s tells a preloadMeshCollider reader to pass a relative path or a baked url in the INVALID_SHAPE fix",
    (file) => {
      const section = block(pageText(file), "{#physics3d-invalid-shape}", "\n### ", file);
      const fix = section.slice(section.indexOf("Fix."));
      expect(fix, file).toContain("`preloadMeshCollider`");
      expect(fix, file).toContain("`.bin`");
      expect(fix, file).toContain("`../`");
    },
  );
});
