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

const PAGE_MARKER = /^\s*<!--\s*docs-check:\s*guarded\s*-->\s*$/;
const SECTION_MARKER = /^\s*<!--\s*docs-check:\s*guarded-section\s*-->\s*$/;
const HEADING = /^(#{1,6})\s+\S/;
const MAX_PAGE_MARKER_LINE = 20;
const ROOTS = ["docs/essentials", "docs/fr/essentials", "docs/api", "docs/fr/api"];
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** A marker that guards a part of a page: its line and the `ts` fences of that part. */
interface Part {
  kind: "page" | "section";
  line: number;
  fences: Fence[];
}

interface Scan {
  parts: Part[];
  problems: string[];
}

/**
 * The guarded parts of guide pages. A page marker guards its page, a section marker
 * guards the heading after it up to the next heading of the same or higher level.
 * Problems are `<file>:<line> <reason>`; EN and FR twins pair by the `docs/fr/` prefix.
 */
export function collectGuarded(pages: readonly GuidePage[]): Guarded {
  const problems: string[] = [];
  const fences: Fence[] = [];
  const guardedFiles: string[] = [];
  const parts = new Map<string, Part[]>();
  for (const page of pages) {
    const scan = scanPage(page);
    problems.push(...scan.problems);
    parts.set(page.file, scan.parts);
    if (scan.parts.length > 0) guardedFiles.push(page.file);
    const seen = new Set<number>();
    for (const part of scan.parts) {
      for (const fence of part.fences) {
        if (seen.has(fence.line)) continue;
        seen.add(fence.line);
        fences.push(fence);
        if (fence.tag === null) problems.push(`${fence.file}:${fence.line} untagged fence`);
      }
    }
  }
  problems.push(...twinProblems(parts));
  return { fences, pages: guardedFiles, problems };
}

/** The pages of `docs/essentials`, `docs/api` and their FR twins, repo-relative. */
export function guardedPagesOnDisk(): GuidePage[] {
  return ROOTS.flatMap((root) =>
    readdirSync(path.join(repoRoot, root), { recursive: true })
      .map((entry) => entry.toString().split(path.sep).join("/"))
      .filter((entry) => entry.endsWith(".md"))
      .sort()
      .map((entry) => {
        const file = `${root}/${entry}`;
        return { file, markdown: readFileSync(path.join(repoRoot, file), "utf8") };
      }),
  );
}

function isTs(fence: Fence): boolean {
  return fence.language === "ts" || fence.language === "typescript";
}

function scanPage(page: GuidePage): Scan {
  const lines = page.markdown.split(/\r?\n/);
  const found = extractFences(page.markdown, page.file);
  const inside = new Set<number>();
  for (const fence of found) {
    const height = fence.code === "" ? 1 : fence.code.split("\n").length;
    for (let line = fence.line; line <= fence.line + height + 1; line += 1) inside.add(line);
  }
  const tsFences = found.filter(isTs);
  const parts: Part[] = [];
  const problems: string[] = [];
  let hasPage = false;
  lines.forEach((text, index) => {
    const line = index + 1;
    const isPage = PAGE_MARKER.test(text);
    const isSection = SECTION_MARKER.test(text);
    if (!isPage && !isSection) return;
    if (inside.has(line)) {
      problems.push(`${page.file}:${line} marker inside a fence`);
      return;
    }
    if (isPage) {
      if (line > MAX_PAGE_MARKER_LINE) {
        problems.push(`${page.file}:${line} page marker after line ${MAX_PAGE_MARKER_LINE}`);
      } else if (!hasPage) {
        hasPage = true;
        parts.push({ kind: "page", line, fences: tsFences });
      }
      return;
    }
    const range = sectionRange(lines, index, inside);
    if (range === null) {
      problems.push(`${page.file}:${line} section marker without heading`);
      return;
    }
    const [from, to] = range;
    parts.push({
      kind: "section",
      line,
      fences: tsFences.filter((fence) => fence.line >= from && fence.line <= to),
    });
  });
  return { parts, problems };
}

/** 1-based first and last line of the section the marker at `index` opens, or null. */
function sectionRange(
  lines: readonly string[],
  index: number,
  inside: ReadonlySet<number>,
): [number, number] | null {
  let start = index + 1;
  while (start < lines.length && (lines[start] ?? "").trim() === "") start += 1;
  const level = headingLevel(lines[start] ?? "", start + 1, inside);
  if (level === 0) return null;
  let end = lines.length;
  for (let cursor = start + 1; cursor < lines.length; cursor += 1) {
    const next = headingLevel(lines[cursor] ?? "", cursor + 1, inside);
    if (next !== 0 && next <= level) {
      end = cursor;
      break;
    }
  }
  return [start + 1, end];
}

function headingLevel(text: string, line: number, inside: ReadonlySet<number>): number {
  if (inside.has(line)) return 0;
  return HEADING.exec(text)?.[1]?.length ?? 0;
}

function twinOf(file: string): string {
  return file.startsWith("docs/fr/")
    ? `docs/${file.slice("docs/fr/".length)}`
    : `docs/fr/${file.slice("docs/".length)}`;
}

function sequence(part: Part | undefined): (string | null)[] {
  return (part?.fences ?? []).map((fence) => fence.tag);
}

function twinProblems(parts: ReadonlyMap<string, Part[]>): string[] {
  const problems: string[] = [];
  const tagProblems: string[] = [];
  for (const [file, own] of parts) {
    const twin = twinOf(file);
    const other = parts.get(twin) ?? [];
    const pairs = new Map<string, Part[]>();
    for (const kind of ["page", "section"] as const) {
      pairs.set(
        kind,
        other.filter((part) => part.kind === kind),
      );
    }
    for (const kind of ["page", "section"] as const) {
      own
        .filter((part) => part.kind === kind)
        .forEach((part, order) => {
          const match = pairs.get(kind)?.[order];
          if (match === undefined) {
            problems.push(`${file}:${part.line} guarded marker without twin ${twin}`);
            return;
          }
          if (!file.startsWith("docs/fr/")) return;
          const diff = tagDifference(file, twin, part, match);
          if (diff !== null) tagProblems.push(diff);
        });
    }
  }
  return [...problems, ...tagProblems];
}

/** `<fr file>:<line> tag sequence differs from <en file>` when the guarded tag sequences differ. */
function tagDifference(fr: string, en: string, frPart: Part, enPart: Part): string | null {
  const frTags = sequence(frPart);
  const enTags = sequence(enPart);
  const length = Math.max(frTags.length, enTags.length);
  for (let index = 0; index < length; index += 1) {
    if (frTags[index] === enTags[index]) continue;
    const line = frPart.fences[index]?.line ?? frPart.line;
    return `${fr}:${line} tag sequence differs from ${en}`;
  }
  return null;
}
