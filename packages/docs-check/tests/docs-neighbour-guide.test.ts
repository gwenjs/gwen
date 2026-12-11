import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFence, checkFences } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/kit/leaving-core.md";
const FR = "docs/fr/kit/leaving-core.md";
const SECTIONS = ["why", "replacements", "editor-types", "manifest", "conformance", "tests"];
const CONFIG = "docs/.vitepress/config.ts";
const TABLE = "packages/vite/src/pipeline/engine-entries.ts";
const MIGRATIONS: readonly { file: string; link: string }[] = [
  { file: "docs/api/core.md", link: "](/kit/leaving-core)" },
  { file: "docs/api/schema.md", link: "](/kit/leaving-core)" },
  { file: "docs/fr/api/core.md", link: "](/fr/kit/leaving-core)" },
  { file: "docs/fr/api/schema.md", link: "](/fr/kit/leaving-core)" },
];

function read(file: string): string {
  expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
  return readFileSync(path.join(root, file), "utf8");
}

/** The ids of the `## Title {#id}` headings of a page, in order. */
function sectionIds(markdown: string): string[] {
  return [...markdown.matchAll(/^## .*\{#([a-z0-9-]+)\}\s*$/gm)].map((match) => match[1] ?? "");
}

/** The text of the `## Migration` section: from its heading to the next `## ` heading. */
function migrationOf(markdown: string): string {
  const start = markdown.indexOf("\n## Migration\n");
  expect(start, "the page has a ## Migration section").toBeGreaterThanOrEqual(0);
  const rest = markdown.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("leaving-core guide", () => {
  it("guide pages exist with the same sections", () => {
    expect(sectionIds(read(EN))).toEqual(SECTIONS);
    expect(sectionIds(read(FR))).toEqual(SECTIONS);
  });

  it("sidebars and the four Migration sections link the guide", () => {
    const config = read(CONFIG);
    expect(config.includes("link: '/kit/leaving-core'"), "the EN kit sidebar lists the guide").toBe(
      true,
    );
    expect(
      config.includes("link: '/fr/kit/leaving-core'"),
      "the FR kit sidebar lists the guide",
    ).toBe(true);
    for (const { file, link } of MIGRATIONS) {
      expect(migrationOf(read(file)).includes(link), `${file} ## Migration links the guide`).toBe(
        true,
      );
    }
  });

  it("fences compile, use table entries, an internal entry fails", () => {
    const ids = [...read(TABLE).matchAll(/id:\s*"(#gwen\/[^"]+)"/g)].map((match) => match[1]);
    expect(ids.length, "the entry table has rows").toBeGreaterThan(0);
    const imported: string[] = [];
    for (const file of [EN, FR]) {
      const fences = extractFences(read(file), file);
      expect(checkFences(fences)).toEqual([]);
      for (const fence of fences) {
        for (const match of fence.code.matchAll(/from\s+["'](#gwen\/[^"']*)["']/g)) {
          imported.push(match[1] ?? "");
        }
      }
    }
    expect(imported.length, "a fence of the guides imports an engine entry").toBeGreaterThan(0);
    for (const id of imported) expect(ids, `${id} is a row of the entry table`).toContain(id);

    const internal = checkFence({
      file: "internal.md",
      line: 1,
      language: "ts",
      tag: "check",
      code: 'import { defineSystem } from "#gwen/internal";\nexport const x = defineSystem;',
    });
    expect(internal?.message).toContain("#gwen/internal");
  });
});
