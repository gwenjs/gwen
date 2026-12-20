import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractFences, type Fence } from "./fences.js";
import type { GuidePage } from "./guide-fences.js";

export interface Guarded {
  fences: Fence[];
  pages: string[];
  problems: string[];
}

const ROOTS = ["docs/essentials", "docs/fr/essentials", "docs/api", "docs/fr/api"];
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * The guarded fences of guide pages: every `ts` fence of every page, whole. Problems are
 * `<file>:<line> <reason>`, in this order: per-page problems (untagged fences), then twin
 * problems (a page whose `docs/` <-> `docs/fr/` twin is not in `pages`), then tag-sequence
 * problems (an FR page whose `ts` tags differ from its EN twin).
 */
export function collectGuarded(pages: readonly GuidePage[]): Guarded {
  const problems: string[] = [];
  const fences: Fence[] = [];
  const byFile = new Map<string, Fence[]>();
  for (const page of pages) {
    const own = extractFences(page.markdown, page.file).filter(isTs);
    byFile.set(page.file, own);
    for (const fence of own) {
      fences.push(fence);
      if (fence.tag === null) problems.push(`${fence.file}:${fence.line} untagged fence`);
    }
  }
  return {
    fences,
    pages: pages.map((page) => page.file),
    problems: [...problems, ...twinProblems(byFile)],
  };
}

/** The pages of `docs/essentials`, `docs/api` and their FR twins, repo-relative, under `root`. */
export function guardedPagesOnDisk(root: string = repoRoot): GuidePage[] {
  return ROOTS.flatMap((dir) =>
    readdirSync(path.join(root, dir), { recursive: true })
      .map((entry) => entry.toString().split(path.sep).join("/"))
      .filter((entry) => entry.endsWith(".md"))
      .sort()
      .map((entry) => {
        const file = `${dir}/${entry}`;
        return { file, markdown: readFileSync(path.join(root, file), "utf8") };
      }),
  );
}

function isTs(fence: Fence): boolean {
  return fence.language === "ts" || fence.language === "typescript";
}

function twinOf(file: string): string {
  return file.startsWith("docs/fr/")
    ? `docs/${file.slice("docs/fr/".length)}`
    : `docs/fr/${file.slice("docs/".length)}`;
}

function twinProblems(byFile: ReadonlyMap<string, Fence[]>): string[] {
  const missing: string[] = [];
  const tagProblems: string[] = [];
  for (const [file, own] of byFile) {
    const twin = twinOf(file);
    const other = byFile.get(twin);
    if (other === undefined) {
      missing.push(`${file}:1 page without twin ${twin}`);
      continue;
    }
    if (!file.startsWith("docs/fr/")) continue;
    const diff = tagDifference(file, twin, own, other);
    if (diff !== null) tagProblems.push(diff);
  }
  return [...missing, ...tagProblems];
}

/**
 * `<fr file>:<line> tag sequence differs from <en file>` when the `ts` tag sequences differ.
 * Line: the first differing FR fence; with fewer FR fences, the last FR fence (1 if none).
 */
function tagDifference(
  fr: string,
  en: string,
  frFences: Fence[],
  enFences: Fence[],
): string | null {
  const length = Math.max(frFences.length, enFences.length);
  for (let index = 0; index < length; index += 1) {
    if (frFences[index]?.tag === enFences[index]?.tag) continue;
    const line = frFences[index]?.line ?? frFences.at(-1)?.line ?? 1;
    return `${fr}:${line} tag sequence differs from ${en}`;
  }
  return null;
}
