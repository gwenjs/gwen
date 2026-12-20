import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/renderer-core.md";
const FR_FILE = "docs/fr/api/renderer-core.md";
const FILES = [EN_FILE, FR_FILE];
const FENCES_PER_PAGE = 16;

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

describe("guarded renderer-core API pages", () => {
  it("the renderer-core pages guard three sections with 16 fences each", () => {
    const found = collectGuarded(PAGES);
    expect([...found.pages].sort()).toEqual([EN_FILE, FR_FILE]);
    for (const file of FILES) {
      const markers = page(file).markdown.match(/<!-- docs-check: guarded-section -->/g);
      expect({ file, markers: markers?.length ?? 0 }).toEqual({ file, markers: 3 });
      expect({ file, fences: fencesOf(PAGES, file).length }).toEqual({
        file,
        fences: FENCES_PER_PAGE,
      });
    }
  });

  it("the guarded renderer-core fences are all tagged and each marker has its twin", () => {
    for (const file of FILES) expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the guarded renderer-core fences compile", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
    }
  });

  it("the renderer-core EN and FR tag sequences are equal", () => {
    const tags = (file: string): (Fence["tag"] | undefined)[] =>
      fencesOf(PAGES, file).map((fence) => fence.tag);
    const en = tags(EN_FILE);
    expect(en).toHaveLength(FENCES_PER_PAGE);
    expect(en.every((tag) => tag === "check" || tag === "run")).toBe(true);
    expect(tags(FR_FILE)).toEqual(en);
  });

  it("a guarded renderer-core fence that drifts from the engine fails the check", () => {
    const drifts = [
      // a member of an interface
      { from: "remove(id: string): void", to: "delete(id: string): void" },
      // a member of a union
      { from: "type: 'orthographic'", to: "type: 'ortho'" },
      // the return type of a function
      {
        from: "function useCameraManager(): CameraManager",
        to: "function useCameraManager(): void",
      },
      // the value of an error code
      { from: "'RENDERER:MOUNT_FAILED'", to: "'RENDERER:MOUNT_FAIL'" },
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
});
