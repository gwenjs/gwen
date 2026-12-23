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
const DRIFTED_IMPORT = "import type { AutoImport, DeepPartials } from '@gwenjs/kit'";

const PAGES = guardedPagesOnDisk().filter((entry) => FILES.includes(entry.file));

function page(file: string): GuidePage {
  const found = PAGES.find((entry) => entry.file === file);
  if (found === undefined) throw new Error(`${file} is not on disk`);
  return found;
}

function fencesOf(pages: readonly GuidePage[], file: string): Fence[] {
  return collectGuarded(pages).fences.filter((fence) => fence.file === file);
}

function messagesOf(fence: Fence): string[] {
  return checkFences([fence]).map((failure) => failure.message);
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
function usageFence(
  file: string,
  pages: readonly GuidePage[] = PAGES,
  usage: string = USAGE_IMPORT,
): Fence | undefined {
  return fencesOf(pages, file).find((fence) => fence.code.includes(usage));
}

describe("guarded kit API pages, whole page", () => {
  it("the kit pages carry the page marker and guard 14 check fences each", () => {
    expect([...collectGuarded(PAGES).pages].sort()).toEqual([EN_FILE, FR_FILE]);
    for (const file of FILES) {
      const markers = page(file).markdown.match(/docs-check: guarded/g)?.length ?? 0;
      expect({ file, markers }).toEqual({ file, markers: 0 });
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

  for (const file of FILES) {
    it(`${file}: the kit usage fence compiles and a renamed import fails`, () => {
      const fence = usageFence(file);
      const drifted = usageFence(file, mutated(file, USAGE_IMPORT, DRIFTED_IMPORT), DRIFTED_IMPORT);
      if (fence === undefined || drifted === undefined) {
        throw new Error(`no usage fence in ${file}`);
      }
      expect(fence.tag).toBe("check");
      expect(messagesOf(fence)).toEqual([]);
      expect(messagesOf(drifted)).toEqual([
        expect.stringContaining("no exported member named 'DeepPartials'"),
      ]);
    });
  }
});
