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

/** The text from `heading` to the next heading. */
function sectionOf(file: string, heading: string): string {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
  const start = lines.indexOf(heading);
  const end = lines.findIndex((line, i) => i > start && /^#{1,3} /.test(line));
  return start < 0 ? "" : lines.slice(start, end < 0 ? undefined : end).join("\n");
}

describe("FollowTarget.entityId in the camera-core pages", () => {
  it.each(PAGES)(
    "$file shows the { index, generation } pair and no bigint",
    ({ file, heading }) => {
      const block = fieldBlock(file, heading);
      expect(block).toContain("entityId");
      expect(block).toContain("index");
      expect(block).toContain("generation");
      expect(block).toContain("source");
      expect(block).not.toContain("bigint");
    },
  );
});

describe("FollowTarget source in the camera-core pages", () => {
  it.each(PAGES)(
    "$file says a follow reads the transform of its target and not its Camera",
    ({ file, heading }) => {
      const section = sectionOf(file, heading);
      const never = file.startsWith("docs/fr/")
        ? "jamais son composant `Camera`"
        : "never its `Camera` component";
      expect(section).toContain("`transform:2d`");
      expect(section).toContain("`transform:3d`");
      expect(section).toContain(never);
      expect(section).not.toMatch(/(through|via) (the )?`?Camera\b/);
      expect(section).not.toContain("is not followed");
    },
  );
});

describe("FollowTarget offsetSpace in the camera-core pages", () => {
  it.each(PAGES)(
    "$file lists offsetSpace in the FollowTarget fields with 0 world and 1 heading",
    ({ file, heading }) => {
      const fr = file.startsWith("docs/fr/");
      const line =
        fieldBlock(file, heading)
          .split("\n")
          .find((row) => row.includes("offsetSpace")) ?? "";
      const comment = fr ? "// 0 monde, 1 cap" : "// 0 world, 1 heading";
      expect(line).toMatch(/^\s*offsetSpace: number,? +\/\//);
      expect(line).toContain(comment);
    },
  );
});

const HOOK_ROW =
  '| `camera:follow-lost` | `{ cameraId: EntityId, targetId: EntityId, reason: "destroyed" \\| "no-transform" \\| "dormant" }` |';

const FOLLOW_CHAPTERS = [
  {
    file: "packages/camera-core/README.md",
    heading: "## Follow",
    hooks: "## Engine hooks",
  },
  { file: "docs/api/camera-core.md", heading: "## Follow", hooks: "## Engine hooks" },
  { file: "docs/fr/api/camera-core.md", heading: "## Suivi de cible", hooks: "## Hooks moteur" },
];

/** The text from `heading` to the next `#` or `##` heading. */
function chapterOf(file: string, heading: string): string {
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
  const start = lines.indexOf(heading);
  const end = lines.findIndex((line, i) => i > start && /^#{1,2} /.test(line));
  return start < 0 ? "" : lines.slice(start, end < 0 ? undefined : end).join("\n");
}

describe("a dormant pooled target in the camera-core pages", () => {
  it.each(PAGES)(
    "$file says a dormant pooled target is lost and followed again once acquired",
    ({ file, heading }) => {
      const fr = file.startsWith("docs/fr/");
      const section = sectionOf(file, heading).replace(/\s+/g, " ");
      const stale = fr ? "dormante reste suivie" : "dormant pooled target is still followed";
      const again = fr ? "suivie de nouveau" : "follows it again";
      const lost = fr ? "est perdue" : "is lost";
      expect(section).not.toContain(stale);
      expect(section).toContain('"dormant"');
      expect(section).toContain(lost);
      expect(section).toContain(again);
    },
  );
});

describe("camera:follow-lost and the target reader in the camera-core pages", () => {
  it.each(FOLLOW_CHAPTERS)(
    "$file documents camera:follow-lost with its three reasons and says the camera keeps its position",
    ({ file, heading, hooks }) => {
      const chapter = chapterOf(file, heading);
      const fr = file.startsWith("docs/fr/");
      const keeps = fr ? "garde sa dernière position" : "keeps its last position";
      expect(chapter).toContain("`camera:follow-lost`");
      expect(chapter).toContain('"destroyed"');
      expect(chapter).toContain('"no-transform"');
      expect(chapter).toContain(keeps);
      // the "dormant" row of the Lost targets table itself (the README pads its cells)
      const dormantRow = chapter
        .split("\n")
        .filter((line) => /^\| `"dormant"` +\| `Dormant`/.test(line));
      expect(dormantRow).toHaveLength(1);
      // the binding: the frame reports a dormant target through the hook only, with no error code
      expect(dormantRow[0]).not.toContain("FOLLOW_TARGET_DORMANT");
      // a released pooled target that is then destroyed is reported once, as "dormant"
      const releasedThenDestroyed = fr
        ? "Une cible de pool libérée puis détruite n'est signalée qu'une fois, avec la raison `\"dormant\"`."
        : 'A pooled target that its pool released and that is then destroyed is reported once, as `"dormant"`.';
      expect(chapter.replace(/\s+/g, " ")).toContain(releasedThenDestroyed);
      // the row of the hooks table itself, not a mention in the Follow chapter
      const row = chapterOf(file, hooks)
        .split("\n")
        .filter((line) => line.startsWith(HOOK_ROW));
      expect(row).toHaveLength(1);
    },
  );

  it.each(FOLLOW_CHAPTERS)(
    "$file documents getCameraTargetReader and its five statuses",
    ({ file, heading }) => {
      const chapter = chapterOf(file, heading);
      const [five, four] = file.startsWith("docs/fr/")
        ? ["un des cinq statuts", "quatre statuts"]
        : ["one of five statuses", "four statuses"];
      expect(chapter).toContain("getCameraTargetReader");
      expect(chapter).toContain(five);
      expect(chapter).not.toContain(four);
      expect(chapter).toContain("read2D");
      expect(chapter).toContain("read3D");
      // each status with its numeric value, as a row of the statuses table (the README pads its cells)
      const statuses = [
        ["Ok", 0],
        ["Pending", 1],
        ["NoTransform", 2],
        ["Gone", 3],
        ["Dormant", 4],
      ] as const;
      const lines = chapter.split("\n");
      for (const [status, value] of statuses) {
        const row = new RegExp(`^\\| \`CameraTargetStatus\\.${status}\` \\(${value}\\) +\\|`);
        expect(lines.filter((line) => row.test(line))).toHaveLength(1);
      }
    },
  );

  it.each(FOLLOW_CHAPTERS)(
    "$file says a follow whose target lost its transform is logged with CAMERA:FOLLOW_TARGET_NO_TRANSFORM",
    ({ file, heading }) => {
      const chapter = chapterOf(file, heading);
      const stale = file.startsWith("docs/fr/") ? "Rien pour l'instant" : "Nothing yet";
      expect(chapter).toContain("CAMERA:FOLLOW_TARGET_NO_TRANSFORM");
      expect(chapter).not.toContain(stale);
    },
  );
});
