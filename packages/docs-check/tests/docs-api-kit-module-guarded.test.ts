import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/kit.md";
const FR_FILE = "docs/fr/api/kit.md";
const FILES = [EN_FILE, FR_FILE];
const MARKERS_PER_PAGE = 5;
const FENCES_PER_PAGE = 13;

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

const INVENTED_FR = [
  "registerModule",
  "registerPlugin",
  "app:config",
  "app:resolved",
  "module:register",
  "plugin:setup",
  "imports?:",
];

/** The module part of the FR page: from its heading to the end of the page. */
function frModulePart(): string {
  const markdown = page(FR_FILE).markdown;
  const start = markdown.indexOf("## Définition de modules");
  expect(start).toBeGreaterThan(-1);
  return markdown.slice(start);
}

describe("guarded kit API pages", () => {
  it("the kit pages guard five sections with every fence tagged", () => {
    for (const file of FILES) {
      const markers = page(file).markdown.match(/<!-- docs-check: guarded-section -->/g);
      expect({ file, markers: markers?.length ?? 0 }).toEqual({ file, markers: MARKERS_PER_PAGE });
      const fences = fencesOf(PAGES, file);
      expect(fences).toHaveLength(FENCES_PER_PAGE);
      expect({ file, tags: fences.map((fence) => fence.tag) }).toEqual({
        file,
        tags: Array.from({ length: FENCES_PER_PAGE }, () => "check"),
      });
    }
    expect([...collectGuarded(PAGES).pages].sort()).toEqual([EN_FILE, FR_FILE]);
  });

  it("the guarded kit fences of five sections compile and a drift in one fails", () => {
    const drifts = [
      // an import name
      {
        from: "import { useLogger } from '@gwenjs/kit'",
        to: "import { useLoggers } from '@gwenjs/kit'",
      },
      // a method of the logger
      { from: "log.info('ready')", to: "log.inform('ready')" },
      // the argument list of a call
      {
        from: 'featureDisabled("AUDIO", "audioTimeScale", "followTimeScale")',
        to: 'featureDisabled("AUDIO", "audioTimeScale")',
      },
      // the define of a feature a module owns
      {
        from: 'flag: "__GWEN_AUDIO_TIMESCALE__"',
        to: 'flag: "AUDIO_TIMESCALE"',
      },
      // `off` takes only `true`
      { from: "{ off: true }", to: "{ off: false }" },
      // a type name imported from the plugin entry
      { from: "  GwenPluginFactory,\n", to: "  GwenPluginFactorys,\n" },
      // a type name imported from the schema
      {
        from: "import type { GwenExtensionApi } from '@gwenjs/schema'",
        to: "import type { GwenExtensionApis } from '@gwenjs/schema'",
      },
      // a key of the module meta renamed
      { from: "configKey?: string", to: "configKeys?: string" },
      // a key of the module meta made required
      { from: "configKey?: string", to: "configKey: string" },
      // an auto-import key renamed
      { from: "as?: string", to: "alias?: string" },
      // the type of the defaults narrowed
      { from: "defaults?: DeepPartial<Options>", to: "defaults?: Partial<Options>" },
      // the return type of `defineGwenModule`
      { from: "): GwenModuleFactory<Options>", to: "): GwenModule<Options>" },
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

  it("the kit EN and FR tag sequences are equal for five sections and each marker has its twin", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      const markers = page(file).markdown.match(/<!-- docs-check: guarded-section -->/g);
      expect({ file, markers: markers?.length ?? 0 }).toEqual({ file, markers: MARKERS_PER_PAGE });
    }
    const tags = (file: string): (Fence["tag"] | undefined)[] =>
      fencesOf(PAGES, file).map((fence) => fence.tag);
    expect(tags(EN_FILE).every((tag) => tag === "check" || tag === "run")).toBe(true);
    expect(tags(FR_FILE)).toEqual(tags(EN_FILE));
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the FR module section has no invented kit API", () => {
    const section = frModulePart();
    expect(section).toContain("defineGwenModule");
    const found = INVENTED_FR.filter((word) => section.includes(word));
    expect(found).toEqual([]);
  });
});
