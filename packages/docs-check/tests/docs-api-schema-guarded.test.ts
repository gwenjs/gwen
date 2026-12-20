import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/schema.md";
const FR_FILE = "docs/fr/api/schema.md";
const FILES = [EN_FILE, FR_FILE];
const FENCES_PER_PAGE = 11;

/** The types whose signature fence imports its name from the package and states its shape. */
const SIGNATURES = [
  "GwenHookHandler",
  "DeepPartial",
  "GwenServiceKey",
  "GwenEngineServices",
  "AssetKind",
  "AssetRef",
  "AssetValueMap",
  "AssetValue",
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

/** The names a fence imports from `source`, as written before any `as`. */
function importedFrom(code: string, source: string): string[] {
  return [...code.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)]
    .filter((match) => match[2] === source)
    .flatMap((match) =>
      (match[1] ?? "").split(",").map((name) =>
        (
          name
            .trim()
            .replace(/^type\s+/, "")
            .split(/\s+as\s+/)[0] ?? ""
        ).trim(),
      ),
    );
}

describe("guarded schema API pages", () => {
  it("the schema pages carry the page marker, guard 11 fences each and hold equal tags", () => {
    const found = collectGuarded(PAGES);
    expect([...found.pages].sort()).toEqual([EN_FILE, FR_FILE]);
    expect(found.problems).toEqual([]);
    const tags = (file: string): (Fence["tag"] | undefined)[] =>
      fencesOf(PAGES, file).map((fence) => fence.tag);
    for (const file of FILES) {
      expect(page(file).markdown).toMatch(/^<!-- docs-check: guarded -->$/m);
      expect({ file, fences: fencesOf(PAGES, file).length }).toEqual({
        file,
        fences: FENCES_PER_PAGE,
      });
      expect(tags(file).every((tag) => tag === "check" || tag === "run")).toBe(true);
    }
    expect(tags(FR_FILE)).toEqual(tags(EN_FILE));
  });

  it("the guarded schema fences compile", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
    }
  });

  it("the schema signature fences import from the package and hold no declare", () => {
    for (const file of FILES) {
      const fences = fencesOf(PAGES, file);
      expect(fences).toHaveLength(FENCES_PER_PAGE);
      for (const name of SIGNATURES) {
        const own = fences.filter((fence) =>
          new RegExp(`^(?:type|interface) ${name}\\b`, "m").test(fence.code),
        );
        expect({ file, name, fences: own.length }).toEqual({ file, name, fences: 1 });
        const code = own[0]?.code ?? "";
        expect({
          file,
          name,
          imported: importedFrom(code, "@gwenjs/schema").includes(name),
        }).toEqual({
          file,
          name,
          imported: true,
        });
        // only a `declare module` augmentation may declare
        expect({ file, name, declares: /\bdeclare\s+(?!module\b)/.test(code) }).toEqual({
          file,
          name,
          declares: false,
        });
        // the engine holds more services: compare the whole stated shape, minus the merged keys
        if (name === "GwenEngineServices") {
          expect({
            file,
            whole: /Equal<Omit<Engine,[^\n]*>, GwenEngineServices>/.test(code),
          }).toEqual({
            file,
            whole: true,
          });
          expect({ file, subset: /\bPick</.test(code) }).toEqual({ file, subset: false });
        }
        // an identity check, asserted true: `satisfies` and mutual assignability miss a drift
        expect({ file, name, identity: /\btype Equal</.test(code) }).toEqual({
          file,
          name,
          identity: true,
        });
        expect({ file, name, asserted: /:\s*Equal<[^\n]*>\s*=\s*true\b/.test(code) }).toEqual({
          file,
          name,
          asserted: true,
        });
        expect({ file, name, satisfies: /\bsatisfies\b/.test(code) }).toEqual({
          file,
          name,
          satisfies: false,
        });
      }
    }
  });

  it("a guarded schema fence that drifts from the engine fails the check", () => {
    const drifts = [
      // a member of a union
      { from: '"image" | "audio" | "json"', to: '"image" | "audio" | "jsn"' },
      // a key of the engine services
      { from: "'transform:2d': TransformReader2D", to: "'transform:2dx': TransformReader2D" },
      // the type of a member
      { from: "readonly kind: K;", to: "readonly kind: string;" },
      // a key dropped from the engine services, first and last of the listed keys
      { from: "  logger: IGwenLogger\n", to: "" },
      { from: "  introspection: GwenIntrospection\n}", to: "}" },
      // a key dropped from the asset value map
      { from: "  json: unknown;\n}", to: "}" },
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
