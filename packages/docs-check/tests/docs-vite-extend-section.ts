/** The "Extending Vite" section of the engine pages, for the two `docs-vite-extend*` tests. */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractFences, type Fence } from "../src/fences.js";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export function textOf(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

export interface EnginePage {
  readonly file: string;
  readonly heading: string;
  /** The link a module author follows. */
  readonly moduleLink: string;
}

export const EN_PAGE: EnginePage = {
  file: "docs/essentials/engine.md",
  heading: "## Extending Vite",
  moduleLink: "](/advanced/vite-config#from-a-module)",
};

export const FR_PAGE: EnginePage = {
  file: "docs/fr/essentials/engine.md",
  heading: "## Étendre Vite",
  moduleLink: "](/fr/advanced/vite-config#depuis-un-module)",
};

/** The text from the heading to the next heading of level two, or "" when it is missing. */
export function sectionOf(page: EnginePage): string {
  const text = textOf(page.file);
  const start = text.indexOf(`\n${page.heading}\n`);
  if (start < 0) return "";
  const rest = text.slice(start + page.heading.length + 2);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

/** The `defineConfig` fences of the section, in page order. */
export function configFences(page: EnginePage): Fence[] {
  return extractFences(sectionOf(page), page.file).filter((fence) =>
    fence.code.includes("defineConfig("),
  );
}
