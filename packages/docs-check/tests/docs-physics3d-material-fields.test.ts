import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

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

describe("physics3d collider material fields docs", () => {
  it("the physics3d composables page says the heightfield takes friction and restitution", () => {
    const pages = [
      { file: "docs/physics/physics3d-composables.md", start: "**Heightfield** accepts" },
      { file: "docs/fr/physics/physics3d-composables.md", start: "**Heightfield** accepte" },
    ];
    for (const { file, start } of pages) {
      const paragraph = block(pageText(file), start, "\n\n", file);
      expect(paragraph, file).toContain("`friction`");
      expect(paragraph, file).toContain("`restitution`");
    }
  });

  it("the physics3d api page repeats the per-field override on sphere, capsule and convex", () => {
    const pages = [
      {
        file: "docs/api/physics3d.md",
        needle: "overrides that field of the `material` preset, `0` included",
      },
      {
        file: "docs/fr/api/physics3d.md",
        needle: "remplace ce champ du preset `material`, `0` compris",
      },
    ];
    const sections = [
      ["#### useSphereCollider", "#### useCapsuleCollider"],
      ["#### useCapsuleCollider", "#### useMeshCollider"],
      ["#### useConvexCollider", "\n### "],
    ] as const;
    for (const { file, needle } of pages) {
      const text = pageText(file);
      for (const [start, end] of sections) {
        expect(block(text, start, end, file), `${file}: ${start}`).toContain(needle);
      }
    }
  });

  it("the physics3d composables page lists the heightfield options the code declares", () => {
    const source = pageText("packages/physics3d/src/composables/use-heightfield-collider.ts");
    const declared = block(
      source,
      "export interface HeightfieldColliderOptions {",
      "\n}",
      "source",
    );
    // The paragraph on collider fields covers these. Every other declared name is geometry.
    const shared = ["friction", "restitution", "layer", "mask", "material"];
    const geometry = [...declared.matchAll(/^ {2}(\w+)\??:/gm)]
      .map((match) => match[1] ?? "")
      .filter((name) => !shared.includes(name));
    expect(geometry).toEqual(
      expect.arrayContaining(["heights", "rows", "cols", "scaleX", "scaleY", "scaleZ"]),
    );
    const pages = [
      { file: "docs/physics/physics3d-composables.md", start: "**Heightfield collider:**" },
      { file: "docs/fr/physics/physics3d-composables.md", start: "**Collider heightfield :**" },
    ];
    for (const { file, start } of pages) {
      const list = block(pageText(file), start, "\n\n", file);
      for (const name of geometry) expect(list, `${file}: ${name}`).toContain(`\`${name}`);
      expect(list, `${file}: stale scale option`).not.toContain("scale: Vec3");
    }
  });
});
