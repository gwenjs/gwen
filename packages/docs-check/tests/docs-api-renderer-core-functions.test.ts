import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/renderer-core.md";
const FR_FILE = "docs/fr/api/renderer-core.md";
const FILES = [EN_FILE, FR_FILE];
const MARKER = "<!-- docs-check: guarded-section -->";
const PAGE_MARKER = "<!-- docs-check: guarded -->";
const FENCES_PER_PAGE = 21;
/** Guarded fences per marker: defineRendererService, RenderHostPlugin, camera, error codes, testing. */
const FENCES_PER_MARKER = [2, 3, 14, 1, 1];
/** What the heading after each marker names, EN then FR, in page order. */
const HEADINGS: Record<string, string[]> = {
  [EN_FILE]: [
    "defineRendererService",
    "RenderHostPlugin",
    "Camera and viewport",
    "Error codes",
    "Testing utilities",
  ],
  [FR_FILE]: [
    "defineRendererService",
    "RenderHostPlugin",
    "Caméra et viewports",
    "Codes d'erreur",
    "Utilitaires de test",
  ],
};
/** Untagged `ts` fences left for part 2b. */
const UNTAGGED: Record<string, number> = { [EN_FILE]: 8, [FR_FILE]: 6 };
/** The headings of the sections left for part 2b, still on the pages. */
const LEFT_HEADINGS: Record<string, string[]> = {
  [EN_FILE]: ["## Constants", "## Interfaces", "## Screen utilities"],
  [FR_FILE]: ["## Interfaces", "## Utilitaires écran", "## Stats (dev uniquement)"],
};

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

/** 1-based lines of the section markers of `file`. */
function markerLines(file: string): number[] {
  return page(file)
    .markdown.split("\n")
    .flatMap((text, index) => (text.trim() === MARKER ? [index + 1] : []));
}

/** The first non-blank line after each section marker of `file`. */
function headingsAfterMarkers(file: string): string[] {
  const lines = page(file).markdown.split("\n");
  return markerLines(file).map((line) => {
    let cursor = line;
    while ((lines[cursor] ?? "").trim() === "") cursor += 1;
    return lines[cursor] ?? "";
  });
}

/** The number of guarded fences under each marker of `file`, in page order. */
function fencesPerMarker(file: string): number[] {
  const lines = markerLines(file);
  const counts = lines.map(() => 0);
  for (const fence of fencesOf(PAGES, file)) {
    const index = lines.filter((line) => line < fence.line).length - 1;
    if (index >= 0) counts[index] = (counts[index] ?? 0) + 1;
  }
  return counts;
}

describe("guarded renderer-core function sections", () => {
  it("the renderer-core pages carry five section markers in page order", () => {
    for (const file of FILES) {
      const markdown = page(file).markdown;
      expect({ file, markers: markerLines(file).length }).toEqual({ file, markers: 5 });
      expect({ file, pageMarkers: markdown.split(PAGE_MARKER).length - 1 }).toEqual({
        file,
        pageMarkers: 0,
      });
      const headings = headingsAfterMarkers(file);
      HEADINGS[file]?.forEach((name, index) => {
        expect({ file, index, heading: headings[index]?.includes(name) }).toEqual({
          file,
          index,
          heading: true,
        });
      });
    }
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the renderer-core pages hold 21 check fences with equal EN and FR sequences", () => {
    for (const file of FILES) {
      const fences = fencesOf(PAGES, file);
      expect({ file, fences: fences.length }).toEqual({ file, fences: FENCES_PER_PAGE });
      expect({ file, perMarker: fencesPerMarker(file) }).toEqual({
        file,
        perMarker: FENCES_PER_MARKER,
      });
      expect({ file, tags: fences.map((fence) => fence.tag) }).toEqual({
        file,
        tags: Array.from({ length: FENCES_PER_PAGE }, () => "check"),
      });
    }
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the 21 guarded renderer-core fences compile", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
    }
  });

  it("a drift in defineRendererService or RenderHostPlugin fails the check", () => {
    const drifts = [
      // the factory takes one more argument
      { from: "factory: (opts: Options) =>", to: "factory: (opts: Options, layer: string) =>" },
      // the returned service type
      { from: "RendererServiceInstance<TExtension>", to: "ManagedRendererService" },
      // the extension bound
      { from: "TExtension extends object = {}", to: "TExtension extends string = ''" },
      // a member of the host options
      {
        from: "viewports?: Record<string, ViewportRegion>",
        to: "views?: Record<string, ViewportRegion>",
      },
      // the container type of the host options
      { from: "container?: HTMLElement", to: "container?: string" },
      // the return type of the plugin
      { from: "=> GwenPlugin", to: "=> string" },
      // the options argument of the plugin turns required
      { from: "(options?: RenderHostOptions)", to: "(options: RenderHostOptions)" },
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

  it("the sections left for part 2b stay unguarded", () => {
    for (const file of FILES) {
      const markdown = page(file).markdown;
      const untagged = extractFences(markdown, file).filter(
        (fence) => fence.language === "ts" && fence.tag === null,
      );
      expect({ file, untagged: untagged.length }).toEqual({ file, untagged: UNTAGGED[file] });
      for (const heading of LEFT_HEADINGS[file] ?? []) {
        expect({ file, heading, present: markdown.includes(`\n${heading}\n`) }).toEqual({
          file,
          heading,
          present: true,
        });
      }
    }
  });
});
