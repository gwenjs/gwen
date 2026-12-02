import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  { file: "packages/camera-core/README.md", heading: "### `FollowTarget` fields" },
  { file: "docs/api/camera-core.md", heading: "### `FollowTarget` fields" },
  { file: "docs/fr/api/camera-core.md", heading: "### Champs de `FollowTarget`" },
];

/** The text of the first fenced block after `heading`. */
function fieldBlock(file: string, heading: string): string {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
  const start = lines.indexOf(heading);
  const open = lines.findIndex((line, i) => i > start && line.startsWith("```"));
  const close = lines.findIndex((line, i) => i > open && line.startsWith("```"));
  return start < 0 || open < 0 || close < 0 ? "" : lines.slice(open + 1, close).join("\n");
}

describe("FollowTarget.entityId in the camera-core pages", () => {
  it.each(PAGES)(
    "$file shows the { index, generation } pair and no bigint",
    ({ file, heading }) => {
      const block = fieldBlock(file, heading);
      expect(block).toContain("entityId");
      expect(block).toContain("index");
      expect(block).toContain("generation");
      expect(block).not.toContain("bigint");
    },
  );
});
