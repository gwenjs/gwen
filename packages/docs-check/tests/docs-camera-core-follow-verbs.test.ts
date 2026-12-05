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
        "CAMERA:FOLLOW_TARGET_DORMANT",
        "CAMERA:FOLLOW_TARGET_NO_TRANSFORM",
        "CAMERA:INVALID_FOLLOW_OPTIONS",
        "CAMERA:NOT_A_CAMERA",
      ]) {
        expect(chapter).toContain(code);
      }
    },
  );

  it.each(PAGES)(
    "$file documents the offsetSpace option with world and heading and says only the yaw of a 3D target turns the offset",
    ({ file, heading }) => {
      const fr = file.startsWith("docs/fr/");
      const chapter = chapterOf(file, heading);
      const lines = chapter.split("\n");
      // the row of the options table, and the row of the INVALID_FOLLOW_OPTIONS error table
      const option = lines.filter((line) => line.startsWith("| `offsetSpace`"));
      expect(option).toHaveLength(1);
      expect(option[0]).toContain('"world"');
      expect(option[0]).toContain('"heading"');
      const invalid = lines.filter((line) => line.startsWith("| `CAMERA:INVALID_FOLLOW_OPTIONS`"));
      expect(invalid).toHaveLength(1);
      expect(invalid[0]).toContain("`offsetSpace`");
      // the subsection that explains the rule
      const title = fr ? "### Décalage dans le cap" : "### Heading offset";
      const start = lines.indexOf(title);
      expect(start).toBeGreaterThan(-1);
      const end = lines.findIndex((line, i) => i > start && line.startsWith("### "));
      const section = lines.slice(start, end < 0 ? undefined : end).join("\n");
      const only = fr
        ? "Seul le lacet d'une cible 3D fait tourner le décalage"
        : "Only the yaw of a 3D target turns the offset";
      expect(section).toContain(only);
      expect(section).toContain("`setCameraFollow`");
      expect(section).toMatch(/offsetSpace: ['"]heading['"]/);
    },
  );

  it.each(PAGES)(
    "$file says setCameraFollow refuses a released pooled target with CAMERA:FOLLOW_TARGET_DORMANT",
    ({ file, heading }) => {
      const released = file.startsWith("docs/fr/") ? "son pool a libéré" : "its pool released";
      // the row of the setCameraFollow error table (the README pads its cells)
      const row = chapterOf(file, heading)
        .split("\n")
        .filter((line) => line.startsWith("| `CAMERA:FOLLOW_TARGET_DORMANT`"));
      expect(row).toHaveLength(1);
      expect(row[0]).toContain(released);
      expect(row[0]).toContain("`CAMERA:FOLLOW_TARGET_NO_TRANSFORM`");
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
