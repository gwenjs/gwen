import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const COMPOSABLE_PAGES = [
  "docs/physics/physics3d-composables.md",
  "docs/fr/physics/physics3d-composables.md",
] as const;
const RENDERER_PAGES = ["docs/api/renderer-core.md", "docs/fr/api/renderer-core.md"] as const;
const SLOT_COMPOSABLES = ["useRaycast", "useShapeCast", "useOverlap"] as const;

function read(rel: string): string {
  return readFileSync(path.join(repoRoot, rel), "utf8");
}

const isFrench = (rel: string): boolean => rel.startsWith("docs/fr/");

/** The lines under the heading line `heading`, up to the next heading of level 1 or 2. */
function sectionText(page: string, heading: string): string {
  const lines = page.split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) return "";
  const end = lines.findIndex((line, index) => index > start && /^#{1,2} /.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

/** The bodies of the ts fences of a page. */
function tsFences(page: string): string[] {
  return [...page.matchAll(/^```ts\b[^\n]*\n([\s\S]*?)^```/gm)].map((match) => match[1] ?? "");
}

describe("physics3d slot composables in the docs", () => {
  it.each(COMPOSABLE_PAGES)(
    "composables page %s says in the queries section that useRaycast is filled and the other slots are not",
    (rel) => {
      const heading = isFrench(rel) ? "## Requêtes" : "## Queries";
      const sentence = isFrench(rel)
        ? "`useRaycast` renvoie un handle que le pas physique remplit après chaque pas avec la réponse de `castRay`"
        : "`useRaycast` returns a handle that the physics step fills after each step with the answer of `castRay`";
      expect(sectionText(read(rel), heading)).toContain(sentence);
    },
  );

  it.each(COMPOSABLE_PAGES)(
    "composables page %s shows a ts example that reads a useRaycast handle and no example for useShapeCast or useOverlap",
    (rel) => {
      const fences = tsFences(read(rel));
      expect(
        fences.some((body) => body.includes("useRaycast(") && body.includes("ground.hit")),
      ).toBe(true);
      const used = ["useShapeCast", "useOverlap"].filter((name) =>
        fences.some((body) => body.includes(name)),
      );
      expect(used).toEqual([]);
    },
  );

  it.each(COMPOSABLE_PAGES)(
    "composables page %s points each slot composable row to castRay, castShape or overlapShape",
    (rel) => {
      const fix = isFrench(rel) ? "utilisez" : "use";
      const answer = isFrench(rel) ? "la réponse de" : "the answer of";
      const rows = read(rel)
        .split("\n")
        .filter((line) => SLOT_COMPOSABLES.some((name) => line.startsWith(`| \`${name}(opts)\``)));
      expect(rows).toEqual([
        expect.stringContaining(`${answer} \`castRay\``),
        expect.stringContaining(`${fix} \`castShape\``),
        expect.stringContaining(`${fix} \`overlapShape\``),
      ]);
    },
  );

  it.each(COMPOSABLE_PAGES)(
    "composables page %s queries section calls castRay, castShape and overlapShape in its ts examples",
    (rel) => {
      const heading = isFrench(rel) ? "## Requêtes" : "## Queries";
      const fences = tsFences(sectionText(read(rel), heading));
      const calls = ["physics.castRay(", "physics.castShape(", "physics.overlapShape("];
      expect(calls.filter((call) => !fences.some((body) => body.includes(call)))).toEqual([]);
    },
  );

  it.each(COMPOSABLE_PAGES)(
    "composables page %s does not list per-frame queries among what the plugin does on its own",
    (rel) => {
      const bullet = isFrench(rel)
        ? "- Gère les raycasts, les shape casts et les chevauchements par image"
        : "- Manages raycasts, shape casts, and overlaps per-frame";
      const intro = isFrench(rel)
        ? "Le plugin fait automatiquement :"
        : "The plugin automatically:";
      const text = read(rel);
      expect([text.includes(intro), text.includes(bullet)]).toEqual([true, false]);
    },
  );

  it.each(RENDERER_PAGES)("renderer page %s sends the screenToRay ray to castRay", (rel) => {
    const text = read(rel);
    expect([text.includes("usePhysics3D().castRay()"), text.includes("useRaycast()")]).toEqual([
      true,
      false,
    ]);
  });
});
