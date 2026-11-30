import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  { file: "docs/api/errors.md", silent: "No function in `@gwenjs/vite` sends this code" },
  { file: "docs/fr/api/errors.md", silent: "Aucune fonction de `@gwenjs/vite` n'envoie ce code" },
] as const;

/** The section of one code: from its anchor to the next `### ` heading. */
function sectionOf(page: string, anchor: string): string {
  const start = page.indexOf(`{#${anchor}}`);
  expect(start, `anchor ${anchor}`).toBeGreaterThanOrEqual(0);
  const end = page.indexOf("\n### ", start);
  return page.slice(start, end === -1 ? undefined : end);
}

describe("the reload codes the dev server sends", () => {
  it.each(PAGES)("$file names the sender of each server code", ({ file, silent }) => {
    const page = readFileSync(path.join(repoRoot, file), "utf8");
    for (const [anchor, sender] of [
      ["vite-hmr-file-list-changed", "packages/vite/src/hmr/server.ts"],
      ["vite-hmr-scene-set-changed", "packages/vite/src/index.ts"],
      ["vite-hmr-module-changed", "packages/vite/src/hmr/server.ts"],
      ["vite-hmr-config-changed", "packages/vite/src/index.ts"],
    ] as const) {
      const section = sectionOf(page, anchor);
      expect(section, anchor).toContain(sender);
      expect(section, anchor).not.toContain(silent);
    }
  });
});

const WASM_PAGES = [
  { file: "docs/api/errors.md", reserved: "No current code path sends it" },
  { file: "docs/fr/api/errors.md", reserved: "Aucun chemin de code actuel ne l'envoie" },
] as const;

describe("the WASM reload code", () => {
  it.each(WASM_PAGES)("$file names the sender and the node_modules limit", ({ file, reserved }) => {
    const page = readFileSync(path.join(repoRoot, file), "utf8");
    const section = sectionOf(page, "vite-hmr-wasm-rebuilt");
    expect(section).toContain("packages/vite/src/hmr/wasm.ts");
    expect(section).toContain("node_modules");
    expect(section).not.toContain(reserved);
  });
});
