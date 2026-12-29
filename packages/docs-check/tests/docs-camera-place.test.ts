/**
 * @file The camera pages say what happens to a camera with no place, and to one with a place:
 * `Camera.noPlace`, EN, FR and the camera-core README. Nothing is promised for the camera plugins.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  ["docs/api/camera-core.md", "A camera with no place"],
  ["docs/fr/api/camera-core.md", "Une caméra sans place"],
  ["docs/essentials/cameras.md", "A camera with no place"],
  ["docs/fr/essentials/cameras.md", "Une caméra sans place"],
  ["packages/camera-core/README.md", "A camera with no place"],
] as const;

/** The section under the `##` or `###` heading `title`, up to the next heading of those levels. */
function section(file: string, title: string): string {
  const lines = readFileSync(path.join(ROOT, file), "utf8").split("\n");
  const from = lines.findIndex((line) => /^###? /.test(line) && line.includes(title));
  if (from < 0) return "";
  const to = lines.findIndex((line, at) => at > from && /^###? /.test(line));
  return lines.slice(from, to < 0 ? lines.length : to).join("\n");
}

describe("the camera docs", () => {
  it("no place documented", () => {
    for (const [file, title] of PAGES) {
      const text = section(file, title);
      expect({
        file,
        asks: text.includes("noPlace: 1"),
        place: text.includes("setPosition"),
        plugins: /use[23]DCamera/.test(text),
      }).toEqual({ file, asks: true, place: true, plugins: false });
    }
  });
});
