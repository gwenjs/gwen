import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { checkFences } from "../src/snippets.js";

const API_EN = "docs/api/physics3d.md";
const API_FR = "docs/fr/api/physics3d.md";
const SECTION_MARKER = /^\s*<!--\s*docs-check:\s*guarded-section\s*-->\s*$/;

const MARKERS = 10;
const FENCES = 37;

const DISK = guardedPagesOnDisk();
const found = collectGuarded(DISK);
const fencesOf = (file: string): Fence[] => found.fences.filter((fence) => fence.file === file);

function markdownOf(file: string): string {
  return DISK.find((page) => page.file === file)?.markdown ?? "";
}

describe("api physics3d guarded sections", () => {
  it("api physics3d: each page holds 10 guarded-section markers", () => {
    for (const file of [API_EN, API_FR]) {
      const markers = markdownOf(file)
        .split(/\r?\n/)
        .filter((text) => SECTION_MARKER.test(text));
      expect({ file, markers: markers.length }).toEqual({ file, markers: MARKERS });
    }
  });

  it("api physics3d: each page holds 37 ts fences, all check, FR tags equal EN", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(file).map((fence) => fence.tag);
    expect(tags(API_EN)).toHaveLength(FENCES);
    expect(tags(API_FR)).toHaveLength(FENCES);
    for (const file of [API_EN, API_FR]) {
      expect(tags(file).filter((tag) => tag !== "check")).toEqual([]);
    }
    expect(tags(API_FR)).toEqual(tags(API_EN));
    expect(
      found.problems.filter((text) => text.startsWith(API_EN) || text.startsWith(API_FR)),
    ).toEqual([]);
  });

  it("api physics3d: the 74 guarded fences compile with no problem", () => {
    const fences = [...fencesOf(API_EN), ...fencesOf(API_FR)];
    expect(fences).toHaveLength(FENCES * 2);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });
});
