import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/camera-core.md";
const FR_FILE = "docs/fr/api/camera-core.md";
const FILES = [EN_FILE, FR_FILE];
const MARKERS_PER_PAGE = 4;
const FENCES_PER_PAGE = 11;

const PAGES = guardedPagesOnDisk().filter((page) => FILES.includes(page.file));

function page(file: string): GuidePage {
  const found = PAGES.find((entry) => entry.file === file);
  if (found === undefined) throw new Error(`${file} is not on disk`);
  return found;
}

function fencesOf(pages: readonly GuidePage[], file: string): Fence[] {
  return collectGuarded(pages).fences.filter((fence) => fence.file === file);
}

/** The compile failures of the guarded fences of `file`, among `pages`. */
function failuresOf(pages: readonly GuidePage[], file: string): string[] {
  return checkFences(fencesOf(pages, file)).map((failure) => failure.message);
}

/** `pages` with `from` replaced by `to` in `file`; `from` must occur once, so the edit is real. */
function mutated(file: string, from: string, to: string): GuidePage[] {
  const target = page(file);
  expect(target.markdown.split(from)).toHaveLength(2);
  return PAGES.map((entry) =>
    entry.file === file ? { file, markdown: target.markdown.replace(from, to) } : entry,
  );
}

describe("guarded camera-core API pages", () => {
  it("the camera-core pages guard four sections with 11 fences each", () => {
    for (const file of FILES) {
      const markers = page(file).markdown.match(/<!-- docs-check: guarded-section -->/g);
      expect({ file, markers: markers?.length ?? 0 }).toEqual({ file, markers: MARKERS_PER_PAGE });
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(fencesOf(PAGES, file).every((fence) => fence.tag === "check")).toBe(true);
    }
    expect([...collectGuarded(PAGES).pages].sort()).toEqual([EN_FILE, FR_FILE]);
  });

  it("the guarded camera-core fences compile and a drift in one fails", () => {
    const drifts = [
      // a field of a field fence
      { from: "projectionType: number", to: "projection: number" },
      // a verb name
      {
        from: "reader.read2D(index, generation, pose)",
        to: "reader.read2d(index, generation, pose)",
      },
      // an import name
      {
        from: "import { getCameraTargetReader, CameraTargetStatus }",
        to: "import { getCameraTargetReaders, CameraTargetStatus }",
      },
      // a verb of the import list
      { from: "  clearCameraShake,\n", to: "  clearCameraShakes,\n" },
    ];
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
      for (const drift of drifts) {
        const failures = failuresOf(mutated(file, drift.from, drift.to), file);
        expect({ file, drift: drift.from, failed: failures.length > 0 }).toEqual({
          file,
          drift: drift.from,
          failed: true,
        });
      }
    }
  });

  it("the camera-core EN and FR tag sequences are equal and each marker has its twin", () => {
    for (const file of FILES) expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
    const tags = (file: string): (Fence["tag"] | undefined)[] =>
      fencesOf(PAGES, file).map((fence) => fence.tag);
    expect(tags(EN_FILE).every((tag) => tag === "check" || tag === "run")).toBe(true);
    expect(tags(FR_FILE)).toEqual(tags(EN_FILE));
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });
});
