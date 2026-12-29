import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const text = (rel: string): string => readFileSync(path.join(root, rel), "utf8");

/** True when one paragraph of the page holds every word. */
function says(rel: string, words: readonly string[]): boolean {
  return text(rel)
    .split(/\r?\n\r?\n/)
    .some((paragraph) => words.every((word) => paragraph.includes(word)));
}

describe("the pages of a failed save", () => {
  it("the dev pages name stack and failed", () => {
    expect({
      busEn: says("docs/advanced/error-bus.md", ["development build", "stack", "`scene:menu`"]),
      busFr: says("docs/fr/advanced/error-bus.md", [
        "build de développement",
        "pile",
        "`scene:menu`",
      ]),
      testingEn: says("docs/api/core-testing.md", ["`failed`"]),
      testingFr: says("docs/fr/api/core-testing.md", ["`failed`"]),
    }).toEqual({ busEn: true, busFr: true, testingEn: true, testingFr: true });
  });
});
