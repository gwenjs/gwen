import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { checkFences } from "../src/snippets.js";

const PAGES = ["core-testing", "core-bridge", "physics-core"];
const FILES = PAGES.flatMap((name) => [`docs/api/${name}.md`, `docs/fr/api/${name}.md`]);
const TAGGED_FILES = ["core-testing", "core-bridge"].flatMap((name) => [
  `docs/api/${name}.md`,
  `docs/fr/api/${name}.md`,
]);
const PAGE_MARKER = /^\s*<!--\s*docs-check:\s*guarded\s*-->\s*$/;
const MAX_MARKER_LINE = 20;

const DISK = guardedPagesOnDisk();
const found = collectGuarded(DISK);
const fencesOf = (file: string): Fence[] => found.fences.filter((fence) => fence.file === file);

function markdownOf(file: string): string {
  return DISK.find((page) => page.file === file)?.markdown ?? "";
}

describe("api small pages", () => {
  it("api small pages: each of the 6 pages holds the page marker", () => {
    for (const file of FILES) {
      const lines = markdownOf(file).split(/\r?\n/);
      const marked = lines
        .map((text, index) => (PAGE_MARKER.test(text) ? index + 1 : 0))
        .filter((line) => line > 0);
      expect({ file, markers: marked.length }).toEqual({ file, markers: 1 });
      expect(marked.every((line) => line <= MAX_MARKER_LINE)).toBe(true);
    }
  });

  it("api small pages: one check fence per page, FR tags equal EN, no problem", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(file).map((fence) => fence.tag);
    for (const name of PAGES) {
      const en = tags(`docs/api/${name}.md`);
      const fr = tags(`docs/fr/api/${name}.md`);
      expect({ name, en }).toEqual({ name, en: ["check"] });
      expect({ name, fr }).toEqual({ name, fr: ["check"] });
    }
    expect(found.problems.filter((text) => FILES.some((file) => text.startsWith(file)))).toEqual(
      [],
    );
  });

  it("api small pages: the 6 guarded fences are collected and compile with no problem", () => {
    const fences = FILES.flatMap(fencesOf);
    expect(fences).toHaveLength(6);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });

  it("api small pages: core-testing and core-bridge fences are tagged check in EN and FR", () => {
    for (const file of TAGGED_FILES) {
      const fences = DISK.find((page) => page.file === file)?.markdown.split(/\r?\n/) ?? [];
      const opening = fences.filter((text) => /^```(ts|typescript)\b/.test(text));
      expect({ file, opening }).toEqual({ file, opening: ["```ts check"] });
    }
  });
});
