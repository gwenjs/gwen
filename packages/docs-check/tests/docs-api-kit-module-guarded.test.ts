import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/kit.md";
const FR_FILE = "docs/fr/api/kit.md";
const FILES = [EN_FILE, FR_FILE];
const FENCES_PER_PAGE = 14;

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

/** The one fence of `file` that the drift changes. */
function driftedFence(file: string, from: string, to: string): Fence {
  const before = fencesOf(PAGES, file);
  const changed = fencesOf(mutated(file, from, to), file).filter(
    (fence, index) => fence.code !== before[index]?.code,
  );
  expect(changed).toHaveLength(1);
  const [fence] = changed;
  if (fence === undefined) throw new Error(`no fence of ${file} changed`);
  return fence;
}

/** Each drift changes one fence; `text` is what its one compile failure says. */
const DRIFTS = [
  // an import name
  {
    name: "a renamed import of the kit",
    from: "import { useLogger } from '@gwenjs/kit'",
    to: "import { useLoggers } from '@gwenjs/kit'",
    text: "no exported member named 'useLoggers'",
  },
  // a method of the logger
  {
    name: "a renamed logger method",
    from: "log.info('ready')",
    to: "log.inform('ready')",
    text: "Property 'inform' does not exist",
  },
  // the argument list of a call
  {
    name: "a missing call argument",
    from: 'featureDisabled("AUDIO", "audioTimeScale", "followTimeScale")',
    to: 'featureDisabled("AUDIO", "audioTimeScale")',
    text: "Expected 3 arguments, but got 2",
  },
  // the define of a feature a module owns
  {
    name: "a flag without the __GWEN_ prefix",
    from: 'flag: "__GWEN_AUDIO_TIMESCALE__"',
    to: 'flag: "AUDIO_TIMESCALE"',
    text: "`__GWEN_${string}__`",
  },
  // `off` takes only `true`
  {
    name: "`off` set to false",
    from: "{ off: true }",
    to: "{ off: false }",
    text: "Type 'false' is not assignable to type 'true'",
  },
  // a type name imported from the plugin entry
  {
    name: "a renamed type of the plugin entry",
    from: "  GwenPluginFactory,\n",
    to: "  GwenPluginFactorys,\n",
    text: "no exported member named 'GwenPluginFactorys'",
  },
  // a type name imported from the schema
  {
    name: "a renamed type of the schema",
    from: "import type { GwenExtensionApi } from '@gwenjs/schema'",
    to: "import type { GwenExtensionApis } from '@gwenjs/schema'",
    text: "no exported member named 'GwenExtensionApis'",
  },
  // a key of the module meta renamed
  {
    name: "a renamed key of the module meta",
    from: "configKey?: string",
    to: "configKeys?: string",
    text: "Type 'true' is not assignable to type 'false'",
  },
  // a key of the module meta made required
  {
    name: "a required key of the module meta",
    from: "configKey?: string",
    to: "configKey: string",
    text: "Type 'true' is not assignable to type 'false'",
  },
  // an auto-import key renamed
  {
    name: "a renamed auto-import key",
    from: "as?: string",
    to: "alias?: string",
    text: "Type 'true' is not assignable to type 'false'",
  },
  // the type of the defaults narrowed
  {
    name: "a narrowed type of the defaults",
    from: "defaults?: DeepPartial<Options>",
    to: "defaults?: Partial<Options>",
    text: "Type 'true' is not assignable to type 'false'",
  },
  // the return type of `defineGwenModule`
  {
    name: "another return type of defineGwenModule",
    from: "): GwenModuleFactory<Options, Brings>",
    to: "): GwenModule<Options>",
    text: "Cannot find name 'GwenModule'",
  },
];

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
      const markers = page(file).markdown.match(/docs-check: guarded/g)?.length ?? 0;
      expect({ file, markers }).toEqual({ file, markers: 0 });
      const fences = fencesOf(PAGES, file);
      expect(fences).toHaveLength(FENCES_PER_PAGE);
      expect({ file, tags: fences.map((fence) => fence.tag) }).toEqual({
        file,
        tags: Array.from({ length: FENCES_PER_PAGE }, () => "check"),
      });
    }
    expect([...collectGuarded(PAGES).pages].sort()).toEqual([EN_FILE, FR_FILE]);
  });

  for (const file of FILES) {
    it(`${file}: the ${FENCES_PER_PAGE} guarded fences compile with no drift`, () => {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
    });

    for (const drift of DRIFTS) {
      it(`${file}: ${drift.name} fails the compile`, () => {
        const fence = driftedFence(file, drift.from, drift.to);
        const failures = checkFences([fence]).map((failure) => failure.message);
        expect(failures).toEqual([expect.stringContaining(drift.text)]);
      });
    }
  }

  it("the kit EN and FR tag sequences are equal for five sections and each marker has its twin", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      const markers = page(file).markdown.match(/docs-check: guarded/g)?.length ?? 0;
      expect({ file, markers }).toEqual({ file, markers: 0 });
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
