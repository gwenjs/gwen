/** The "Save and load" page: where the sidebar puts it, and what it must say. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGES = [
  { file: "docs/essentials/save-and-load.md", words: ["world", "entities"] },
  { file: "docs/fr/essentials/save-and-load.md", words: ["monde", "entités"] },
];

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
const textOf = (file: string): string => {
  const full = path.join(repoRoot, file);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
};

describe("save and load page", () => {
  it("sidebar", () => {
    const lines = textOf("docs/.vitepress/config.ts").split("\n");
    for (const prefix of ["", "/fr"]) {
      const shared = lines.findIndex((line) =>
        line.includes(`link: '${prefix}/essentials/shared-state'`),
      );
      expect(shared).toBeGreaterThanOrEqual(0);
      expect(lines[shared + 1]).toContain(`link: '${prefix}/essentials/save-and-load'`);
    }
    for (const { file, words } of PAGES) {
      const page = textOf(file);
      const code = extractFences(page, file)
        .filter((fence) => fence.tag === "check")
        .map((fence) => fence.code)
        .join("\n");
      const calls = ["useSave(", ".write()", ".exists()", ".clear()", "indexedDbStorage()"];
      for (const call of [...calls, 'from "@gwenjs/renderer-core"']) {
        expect([file, call, code.includes(call)]).toEqual([file, call, true]);
      }
      for (const word of ["`saveStorage`", ...words]) {
        expect([file, word, page.includes(word)]).toEqual([file, word, true]);
      }
      // No save is made by itself.
      expect([file, /automati/i.test(page)]).toEqual([file, false]);
    }
  });

  it("load a game", () => {
    const added = ["A field added since the save", "Un champ ajouté depuis la sauvegarde"];
    const gone = ["comes later", "written as `null`", "plus tard", "écrits `null`"];
    for (const [at, { file }] of PAGES.entries()) {
      const page = textOf(file);
      const words = [".load()", "`migrate`", "`empty`", "`corrupt`", "`newer`", added[at] ?? ""];
      for (const word of [...words, ...gone]) {
        expect([file, word, page.includes(word)]).toEqual([file, word, !gone.includes(word)]);
      }
    }
  });

  it("browser needs no setup", () => {
    const pages = [
      {
        file: "docs/essentials/save-and-load.md",
        words: ["nothing to set up", "two slot names", "`indexedDB`"],
        gone: "Without it, each method rejects",
      },
      {
        file: "docs/fr/essentials/save-and-load.md",
        words: ["rien à configurer", "deux noms d'emplacement", "`indexedDB`"],
        gone: "Sans lui, chaque méthode rejette",
      },
    ];
    for (const { file, words, gone } of pages) {
      const page = textOf(file);
      for (const word of [...words, gone]) {
        expect([file, word, page.includes(word)]).toEqual([file, word, word !== gone]);
      }
    }
    for (const file of ["docs/api/renderer-core.md", "docs/fr/api/renderer-core.md"]) {
      expect([file, textOf(file).includes("`useSave`")]).toEqual([file, true]);
    }
  });

  it("useSave names what it throws in @throws tags", () => {
    const source = textOf("packages/core/src/scene/store/save.ts");
    const at = source.indexOf("export function useSave(");
    const doc = source.slice(source.lastIndexOf("/**", at), at).replace(/\n\s*\*/g, "");
    expect(doc).toMatch(
      /@throws \{GwenContextError\} `CORE:OUTSIDE_ENGINE_CONTEXT`[^@]*`CORE:OUTSIDE_SCENE_CONTEXT`/,
    );
    expect(doc).toMatch(/@throws \{GwenError\} `CORE:INVALID_CONFIG`/);
  });
});
