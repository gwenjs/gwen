import { extractFences } from "./fences.js";

export interface GuidePage {
  file: string;
  markdown: string;
}

/** Problems of the `ts` fences of guide pages, as `<file>:<line> <reason>`. */
export function guideFenceProblems(
  pages: readonly GuidePage[],
  _examples: readonly string[],
): string[] {
  const problems: string[] = [];
  for (const page of pages) {
    for (const fence of extractFences(page.markdown, page.file)) {
      if (fence.language !== "ts" && fence.language !== "typescript") continue;
      if (fence.tag === null) problems.push(`${page.file}:${fence.line} untagged fence`);
    }
  }
  return problems;
}
