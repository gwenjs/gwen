import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/physics3d-fracture.md";
const FR_FILE = "docs/fr/api/physics3d-fracture.md";
const FILES = [EN_FILE, FR_FILE];
const FENCES_PER_PAGE = 10;
const PACKAGE = "@gwenjs/physics3d-fracture";
const PAGE_MARKER = /^<!--\s*docs-check:\s*guarded\s*-->$/;

/** The signature and type fences: the name they import and the constant that asserts its identity. */
const SIGNATURES = [
  { name: "initFracture", assert: "initFracture" },
  { name: "initSync", assert: "initSync" },
  { name: "voronoi_fracture", assert: "voronoi_fracture" },
  { name: "InitInput", assert: "initInput" },
  { name: "SyncInitInput", assert: "syncInitInput" },
  { name: "InitOutput", assert: "initOutput" },
];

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

describe("api physics3d-fracture guarded page", () => {
  it("api physics3d-fracture: each page holds the page marker and no guard problem", () => {
    const found = collectGuarded(PAGES);
    expect([...found.pages].sort()).toEqual([EN_FILE, FR_FILE]);
    expect(found.problems).toEqual([]);
    for (const file of FILES) {
      const head = page(file).markdown.split(/\r?\n/).slice(0, 20);
      expect({ file, marker: head.some((text) => PAGE_MARKER.test(text)) }).toEqual({
        file,
        marker: true,
      });
    }
  });

  it("api physics3d-fracture: each page holds 10 ts fences, all check, FR tags equal EN", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(PAGES, file).map((fence) => fence.tag);
    for (const file of FILES) {
      expect({ file, fences: tags(file).length }).toEqual({ file, fences: FENCES_PER_PAGE });
      expect({ file, notCheck: tags(file).filter((tag) => tag !== "check") }).toEqual({
        file,
        notCheck: [],
      });
    }
    expect(tags(FR_FILE)).toEqual(tags(EN_FILE));
  });

  it("api physics3d-fracture: the 20 guarded fences compile with no problem", () => {
    const fences = FILES.flatMap((file) => fencesOf(PAGES, file));
    expect(fences).toHaveLength(FENCES_PER_PAGE * 2);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });

  it("api physics3d-fracture: a default import of the package root fails the page compile", () => {
    const named = `import { initFracture, voronoi_fracture } from '${PACKAGE}'`;
    const defaulted = `import initFracture, { voronoi_fracture } from '${PACKAGE}'`;
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
      const failures = failuresOf(mutated(file, named, defaulted), file);
      expect({ file, failed: failures.length > 0 }).toEqual({ file, failed: true });
    }
  });

  it("api physics3d-fracture: signature fences assert Equal and a wrong InitOutput fails", () => {
    for (const file of FILES) {
      const fences = fencesOf(PAGES, file);
      expect(fences).toHaveLength(FENCES_PER_PAGE);
      for (const { name, assert } of SIGNATURES) {
        const own = fences.filter((fence) =>
          new RegExp(`^export const ${assert}: Equal<[^\\n]*>\\s*=\\s*true\\b`, "m").test(
            fence.code,
          ),
        );
        expect({ file, name, fences: own.length }).toEqual({ file, name, fences: 1 });
        const code = own[0]?.code ?? "";
        expect({ file, name, imported: importedFrom(code, PACKAGE).includes(name) }).toEqual({
          file,
          name,
          imported: true,
        });
        expect({ file, name, declares: /\bdeclare\b/.test(code) }).toEqual({
          file,
          name,
          declares: false,
        });
        expect({ file, name, identity: /\btype Equal</.test(code) }).toEqual({
          file,
          name,
          identity: true,
        });
      }
      const output =
        fences.find((fence) => /^export const initOutput: Equal</m.test(fence.code))?.code ?? "";
      expect({
        file,
        voronoi: /readonly voronoi_fracture: \((?:[a-j]: number(?:, )?){10}\) => void/.test(output),
      }).toEqual({ file, voronoi: true });
      expect({ file, wbindgen: new Set(output.match(/__wbindgen_\w+/g)).size }).toEqual({
        file,
        wbindgen: 3,
      });
      const init =
        fences.find((fence) => /^export const initFracture: Equal</m.test(fence.code))?.code ?? "";
      expect({
        file,
        objectForm: init.includes("{ module_or_path: InitInput | Promise<InitInput> }"),
      }).toEqual({ file, objectForm: true });
      expect(failuresOf(PAGES, file)).toEqual([]);
      const wrong = failuresOf(mutated(file, "j: number) => void", "j: number) => number"), file);
      expect({ file, failed: wrong.length > 0 }).toEqual({ file, failed: true });
    }
  });

  it("api physics3d-fracture: initSync example passes bytes as a module object", () => {
    for (const file of FILES) {
      const fences = fencesOf(PAGES, file);
      expect(fences).toHaveLength(FENCES_PER_PAGE);
      expect({ file, arraybuffer: page(file).markdown.includes("?arraybuffer") }).toEqual({
        file,
        arraybuffer: false,
      });
      const own = fences.filter((fence) => fence.code.includes("initSync({ module: bytes })"));
      expect({ file, fences: own.length }).toEqual({ file, fences: 1 });
      const code = own[0]?.code ?? "";
      expect({ file, loaded: /const bytes = await [^\n]*\.arrayBuffer\(\)/.test(code) }).toEqual({
        file,
        loaded: true,
      });
      expect({ file, wasmImport: code.includes(`${PACKAGE}/wasm`) }).toEqual({
        file,
        wasmImport: false,
      });
    }
  });

  it("api physics3d-fracture: integration fence defines its components with defineComponent", () => {
    for (const file of FILES) {
      const fences = fencesOf(PAGES, file);
      expect(fences).toHaveLength(FENCES_PER_PAGE);
      const own = fences.filter((fence) => fence.code.includes("defineSystem("));
      expect({ file, fences: own.length }).toEqual({ file, fences: 1 });
      const code = own[0]?.code ?? "";
      expect({
        file,
        imported: importedFrom(code, "@gwenjs/core").includes("defineComponent"),
      }).toEqual({ file, imported: true });
      const queried = [...code.matchAll(/useQuery\(\[([^\]]*)\]\)/g)].flatMap((match) =>
        (match[1] ?? "").split(",").map((name) => name.trim()),
      );
      expect({ file, queried: queried.length > 0 }).toEqual({ file, queried: true });
      for (const name of queried) {
        expect({
          file,
          name,
          defined: new RegExp(`const ${name} = defineComponent\\(`).test(code),
        }).toEqual({ file, name, defined: true });
        // a column is read from the chunk, never from the component object
        expect({ file, name, staticRead: new RegExp(`\\b${name}\\.\\w+\\[`).test(code) }).toEqual({
          file,
          name,
          staticRead: false,
        });
      }
      expect({ file, chunkRead: /chunk\.get\(/.test(code) }).toEqual({ file, chunkRead: true });
      // `engine` is used or dropped, never left declared and unread
      const engineUses = code.match(/\bengine\b/g)?.length ?? 0;
      expect({ file, unusedEngine: engineUses === 1 }).toEqual({ file, unusedEngine: false });
    }
  });
});
