import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/kit.md";
const FR_FILE = "docs/fr/api/kit.md";
const FILES = [EN_FILE, FR_FILE];
const FENCES_PER_PAGE = 14;
const USAGE_IMPORT = "import type { AutoImport, DeepPartial } from '@gwenjs/kit'";

const PAGES = guardedPagesOnDisk().filter((entry) => FILES.includes(entry.file));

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
  expect({ file, occurrences: target.markdown.split(from).length - 1 }).toEqual({
    file,
    occurrences: 1,
  });
  return PAGES.map((entry) =>
    entry.file === file ? { file, markdown: target.markdown.replace(from, to) } : entry,
  );
}

/** The guarded fence of `file` that holds the usage import, if any. */
function usageFence(file: string): Fence | undefined {
  return fencesOf(PAGES, file).find((fence) => fence.code.includes(USAGE_IMPORT));
}

describe("guarded kit API pages, whole page", () => {
  it("the kit pages carry the page marker and guard 14 check fences each", () => {
    expect([...collectGuarded(PAGES).pages].sort()).toEqual([EN_FILE, FR_FILE]);
    for (const file of FILES) {
      const lines = page(file).markdown.split(/\r?\n/);
      expect({ file, line5: lines[4] }).toEqual({ file, line5: "<!-- docs-check: guarded -->" });
      const fences = fencesOf(PAGES, file);
      expect({ file, count: fences.length }).toEqual({ file, count: FENCES_PER_PAGE });
      expect({ file, tags: fences.map((fence) => fence.tag) }).toEqual({
        file,
        tags: Array.from({ length: FENCES_PER_PAGE }, () => "check"),
      });
    }
  });

  it("the FR kit page holds the EN usage fence with the same tag sequence", () => {
    const en = usageFence(EN_FILE);
    const fr = usageFence(FR_FILE);
    expect({ file: EN_FILE, found: en !== undefined }).toEqual({ file: EN_FILE, found: true });
    expect({ file: FR_FILE, found: fr !== undefined }).toEqual({ file: FR_FILE, found: true });
    expect(fr?.code).toEqual(en?.code);
    expect(fr?.tag).toBe("check");
    const tags = (file: string): (Fence["tag"] | undefined)[] =>
      fencesOf(PAGES, file).map((fence) => fence.tag);
    expect(tags(FR_FILE)).toEqual(tags(EN_FILE));
    // the usage fence is the first guarded fence of both pages
    for (const file of FILES) {
      const first = fencesOf(PAGES, file)[0];
      expect({ file, first: first?.code.includes(USAGE_IMPORT) }).toEqual({ file, first: true });
    }
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the kit usage fence compiles and a renamed import fails on both pages", () => {
    for (const file of FILES) {
      expect(usageFence(file)?.tag).toBe("check");
      expect(failuresOf(PAGES, file)).toEqual([]);
      const drifted = mutated(
        file,
        USAGE_IMPORT,
        "import type { AutoImport, DeepPartials } from '@gwenjs/kit'",
      );
      const failures = failuresOf(drifted, file);
      expect({ file, failed: failures.length > 0 }).toEqual({ file, failed: true });
    }
  });
});
