import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const FIELD_PAGES = [
  { file: "packages/camera-core/README.md", heading: "### `CameraShake` fields" },
  { file: "docs/api/camera-core.md", heading: "### `CameraShake` fields" },
  { file: "docs/fr/api/camera-core.md", heading: "### Champs de `CameraShake`" },
];

const CORE_PAGES = FIELD_PAGES.map(({ file }) => file);
const ESSENTIALS = ["docs/essentials/cameras.md", "docs/fr/essentials/cameras.md"];
const NO_HANDLE = [
  "docs/essentials/cameras.md",
  "docs/fr/essentials/cameras.md",
  "packages/camera-core/README.md",
];
const CUSTOM_RENDERER = ["docs/kit/custom-renderer.md", "docs/fr/kit/custom-renderer.md"];

function page(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text of the first fenced block after `heading`. */
function fieldBlock(file: string, heading: string): string {
  const lines = page(file).split("\n");
  const start = lines.indexOf(heading);
  const open = lines.findIndex((line, i) => i > start && line.startsWith("```"));
  const close = lines.findIndex((line, i) => i > open && line.startsWith("```"));
  return start < 0 || open < 0 || close < 0 ? "" : lines.slice(open + 1, close).join("\n");
}

/** The `## Screen Shake` section of an essentials page. */
function shakeSection(file: string): string {
  const text = page(file);
  const start = text.indexOf("\n## Screen Shake");
  return start < 0 ? "" : (text.slice(start + 1).split("\n## ")[0] ?? "");
}

describe("the shake in the camera-core pages", () => {
  it.each(FIELD_PAGES)(
    "$file lists the three angle fields of CameraShake, in pixels and radians",
    ({ file, heading }) => {
      const block = fieldBlock(file, heading);
      expect(block).toContain("maxPitch");
      expect(block).toContain("maxYaw");
      expect(block).toContain("maxRoll");
      expect(block).toContain("pixels");
      expect(block).toContain("radians");
    },
  );

  it.each(CORE_PAGES)("%s names the verbs and the errors", (file) => {
    const text = page(file);
    expect(text).toContain("addCameraShake");
    expect(text).toContain("clearCameraShake");
    expect(text).toContain("CAMERA:INVALID_SHAKE_OPTIONS");
    expect(text).toContain("CAMERA:NOT_A_CAMERA");
  });

  it.each(NO_HANDLE)("%s does not teach ShakeHandle", (file) => {
    expect(page(file)).not.toContain("ShakeHandle");
  });

  it.each(ESSENTIALS)(
    "%s teaches the shake error and radians in its Screen Shake section",
    (file) => {
      const section = shakeSection(file);
      expect(section).toContain("CAMERA:INVALID_SHAKE_OPTIONS");
      expect(section).toContain("radians");
    },
  );

  it.each(CUSTOM_RENDERER)("%s lists no shakeOffset field on CameraState", (file) => {
    expect(page(file)).not.toMatch(/^\| `shakeOffset` /m);
  });
});
