import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  { file: "packages/camera-core/README.md", heading: "## Follow" },
  { file: "docs/api/camera-core.md", heading: "## Follow" },
  { file: "docs/fr/api/camera-core.md", heading: "## Suivi de cible" },
];

/** The text from `heading` to the next `#` or `##` heading. */
function chapterOf(file: string, heading: string): string {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
  const start = lines.indexOf(heading);
  const end = lines.findIndex((line, i) => i > start && /^#{1,2} /.test(line));
  return start < 0 ? "" : lines.slice(start, end < 0 ? undefined : end).join("\n");
}

describe("the follow verbs in the camera-core pages", () => {
  it.each(PAGES)(
    "$file documents setCameraFollow, clearCameraFollow and getCameraFollow with the errors they throw",
    ({ file, heading }) => {
      const chapter = chapterOf(file, heading);
      for (const name of ["setCameraFollow", "clearCameraFollow", "getCameraFollow"]) {
        expect(chapter).toContain(`\`${name}\``);
      }
      for (const code of [
        "CAMERA:FOLLOW_TARGET_DEAD",
        "CAMERA:FOLLOW_TARGET_NO_TRANSFORM",
        "CAMERA:INVALID_FOLLOW_OPTIONS",
        "CAMERA:NOT_A_CAMERA",
      ]) {
        expect(chapter).toContain(code);
      }
    },
  );

  it.each(PAGES)("$file says setCameraFollow removes the stored path", ({ file, heading }) => {
    const chapter = chapterOf(file, heading);
    const removes = file.startsWith("docs/fr/")
      ? /(retire|supprime) le chemin stocké/
      : /removes the stored path/;
    expect(chapter).toContain("`setCameraFollow`");
    expect(chapter).toMatch(removes);
  });
});
