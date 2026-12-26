/**
 * The 2D sphere and capsule pages say what the two composables take: the 2D capsule `height` is
 * total, the 3D one is the cylinder length. Each fact is pinned in English and in French.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const OPTIONS = ["sensor", "friction", "restitution", "oneWay", "offsetX"];
/** The API pages also name the options the guide no longer shows. */
const API_OPTIONS = [...OPTIONS, "layer", "mask"];

/** The text from the line `head` starts to the next heading of the same or a higher level. */
function section(file: string, head: string): string {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
  const start = lines.findIndex((line) => line.startsWith(head));
  if (start === -1) return "";
  const level = head.indexOf(" ");
  const end = lines.findIndex(
    (line, at) => at > start && /^#+ /.test(line) && line.indexOf(" ") <= level,
  );
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

/** The facts `text` does not say. */
function missing(text: string, facts: readonly string[]): string[] {
  return facts.filter((fact) => !text.includes(fact));
}

describe("the 2D round shape pages", () => {
  it("2D pages", () => {
    const pages = [
      ["docs", "total height", "cylinder length", "### Collider Options"],
      ["docs/fr", "hauteur totale", "longueur du cylindre", "### Options des colliders"],
    ] as const;
    const gaps: string[] = [];
    for (const [root, total, cylinder, head] of pages) {
      const options = API_OPTIONS.map((option) => `\`${option}`);
      const guided = OPTIONS.map((option) => `\`${option}`);
      const api = `${root}/api/physics2d.md`;
      const sphere = section(api, "### useSphereCollider(options)");
      const capsule = section(api, "### useCapsuleCollider(options)");
      const guide = section(`${root}/physics/physics2d-composables.md`, head);
      gaps.push(
        ...missing(sphere, options).map((fact) => `${root} api sphere: ${fact}`),
        ...missing(capsule, [...options, total, cylinder]).map(
          (fact) => `${root} api capsule: ${fact}`,
        ),
        ...missing(guide, [...guided, total, cylinder]).map((fact) => `${root} guide: ${fact}`),
      );
    }
    expect(gaps).toEqual([]);
  });
});
