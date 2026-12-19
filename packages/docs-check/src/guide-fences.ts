import path from "node:path";
import { extractFences } from "./fences.js";

export interface GuidePage {
  file: string;
  markdown: string;
}

const MIGRATION_PAGE = /^migration-.+\.md$/;
const INCLUDE = /^<<<\s+(\S+)/;
const EXAMPLES_PREFIX = "@/../examples/";

/**
 * Problems of the `ts` fences and the `<<<` includes of guide pages,
 * as `<file>:<line> <reason>`. `examples` holds the names of the checked examples.
 */
export function guideFenceProblems(
  pages: readonly GuidePage[],
  examples: readonly string[],
): string[] {
  const problems: string[] = [];
  for (const page of pages) {
    const fences = extractFences(page.markdown, page.file);
    const inside = new Set<number>();
    for (const fence of fences) {
      const height = fence.code === "" ? 1 : fence.code.split("\n").length;
      for (let line = fence.line; line <= fence.line + height + 1; line += 1) inside.add(line);
      if (fence.language !== "ts" && fence.language !== "typescript") continue;
      const reason = fenceReason(fence.tag, fence.code, path.basename(page.file));
      if (reason !== null) problems.push(`${page.file}:${fence.line} ${reason}`);
    }
    page.markdown.split(/\r?\n/).forEach((text, index) => {
      if (inside.has(index + 1)) return;
      const target = INCLUDE.exec(text)?.[1];
      if (target === undefined) return;
      if (!isCheckedExample(target, examples)) {
        problems.push(`${page.file}:${index + 1} include outside a checked example`);
      }
    });
  }
  return problems;
}

function fenceReason(tag: string | null, code: string, basename: string): string | null {
  if (tag === null) return "untagged fence";
  const before = code.split("\n")[0]?.trim() === "// Before";
  if (tag === "removed") {
    if (!MIGRATION_PAGE.test(basename)) return "opt-out outside a migration page";
    return before ? null : "removed fence without // Before";
  }
  return before ? "// Before fence not removed" : null;
}

function isCheckedExample(target: string, examples: readonly string[]): boolean {
  if (!target.startsWith(EXAMPLES_PREFIX)) return false;
  const location = target.slice(EXAMPLES_PREFIX.length).split(/[#{]/)[0] ?? "";
  const [name, ...rest] = location.split("/");
  if (name === undefined || !examples.includes(name)) return false;
  return rest.length > 0 && !rest.includes("..");
}
