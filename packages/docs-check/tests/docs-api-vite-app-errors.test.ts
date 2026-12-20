import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { checkFences } from "../src/snippets.js";

/** Page name -> guarded fences per language. */
const COUNTS = { vite: 6, app: 6, errors: 1 } as const;
const NAMES = Object.keys(COUNTS) as (keyof typeof COUNTS)[];
const FILES = NAMES.flatMap((name) => [`docs/api/${name}.md`, `docs/fr/api/${name}.md`]);
const PAGE_MARKER = /^\s*<!--\s*docs-check:\s*guarded\s*-->\s*$/;
const MAX_MARKER_LINE = 20;
const NAMED_IMPORT = /import\s*\{([^}]*)\}\s*from\s*['"]@gwenjs\/[^'"]+['"]/;

const DISK = guardedPagesOnDisk();
const found = collectGuarded(DISK);
const fencesOf = (file: string): Fence[] => found.fences.filter((fence) => fence.file === file);

function markdownOf(file: string): string {
  return DISK.find((page) => page.file === file)?.markdown ?? "";
}

/** The first named binding a fence imports from a `@gwenjs/*` package, or null. */
function firstBinding(fence: Fence): string | null {
  const list = NAMED_IMPORT.exec(fence.code)?.[1] ?? "";
  const first = list
    .split(",")
    .map((item) => item.trim().split(/\s+as\s+/)[0] ?? "")
    .find((item) => item.length > 0);
  return first === undefined ? null : first.replace(/^type\s+/, "");
}

describe("api vite app errors", () => {
  it("api vite app errors: each of the 6 pages holds the page marker", () => {
    for (const file of FILES) {
      const marked = markdownOf(file)
        .split(/\r?\n/)
        .map((text, index) => (PAGE_MARKER.test(text) ? index + 1 : 0))
        .filter((line) => line > 0);
      expect({ file, markers: marked.length }).toEqual({ file, markers: 1 });
      expect(marked.every((line) => line <= MAX_MARKER_LINE)).toBe(true);
    }
  });

  it("api vite app errors: 13 check fences per page, FR tags equal EN, no problem", () => {
    for (const name of NAMES) {
      for (const file of [`docs/api/${name}.md`, `docs/fr/api/${name}.md`]) {
        const tags = fencesOf(file).map((fence) => fence.tag);
        expect({ file, count: tags.length }).toEqual({ file, count: COUNTS[name] });
        expect({ file, allTagged: tags.every((tag) => tag === "check" || tag === "run") }).toEqual({
          file,
          allTagged: true,
        });
      }
      const en = fencesOf(`docs/api/${name}.md`).map((fence) => fence.tag);
      const fr = fencesOf(`docs/fr/api/${name}.md`).map((fence) => fence.tag);
      expect({ name, fr }).toEqual({ name, fr: en });
    }
    const total = NAMES.reduce((sum, name) => sum + COUNTS[name], 0);
    expect(total).toBe(13);
    expect(found.problems.filter((text) => FILES.some((file) => text.startsWith(file)))).toEqual(
      [],
    );
  });

  it("api vite app errors: the 26 guarded fences compile", () => {
    const fences = FILES.flatMap(fencesOf);
    expect(fences).toHaveLength(26);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });

  it("api vite app errors: a drift in a guarded fence fails on each page", () => {
    for (const file of FILES) {
      const target = fencesOf(file).find((fence) => firstBinding(fence) !== null);
      expect({ file, hasImport: target !== undefined }).toEqual({ file, hasImport: true });
      if (target === undefined) continue;
      const binding = firstBinding(target) ?? "";
      const drifted: Fence = {
        ...target,
        code: target.code.replace(new RegExp(`\\b${binding}\\b`, "g"), `${binding}Drift`),
      };
      const failures = checkFences([drifted]);
      expect({ file, failures: failures.map((failure) => failure.file) }).toEqual({
        file,
        failures: [file],
      });
      expect(failures[0]?.message).toContain("has no exported member");
    }
  });
});
