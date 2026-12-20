import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/renderer-core.md";
const FR_FILE = "docs/fr/api/renderer-core.md";
const FILES = [EN_FILE, FR_FILE];
const SECTION_MARKER = "<!-- docs-check: guarded-section -->";
const PAGE_MARKER = "<!-- docs-check: guarded -->";
const FENCES_PER_PAGE = 29;
/** Names that left the pages with `screenToRay` and `screenToWorld`: they are not exported. */
const DROPPED = [
  "screenToWorld",
  "screenToRay",
  "ScreenToWorldPerspectiveError",
  "#screentoray",
  "## Screen utilities",
  "## Utilitaires écran",
  "| `UNAVAILABLE_CAMERA` |",
  "| `SCREEN_TO_WORLD_PERSPECTIVE` |",
];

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

/** The trimmed lines of `file` equal to `marker`, as 1-based line numbers. */
function markerLines(file: string, marker: string): number[] {
  return page(file)
    .markdown.split("\n")
    .flatMap((text, index) => (text.trim() === marker ? [index + 1] : []));
}

/** Drifts that must fail the check on both pages: each edits the guarded fence of one name. */
const DRIFTS: { name: string; from: string; to: string }[] = [
  // intro: the import of the version constant
  {
    name: "intro",
    from: "import { RENDERER_CONTRACT_VERSION } from '@gwenjs/schema'",
    to: "import { RENDERER_CONTRACT_VERSIONS } from '@gwenjs/schema'",
  },
  // constant: the value
  {
    name: "RENDERER_CONTRACT_VERSION",
    from: "export declare const RENDERER_CONTRACT_VERSION: 2",
    to: "export declare const RENDERER_CONTRACT_VERSION: 3",
  },
  // RendererService: a member type, then an optional member
  {
    name: "RendererService contractVersion",
    from: "readonly contractVersion: number",
    to: "readonly contractVersion: string",
  },
  { name: "RendererService kind", from: "readonly kind?: RendererKind", to: "" },
  // LayerDef: an optional member removed
  { name: "LayerDef scope", from: "scope?: 'viewport' | 'global'", to: "" },
  // RendererKind: a union member
  {
    name: "RendererKind",
    from: "type RendererKind = 'layers' | 'surface'",
    to: "type RendererKind = 'layers'",
  },
  // RenderView: a union member
  {
    name: "RenderView eye",
    from: "eye: 'left' | 'right' | 'none'",
    to: "eye: 'left' | 'right'",
  },
  // writeCameraViews: the return type
  { name: "writeCameraViews", from: "out: RenderView[]): number", to: "out: RenderView[]): void" },
  // Stats: a member read
  {
    name: "Stats",
    from: "const totalDrawCalls: number = stats.totalDrawCalls",
    to: "const totalDrawCalls: number = stats.totalDraws",
  },
];

describe("guarded renderer-core pages", () => {
  it("the renderer-core pages carry one page marker and no section marker", () => {
    for (const file of FILES) {
      expect({
        file,
        page: markerLines(file, PAGE_MARKER).length,
        section: markerLines(file, SECTION_MARKER).length,
      }).toEqual({ file, page: 1, section: 0 });
    }
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the renderer-core pages hold 29 check fences with equal EN and FR sequences", () => {
    const tags = (file: string): (Fence["tag"] | undefined)[] =>
      fencesOf(PAGES, file).map((fence) => fence.tag);
    for (const file of FILES) {
      expect({ file, tags: tags(file) }).toEqual({
        file,
        tags: Array.from({ length: FENCES_PER_PAGE }, () => "check"),
      });
      const untagged = extractFences(page(file).markdown, file).filter(
        (fence) => fence.language === "ts" && fence.tag === null,
      );
      expect({ file, untagged: untagged.length }).toEqual({ file, untagged: 0 });
    }
    expect(tags(FR_FILE)).toEqual(tags(EN_FILE));
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the 29 guarded renderer-core fences compile", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
    }
  });

  it("the renderer-core pages no longer document screenToWorld or screenToRay", () => {
    for (const file of FILES) {
      const markdown = page(file).markdown;
      const present = DROPPED.filter((name) => markdown.includes(name));
      expect({ file, present }).toEqual({ file, present: [] });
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

  it("a drift in the intro, constants, interfaces or stats fences fails the check", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
      for (const drift of DRIFTS) {
        const failures = failuresOf(mutated(file, drift.from, drift.to), file);
        expect({ file, drift: drift.name, failed: failures.length > 0 }).toEqual({
          file,
          drift: drift.name,
          failed: true,
        });
      }
    }
  });
});
