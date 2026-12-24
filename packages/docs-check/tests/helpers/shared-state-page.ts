/** The `## Scopes` section of the shared state page, EN and FR, and its `await` example. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractFences, type Fence } from "../../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

export const PAGES = {
  en: { file: "docs/essentials/shared-state.md", heading: "## Scopes" },
  fr: { file: "docs/fr/essentials/shared-state.md", heading: "## Portées" },
} as const;

export type Lang = keyof typeof PAGES;

/** The text under the scopes heading, up to the next `##`. Empty when absent. */
export function scopesSection(lang: Lang): string {
  const { file, heading } = PAGES[lang];
  const lines = readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start < 0) return "";
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

/** The `ts check` fences of the section that show `withAsyncContext`. */
export function awaitExamples(lang: Lang): Fence[] {
  return extractFences(scopesSection(lang), PAGES[lang].file).filter(
    (fence) => fence.tag === "check" && fence.code.includes("withAsyncContext("),
  );
}
