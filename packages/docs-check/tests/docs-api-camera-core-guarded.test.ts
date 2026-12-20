import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/camera-core.md";
const FR_FILE = "docs/fr/api/camera-core.md";
const FILES = [EN_FILE, FR_FILE];
const FENCES_PER_PAGE = 14;
const PAGE_MARKER = /^<!-- docs-check: guarded -->$/m;
const MAX_MARKER_LINE = 20;
const ERRORS_SOURCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../camera-core/src/errors.generated.ts",
);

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

/** The code strings of `CameraErrorCodes`, read from its generated source. */
function sourceCodes(): string[] {
  const text = readFileSync(ERRORS_SOURCE, "utf8");
  return [...text.matchAll(/"(CAMERA:[A-Z_]+)"/g)].map((match) => match[1] ?? "");
}

/** The error codes fence of `file`: the one bound to `CameraErrorCodes`. */
function errorCodesFence(file: string): Fence | undefined {
  return fencesOf(PAGES, file).find((fence) => fence.code.includes("typeof CameraErrorCodes"));
}

describe("guarded camera-core API pages", () => {
  it("the camera-core pages carry one page marker and every fence is tagged", () => {
    for (const file of FILES) {
      const markdown = page(file).markdown;
      expect({
        file,
        pageMarkers: markdown.match(/<!-- docs-check: guarded -->/g)?.length ?? 0,
      }).toEqual({
        file,
        pageMarkers: 1,
      });
      expect(markdown.match(/<!-- docs-check: guarded-section -->/g)?.length ?? 0).toBe(0);
      const markerLine = markdown.split("\n").findIndex((line) => PAGE_MARKER.test(line)) + 1;
      expect({ file, early: markerLine >= 1 && markerLine <= MAX_MARKER_LINE }).toEqual({
        file,
        early: true,
      });
      const fences = fencesOf(PAGES, file);
      expect(fences).toHaveLength(FENCES_PER_PAGE);
      expect(fences.every((fence) => fence.tag === "check")).toBe(true);
    }
    expect([...collectGuarded(PAGES).pages].sort()).toEqual([EN_FILE, FR_FILE]);
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the camera-core error codes are bound to CameraErrorCodes and a changed code fails", () => {
    const codes = sourceCodes();
    expect(codes).toHaveLength(12);
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
      const fence = errorCodesFence(file);
      expect(fence?.code).toContain("from '@gwenjs/camera-core'");
      expect(fence?.code).toContain("satisfies typeof CameraErrorCodes");
      expect(codes.filter((code) => fence?.code.includes(`'${code}'`) !== true)).toEqual([]);
      const failures = failuresOf(
        mutated(file, "'CAMERA:EMPTY_PATH'", "'CAMERA:EMPTY_PATHS'"),
        file,
      );
      expect({ file, failed: failures.length > 0 }).toEqual({ file, failed: true });
    }
  });
});
